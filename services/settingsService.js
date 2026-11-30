/**
 * @file Runtime settings service. The editable bot settings (SETTINGS_KEYS in models/guildSettingsSchema.js)
 * are stored in MongoDB, so the web dashboard can change them and the bot applies the change without a restart.
 *
 * What it does:
 *  - load(guildId): reads the GuildSettings document of the guild. On the first run it creates the document from
 *    the values in config.json (one-time import). Then apply() copies the settings onto the cached object returned
 *    by require('../config.json'). Modules read config.X at call time, so none of them has to change.
 *  - watch(guildId): keeps a change stream on GuildSettings and applies each change at once. While that stream is
 *    not confirmed open (standalone server without a replica set, outage) it reads the document every 30 s; the
 *    polling timer is stopped again once the stream is confirmed. It also keeps a change stream on Prefix and asks
 *    prefixService to refresh its cache.
 *  - update(guildId, changes, meta): the write path for the commands and the dashboard. It saves the change, writes
 *    one SettingsChange (activity log) per changed key and applies the new values locally right away. It fails at
 *    once while MongoDB is disconnected, so a command can still answer within Discord's 3 s limit.
 *  - startHeartbeat(client): writes the BotStatus document every 30 s, so the dashboard can show the bot is online.
 *
 * Source of truth (apply): after the one-time import, MongoDB wins. A field with a value is used as is. A field set
 * to null means "cleared": the config key becomes undefined ([] for MOD_ROLES). Only a field that is absent from the
 * document falls back to the value config.json had when this process started (fileDefaults). MOD_ROLES is always
 * an array on the config object.
 *
 * Errors: load() and update() throw on database errors, so the caller decides (index.js logs and continues;
 * the commands reply with an error). watch() and startHeartbeat() never throw out of their timers or streams.
 * Every timer is unref()'d, so none of them keeps the process alive on its own.
 */
const mongoose = require('mongoose');
const config = require('../config.json');
const { GuildSettings, SETTINGS_KEYS } = require('../models/guildSettingsSchema');
const SettingsChange = require('../models/settingsChangeSchema');
const BotStatus = require('../models/botStatusSchema');
const PrefixSchema = require('../models/prefixSchema');
const prefixService = require('./prefixService');
const { version: BOT_VERSION } = require('../package.json');

/* Keys whose value is a list of IDs (an array of strings). Every other editable key holds a string or null. */
const LIST_KEYS = new Set(['MOD_ROLES']);

/* Values accepted for SettingsChange.source. */
const SOURCES = ['command', 'dashboard', 'import'];

/* Pause before a failed change stream is opened again, in milliseconds. It doubles after each failure, up to
   WATCH_RETRY_MAX_MS, and goes back to WATCH_RETRY_MS once a stream is confirmed open. */
const WATCH_RETRY_MS = 5 * 1000;
const WATCH_RETRY_MAX_MS = 5 * 60 * 1000;

/* How often the GuildSettings document is read while its change stream is down, in milliseconds. */
const POLL_INTERVAL_MS = 30 * 1000;

/* How often the BotStatus heartbeat is written, in milliseconds. */
const HEARTBEAT_INTERVAL_MS = 30 * 1000;

/* _id of the single BotStatus document. */
const BOT_STATUS_ID = 'bot';

/* mongoose readyState value when the connection is up. */
const MONGO_CONNECTED = 1;

/* MongoDB error code for a duplicate key (the unique index on guildId). */
const DUPLICATE_KEY = 11000;

/* Start time of this process, written by the heartbeat as startedAt. */
const BOT_STARTED_AT = new Date();

/**
 * Copies a settings value. Arrays are copied, so the cached config object never shares an array with a
 * database document or with the fallback snapshot.
 * @param {*} value Value to copy.
 * @returns {*} A copy for arrays, the same value otherwise.
 */
function copyValue(value) {
    return Array.isArray(value) ? [...value] : value;
}

/**
 * Normalizes a value so that two values can be compared with JSON.stringify (undefined and '' become null, a
 * missing list becomes []).
 * @param {string} key Setting name.
 * @param {*} value Stored or incoming value.
 * @returns {*} The normalized value.
 */
function normalize(key, value) {
    if (LIST_KEYS.has(key)) return Array.isArray(value) ? value.map(String) : [];
    return (value === undefined || value === '') ? null : value;
}

/*
 * Values from config.json as the process started. They are the fallback for keys that are absent from the
 * database document, and the values of the one-time import. Read once, at require time, before apply() has
 * changed the cached object.
 */
const fileDefaults = {};
for (const key of SETTINGS_KEYS) fileDefaults[key] = copyValue(config[key]);

/* Watchers and timers. Each one is created once; watch() and startHeartbeat() are idempotent. */
let guildWatcher = null;
let prefixWatcher = null;
let pollTimer = null;
let heartbeatTimer = null;

/**
 * Copies the editable settings of a GuildSettings document onto the cached config.json object (the one every
 * module gets from require('../config.json')). See "Source of truth" in the file header: a value is used as is,
 * null clears the key (undefined, or [] for MOD_ROLES), and only an absent field takes the file value
 * (fileDefaults). MOD_ROLES is always written as a plain array. Nothing else in the config object is touched.
 * @param {object|null} doc GuildSettings document (plain object). null does nothing.
 * @returns {void}
 */
function apply(doc) {
    if (!doc) return;
    const values = {};
    for (const key of SETTINGS_KEYS) {
        const value = doc[key] === undefined ? fileDefaults[key] : doc[key];
        if (LIST_KEYS.has(key)) {
            values[key] = Array.isArray(value) ? value.map(String) : [];
        } else {
            values[key] = (value === null || value === '') ? undefined : copyValue(value);
        }
    }
    Object.assign(config, values);
}

/**
 * Checks the input of update(). Keys must be editable; string keys take a string or null; MOD_ROLES takes an array of strings.
 * @param {object} changes Map of key to new value.
 * @returns {void}
 * @throws {Error} When the input is not a non-empty object with valid keys and values.
 */
function validateChanges(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
        throw new Error('Los cambios deben ser un objeto.');
    }
    const keys = Object.keys(changes);
    if (keys.length === 0) throw new Error('No hay cambios que guardar.');
    for (const key of keys) {
        if (!SETTINGS_KEYS.includes(key)) throw new Error(`Clave no editable: ${key}`);
        const value = changes[key];
        if (LIST_KEYS.has(key)) {
            if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
                throw new Error(`${key} debe ser una lista de IDs.`);
            }
        } else if (value !== null && typeof value !== 'string') {
            throw new Error(`${key} debe ser un texto o null.`);
        }
    }
}

/**
 * Creates the GuildSettings document from the values in config.json (one-time import when the guild has no
 * document yet). Writes one SettingsChange per non-null key with source 'import'. If another process created the
 * document first (duplicate key), it reads that document instead. A failure to write the activity log is only
 * logged, because the settings themselves were saved.
 * @param {string} guildId Discord guild ID.
 * @returns {Promise<object>} The stored GuildSettings document (plain object).
 * @throws {Error} Database errors other than a duplicate key.
 */
async function importFromConfig(guildId) {
    const now = new Date();
    const initial = { guildId, updatedAt: now, updatedBy: 'system' };
    for (const key of SETTINGS_KEYS) {
        initial[key] = normalize(key, copyValue(fileDefaults[key]));
    }

    let created;
    try {
        created = (await GuildSettings.create(initial)).toObject();
    } catch (err) {
        if (err.code === DUPLICATE_KEY) return GuildSettings.findOne({ guildId }).lean();
        throw err;
    }

    const imported = SETTINGS_KEYS.filter(key => initial[key] !== null && initial[key] !== undefined);
    console.log(`[settings] Ajustes del servidor ${guildId} importados desde config.json a MongoDB (${imported.length} claves).`);
    try {
        await SettingsChange.insertMany(imported.map(key => ({
            guildId,
            key,
            oldValue: null,
            newValue: initial[key],
            actorId: 'system',
            source: 'import',
            createdAt: now
        })));
    } catch (err) {
        console.error('[settings] No se pudo guardar el registro de la importación inicial:', err.message);
    }
    return created;
}

/**
 * Reads the settings of one guild from MongoDB and applies them. When the guild has no document yet it is created
 * from config.json (see importFromConfig). Called at startup by index.js, and again by the polling fallback and
 * the change stream catch-up, so an import that failed at startup (database down) happens once the database answers.
 * @param {string} guildId Discord guild ID (config.GUILD_ID).
 * @returns {Promise<object>} The GuildSettings document that was applied (plain object).
 * @throws {Error} Database errors. index.js catches them and keeps the config.json values.
 */
async function load(guildId) {
    let doc = await GuildSettings.findOne({ guildId }).lean();
    if (!doc) doc = await importFromConfig(guildId);
    apply(doc);
    return doc;
}

/**
 * Throws a clear error when MongoDB is not connected. Used by update() so it fails at once instead of waiting
 * for the mongoose command buffer (10 s), which would make a slash command miss its 3 s reply window.
 * @returns {void}
 * @throws {Error} When mongoose.connection.readyState is not 1 (connected).
 */
function assertConnected() {
    if (mongoose.connection.readyState !== MONGO_CONNECTED) {
        throw new Error('La base de datos no está conectada; no se pudo guardar el ajuste.');
    }
}

/**
 * Makes a change: validates it, saves it with $set (plus updatedAt and updatedBy), writes one SettingsChange per
 * key whose value really changed, and applies the new document to the cached config at once. It does not wait for
 * the change stream, which applies the same values again a moment later.
 * The SettingsChange writes are best effort: a failure is logged, because the setting itself was saved.
 * @param {string} guildId Discord guild ID.
 * @param {object} changes Map of editable key to new value, for example { AUDITORY_CHANNEL_ID: '123' }.
 * @param {{ actorId?: string, actorTag?: string, source?: 'command'|'dashboard'|'import' }} [meta] Who made the
 *        change. actorId defaults to 'system', source to 'command'.
 * @returns {Promise<object>} The GuildSettings document after the change (plain object).
 * @throws {Error} Invalid input (unknown key, wrong type, empty change), MongoDB disconnected (thrown at once, see
 *         assertConnected), or a database error on the settings write.
 */
async function update(guildId, changes, meta = {}) {
    if (typeof guildId !== 'string' || !guildId) throw new Error('Falta el ID del servidor.');
    validateChanges(changes);
    const actorId = meta.actorId || 'system';
    const source = meta.source || 'command';
    if (!SOURCES.includes(source)) throw new Error(`Origen de cambio no válido: ${source}`);
    assertConnected();

    const now = new Date();
    const normalizedChanges = {};
    for (const key of Object.keys(changes)) normalizedChanges[key] = normalize(key, changes[key]);

    /*
     * When no document exists yet (the startup import failed because the database was down), the upsert creates it
     * with the config.json values for the keys not being changed, the same values the import would have stored. Schema
     * defaults are not used on insert: they would store null, which now means "cleared".
     */
    const onInsert = {};
    for (const key of SETTINGS_KEYS) {
        if (!(key in normalizedChanges)) onInsert[key] = normalize(key, copyValue(fileDefaults[key]));
    }

    /* new: false returns the document as it was before the change (null when the upsert creates it now). */
    const before = await GuildSettings.findOneAndUpdate(
        { guildId },
        Object.keys(onInsert).length > 0
            ? { $set: { ...normalizedChanges, updatedAt: now, updatedBy: actorId }, $setOnInsert: onInsert }
            : { $set: { ...normalizedChanges, updatedAt: now, updatedBy: actorId } },
        { upsert: true, new: false, setDefaultsOnInsert: false }
    ).lean();

    const after = { ...(before || { guildId, ...onInsert }), ...normalizedChanges, updatedAt: now, updatedBy: actorId };

    const changed = Object.keys(normalizedChanges).filter(key =>
        JSON.stringify(normalize(key, before ? before[key] : undefined)) !== JSON.stringify(normalizedChanges[key])
    );

    if (changed.length > 0) {
        try {
            await SettingsChange.insertMany(changed.map(key => ({
                guildId,
                key,
                oldValue: normalize(key, before ? before[key] : undefined),
                newValue: normalizedChanges[key],
                actorId,
                actorTag: meta.actorTag,
                source,
                createdAt: now
            })));
        } catch (err) {
            console.error('[settings] No se pudo guardar el registro de cambios:', err.message);
        }
    }

    apply(after);
    return after;
}

/**
 * Creates a change stream on a model and keeps it open. model.watch() returns before the server has accepted the
 * stream, so the stream only counts as up ("confirmed") after its first resumeTokenChanged or change event, which
 * the server sends once the aggregate succeeded. When the stream fails or closes it is dropped (error and close can
 * both fire; the second one is ignored), a warning is logged once per outage, and a new stream is opened after a
 * delay that starts at WATCH_RETRY_MS and doubles up to WATCH_RETRY_MAX_MS (a standalone server without a replica
 * set fails every time). Only one stream and one retry timer exist at a time, and each stream gets its listeners
 * once. While the database is disconnected the open is postponed the same way. Nothing here throws out of the
 * stream callbacks or timers.
 * @param {object} options Watcher options.
 * @param {string} options.label Name used in the log lines.
 * @param {import('mongoose').Model} options.model Model whose collection is watched.
 * @param {object[]} options.pipeline Aggregation pipeline for model.watch().
 * @param {object} options.options Options for model.watch() (for example fullDocument).
 * @param {(event: object) => void} options.onChange Called for every change event.
 * @param {() => Promise<void>} [options.onOpen] Called each time a stream is confirmed, to catch up on changes that
 *        happened while no stream was up.
 * @param {() => void} [options.onUp] Called each time a stream is confirmed.
 * @param {() => void} [options.onDown] Called when a confirmed stream fails or closes.
 * @returns {{ start: () => void, isUp: () => boolean }} start() opens the stream (idempotent while one exists);
 *          isUp() tells whether a confirmed stream is open right now.
 */
function createWatcher({ label, model, pipeline, options, onChange, onOpen, onUp, onDown }) {
    const state = { stream: null, up: false, warned: false, retryTimer: null, delay: WATCH_RETRY_MS };

    /**
     * Schedules one open attempt after the current delay, unless one is already scheduled, and doubles the delay.
     * @returns {void}
     */
    function scheduleOpen() {
        if (state.retryTimer) return;
        state.retryTimer = setTimeout(() => {
            state.retryTimer = null;
            openStream();
        }, state.delay);
        state.retryTimer.unref();
        state.delay = Math.min(state.delay * 2, WATCH_RETRY_MAX_MS);
    }

    /**
     * Marks a stream as confirmed by the server: resets the retry delay, logs the recovery, stops the fallback
     * (onUp) and runs the catch-up read (onOpen). Runs once per stream.
     * @param {object} stream The ChangeStream that sent its first event.
     * @returns {void}
     */
    function markUp(stream) {
        if (state.stream !== stream || state.up) return;
        state.up = true;
        state.delay = WATCH_RETRY_MS;
        if (state.warned) {
            state.warned = false;
            console.log(`[settings] Change stream de ${label} restablecido.`);
        }
        if (onUp) onUp();
        if (onOpen) {
            Promise.resolve()
                .then(onOpen)
                .catch((err) => console.error(`[settings] Lectura inicial de ${label} fallida:`, err.message));
        }
    }

    /**
     * Logs the outage (once), tells the caller when a confirmed stream was lost, and schedules a new open attempt.
     * @param {Error|null} err Cause, or null when the stream simply closed.
     * @returns {void}
     */
    function reportDown(err) {
        const wasUp = state.up;
        state.up = false;
        if (wasUp && onDown) onDown();
        if (!state.warned) {
            state.warned = true;
            console.warn(`[settings] Change stream de ${label} no disponible${err ? `: ${err.message}` : ''}. Se reintenta en segundo plano.`);
        }
        scheduleOpen();
    }

    /**
     * Drops a stream that failed or closed. Ignores a stream that was already dropped. The stream keeps its own
     * error listener (it is never removed), so a late error cannot crash the process.
     * @param {object} stream The ChangeStream that reported the problem.
     * @param {Error|null} err Cause, or null for a plain close.
     * @returns {void}
     */
    function dropStream(stream, err) {
        if (state.stream !== stream) return;
        state.stream = null;
        Promise.resolve().then(() => stream.close()).catch(() => {});
        reportDown(err);
    }

    /**
     * Opens the change stream. Does nothing if a stream already exists. Sets up the callbacks; the catch-up read runs
     * once the stream is confirmed (markUp).
     * @returns {void}
     */
    function openStream() {
        if (state.stream) return;
        if (mongoose.connection.readyState !== MONGO_CONNECTED) {
            scheduleOpen();
            return;
        }
        let stream;
        try {
            stream = model.watch(pipeline, options);
            state.stream = stream;
            stream.on('error', (err) => dropStream(stream, err));
            stream.on('close', () => dropStream(stream, null));
            stream.on('resumeTokenChanged', () => markUp(stream));
            stream.on('change', (event) => {
                markUp(stream);
                try {
                    onChange(event);
                } catch (err) {
                    console.error(`[settings] Error procesando un cambio de ${label}:`, err);
                }
            });
        } catch (err) {
            /* watch() or on() can throw synchronously (for example on an errored stream). */
            if (stream) dropStream(stream, err);
            else reportDown(err);
        }
    }

    return {
        start: openStream,
        isUp: () => state.up
    };
}

/**
 * Handles one change event of the Prefix collection: refreshes the cached prefix of the guild in the event, or
 * reloads every prefix when the event has no fullDocument (a delete).
 * @param {object} event Change event from the Prefix change stream.
 * @returns {void}
 */
function onPrefixChange(event) {
    const guildId = event.fullDocument ? event.fullDocument.guildId : undefined;
    prefixService.invalidate(guildId);
}

/**
 * Reads the GuildSettings document again (load(), which also runs the import if the document is still missing)
 * while the change stream is down. Skipped while the stream is up or the database is disconnected. Errors are
 * logged, never thrown.
 * @param {string} guildId Discord guild ID.
 * @returns {Promise<void>}
 */
async function pollGuild(guildId) {
    if (guildWatcher.isUp() || mongoose.connection.readyState !== MONGO_CONNECTED) return;
    try {
        await load(guildId);
    } catch (err) {
        console.warn('[settings] Sondeo de ajustes fallido:', err.message);
    }
}

/**
 * Starts the polling fallback (every POLL_INTERVAL_MS) unless it is already running.
 * @param {string} guildId Discord guild ID.
 * @returns {void}
 */
function startPolling(guildId) {
    if (pollTimer) return;
    pollTimer = setInterval(() => pollGuild(guildId), POLL_INTERVAL_MS);
    pollTimer.unref();
}

/**
 * Stops the polling fallback, once the change stream is confirmed.
 * @returns {void}
 */
function stopPolling() {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
}

/**
 * Starts the live updates for one guild: the GuildSettings change stream and the Prefix change stream that
 * refreshes services/prefixService.js. Polling every 30 s runs from the start and is stopped once the GuildSettings
 * stream is confirmed; it starts again if that stream is lost. Call it once, after load(). It is idempotent and
 * never throws; while the database is down it keeps retrying in the background.
 * @param {string} guildId Discord guild ID (config.GUILD_ID).
 * @returns {void}
 */
function watch(guildId) {
    if (guildWatcher) return;

    guildWatcher = createWatcher({
        label: `GuildSettings (${guildId})`,
        model: GuildSettings,
        pipeline: [{
            $match: {
                operationType: { $in: ['insert', 'update', 'replace'] },
                'fullDocument.guildId': guildId
            }
        }],
        options: { fullDocument: 'updateLookup' },
        onChange: (event) => apply(event.fullDocument),
        onOpen: () => load(guildId),
        onUp: stopPolling,
        onDown: () => startPolling(guildId)
    });

    prefixWatcher = createWatcher({
        label: 'Prefix',
        model: PrefixSchema,
        pipeline: [],
        options: { fullDocument: 'updateLookup' },
        onChange: onPrefixChange,
        onOpen: () => prefixService.invalidate()
    });

    startPolling(guildId);
    guildWatcher.start();
    prefixWatcher.start();
}

/**
 * Writes the BotStatus document (_id 'bot') right away and then every 30 s: ping, guild and member counts, version
 * and start time. A tick does nothing while the database is disconnected. Errors are logged, never thrown.
 * Called once from events/settingsHeartbeat.js on ready. Calling it again does nothing.
 * @param {import('discord.js').Client} client Logged-in client.
 * @returns {void}
 */
function startHeartbeat(client) {
    if (heartbeatTimer) return;

    const tick = async () => {
        if (mongoose.connection.readyState !== MONGO_CONNECTED) return;
        try {
            const guild = client.guilds.cache.get(config.GUILD_ID);
            await BotStatus.updateOne(
                { _id: BOT_STATUS_ID },
                {
                    $set: {
                        startedAt: BOT_STARTED_AT,
                        lastSeen: new Date(),
                        ping: client.ws.ping,
                        guildCount: client.guilds.cache.size,
                        memberCount: guild ? guild.memberCount : null,
                        version: BOT_VERSION
                    }
                },
                { upsert: true }
            );
        } catch (err) {
            console.warn('[heartbeat] No se pudo actualizar BotStatus:', err.message);
        }
    };

    tick();
    heartbeatTimer = setInterval(tick, HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref();
}

module.exports = { load, watch, update, startHeartbeat };
