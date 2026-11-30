/**
 * @file Error reporter. Sends the bot owner (config.OWNER_ID) a direct message for every console.error,
 * unhandled rejection, uncaught exception and discord.js client error ('error' and 'shardError').
 * 'warn' messages are not reported.
 *
 * Usage: index.js calls install(client) right after the client is created. Nothing in this module has
 * side effects until install() runs (requiring it only loads the code). Command code calls reportError(err, context)
 * when a command throws, so the owner gets the command and the user in the report.
 *
 * Safety rules:
 * - Every string is scrubbed before it leaves the process (secret env and config.json values, also URL-encoded,
 *   Discord tokens, MongoDB URIs and Atlas hosts, URL credentials, auth and cookie headers, secret query parameters).
 *   See scrub().
 * - Identical errors (same kind, first message line and first stack frame) are sent once per hour; the next DM
 *   says how many times they repeated. At most 10 DMs per rolling hour; the rest are counted and summarized in one DM,
 *   sent by a timer as soon as a slot is free (or before the next report).
 * - When Discord refuses the DM because the owner does not accept DMs (50007), sending pauses for one hour (one
 *   minute after a 429); reports made meanwhile are counted for the summary.
 * - Reports made before the client is ready wait in a queue (20 items) and are sent on ClientReady.
 * - The reporter never throws. Its own failures are written with the original console.error and never reported again,
 *   and console.error calls made while a DM is being sent are only printed.
 * - unhandledRejection is logged and reported; the process keeps running (as before this file existed).
 *   uncaughtException is logged and reported, then the process exits with code 1 (Node's default) after at most 3 s.
 * - Only index.js installs it. scripts/start-all.js and the dashboard process never load it.
 */
const util = require('util');
const { AsyncLocalStorage } = require('async_hooks');
const path = require('path');
const { execSync } = require('child_process');
const { Events, EmbedBuilder, AttachmentBuilder } = require('discord.js');

/* Project root, used to run "git rev-parse" and to find package.json. */
const ROOT = path.resolve(__dirname, '..');
const HOUR_MS = 60 * 60 * 1000;
/* Same fingerprint within this window is counted, not sent again. */
const DEDUPE_WINDOW_MS = HOUR_MS;
/* Maximum number of owner DMs in any rolling hour (the summary DM counts too). */
const DM_CAP_PER_HOUR = 10;
/* Reports kept while the client is not ready. Extra ones are dropped and counted. */
const QUEUE_CAP = 20;
/* Full reports longer than this go in an attachment instead of a code block field. */
const ATTACHMENT_THRESHOLD = 1000;
/* Longest report text kept (bytes of characters) before it is cut. */
const MAX_DETAIL_CHARS = 50000;
/* How long an uncaughtException waits for the DM before the process exits. */
const UNCAUGHT_EXIT_WAIT_MS = 3000;
/* Size of the dedupe map before old entries are pruned. */
const MAX_DEDUPE_ENTRIES = 500;
const MB = 1024 * 1024;

/* The original console.error. Used for the console output and for the reporter's own failures, so they never reach the reporter again. */
const originalError = console.error.bind(console);

/* How long sending stops after Discord says the owner does not accept DMs (50007) or the owner is unknown (10013). */
const DM_CLOSED_PAUSE_MS = HOUR_MS;
/* How long sending stops after a rate limit (429) error. */
const RATE_LIMIT_PAUSE_MS = 60 * 1000;
/* Shortest delay of the summary timer. */
const MIN_SUMMARY_DELAY_MS = 1000;
/* U+200B, inserted between backticks so a report cannot close its own code block. */
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);

/* Replacement text for every scrubbed secret. The dashboard reporter uses the same text. */
const REDACTED = '[REDACTADO]';
/* Environment and config.json keys whose values are secret. Keep in sync with dashboard/server/errorReporter.js. */
const SECRET_KEY_PATTERN = /TOKEN|SECRET|PASSWORD|KEY|URI/i;
/* Patterns applied by scrub(), in order. Keep in sync with dashboard/server/errorReporter.js (scrubText). */
const SCRUB_RULES = [
    /* Whole MongoDB URIs, also URL-encoded (mongodb%3A%2F%2F...): credentials, hosts and options. */
    [/mongodb(?:(?:\+|%2B)srv)?(?::|%3A)(?:\/\/|%2F%2F)[^\s'"<>`]+/gi, `mongodb://${REDACTED}`],
    /* MongoDB Atlas host names (the driver puts them in server selection errors and topology descriptions). */
    [/\b[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.mongodb\.net(?::\d+)?/gi, REDACTED],
    /* user:password@ in any other URL. */
    [/([a-z][a-z\d+.-]*:\/\/)[^\s:@/'"]+:[^\s@/'"]*@/gi, `$1${REDACTED}@`],
    /* Header values (Authorization, Cookie...), as "Name: value", "name=value", JSON "name":"value",
       util.inspect "Name: 'value'" and undici header arrays "'name', 'value'". */
    [/\b(authorization|proxy-authorization|cookie|set-cookie|x-api-key)(["']?\s*[:=,]\s*["']?)[^\r\n'"}]*/gi, `$1$2${REDACTED}`],
    /* Bot, Bearer and Basic credentials anywhere. */
    [/\b(Bot|Bearer|Basic)\s+[\w.~+/=-]{16,}/g, `$1 ${REDACTED}`],
    /* Discord tokens, old and new formats (user ID in base64, timestamp, HMAC). */
    [/(?<![\w-])[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}/g, REDACTED],
    /* Secret query parameters (?key=, &token=, &code=...). */
    [/([?&;](?:key|api_key|apikey|token|access_token|refresh_token|client_secret|secret|password|code|code_verifier)=)[^&\s'"#]+/gi, `$1${REDACTED}`],
    /* Secret-looking keys in objects, JSON and "KEY=value" lines (token: 'x', "password":"x", MONGO_URI=x). */
    [/\b([\w-]{0,40}(?:token|secret|password|passwd|api[_-]?key)[\w-]{0,40})(["']?\s*[:=]\s*["']?)[^\s'",}&]+/gi, `$1$2${REDACTED}`]
];

/* Module state. */
let clock = () => Date.now();
let activeClient = null;
let installed = false;
/* True while report() runs synchronously, so console.error calls made inside it are not reported again. */
let reporting = false;
/* Marks the async chain of an owner DM send: console.error calls made inside it (by discord.js or by this file) are not reported. */
const senderScope = new AsyncLocalStorage();
let gitCommit = 'desconocido';
const queue = [];
let queueDropped = 0;
/* Fingerprint -> { lastSent: ms, repeats: number } for the dedupe window. At most MAX_DEDUPE_ENTRIES entries. */
const dedupe = new Map();
/* Timestamps (ms) of the DMs sent in the last hour, for the cap. */
let sentTimes = [];
/* Reports refused by the cap or by a pause and not yet summarized. */
let skipped = 0;
let summaryTimer = null;
/* No DM is attempted before this time (ms): set after a 50007/10013 (one hour) or a 429 (one minute). */
let pausedUntil = 0;

/**
 * Returns the secret values that must never appear in a report: every environment value and every config.json value
 * whose key looks secret (TOKEN, SECRET, PASSWORD, KEY, URI) and that is at least 8 characters long, their
 * URL-encoded forms, and the host names of MONGO_URI. Longest values come first so that a value containing another
 * one is replaced whole.
 * @returns {string[]} Secret values read at call time.
 */
function secretValues() {
    const values = new Set();
    const add = (key, value) => {
        if (typeof value !== 'string' || value.length < 8) return;
        if (key !== 'DISCORD_TOKEN' && !SECRET_KEY_PATTERN.test(key)) return;
        values.add(value);
        const encoded = encodeURIComponent(value);
        if (encoded !== value) values.add(encoded);
    };
    for (const [key, value] of Object.entries(process.env)) add(key, value);
    try {
        for (const [key, value] of Object.entries(require('../config.json'))) add(key, value);
    } catch {
        /* config.json missing or invalid: the environment secrets still apply. */
    }
    for (const host of mongoHosts(process.env.MONGO_URI)) values.add(host);
    return [...values].sort((a, b) => b.length - a.length);
}

/**
 * Extracts the host names of a MongoDB URI (several for a replica-set URI), so a host printed alone in a driver
 * error is scrubbed too. Hosts shorter than 8 characters (for example "mongo" or "db") are left out.
 * @param {string|undefined} uri MongoDB connection string.
 * @returns {string[]} Host names without ports.
 */
function mongoHosts(uri) {
    const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(String(uri || ''));
    if (!match) return [];
    return match[1].split(',')
        .map(host => host.replace(/:\d+$/, '').trim())
        .filter(host => host.length >= 8 && host !== 'localhost' && host !== '127.0.0.1');
}

/**
 * Removes secrets from a text: secret values (see secretValues), then every rule of SCRUB_RULES (MongoDB URIs and
 * Atlas hosts, URL credentials, auth and cookie header values, Bot/Bearer credentials, Discord tokens, secret query
 * parameters and secret-looking keys). Non-string values are returned unchanged.
 * @param {*} value The text to clean.
 * @returns {*} The cleaned text, or the value itself when it is not a string.
 */
function scrub(value) {
    if (typeof value !== 'string' || value.length === 0) return value;
    let out = value;
    for (const secret of secretValues()) {
        out = out.split(secret).join(REDACTED);
    }
    for (const [pattern, replacement] of SCRUB_RULES) {
        out = out.replace(pattern, replacement);
    }
    return out;
}

/**
 * Scrubs every string value of a flat object.
 * @param {Object<string, *>} object Object whose values are text.
 * @returns {Object<string, *>} A new object with the same keys and scrubbed values.
 */
function scrubObject(object) {
    const result = {};
    for (const [key, value] of Object.entries(object)) result[key] = scrub(value);
    return result;
}

/**
 * Cuts a text to a maximum length, ending it with an ellipsis when it is cut.
 * @param {string} text The text to cut.
 * @param {number} max Maximum length in characters.
 * @returns {string} The text, at most max characters long.
 */
function clip(text, max) {
    const value = String(text);
    return value.length > max ? value.slice(0, max - 1) + '…' : value;
}

/**
 * Wraps a text in a Discord code block that fits in max characters (the block markers included).
 * Backtick runs inside the text are broken with a zero-width space so they cannot close the block early.
 * @param {string} text The text to show.
 * @param {number} max Maximum length of the whole block.
 * @returns {string} The code block.
 */
function codeBlock(text, max) {
    return '```\n' + clip(String(text || ' ').replace(/```/g, '`' + ZERO_WIDTH_SPACE + '``'), max - 8) + '\n```';
}

/**
 * Returns the first line of a text.
 * @param {string} text Any text.
 * @returns {string} The first line, trimmed.
 */
function firstLine(text) {
    return String(text).split('\n')[0].trim();
}

/**
 * Replaces every digit run with "#", so that numbers, IDs and snowflakes do not make two identical errors look different.
 * @param {string} text Text to normalize.
 * @returns {string} The normalized text.
 */
function normalizeKey(text) {
    return text.replace(/\d+/g, '#');
}

/**
 * Whether the client has finished its gateway login. discord.js sets readyAt when the client is ready.
 * @param {import('discord.js').Client|null} client The client, or null before install().
 * @returns {boolean} True when the client is ready.
 */
function isReady(client) {
    return Boolean(client && client.readyAt);
}

/**
 * Reads the short git commit of the working copy. Falls back to the version in package.json, then to "desconocido".
 * Called once from install().
 * @returns {string} The commit or version label.
 */
function readGitCommit() {
    try {
        const commit = execSync('git rev-parse --short HEAD', {
            cwd: ROOT,
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 3000
        }).toString().trim();
        if (commit) return commit;
    } catch {
        /* Not a git checkout or git is not installed: use the package version below. */
    }
    try {
        return `v${require(path.join(ROOT, 'package.json')).version}`;
    } catch {
        return 'desconocido';
    }
}

/**
 * Turns the context given by the caller (command, user, guild, channel) into short text fields.
 * Accepts discord.js objects or plain IDs/strings.
 * @param {Object} [context] Caller context: command (string), user, guild, channel.
 * @returns {Object<string, string>} Fields keyed by label: command, user, guild, channel. Missing values are left out.
 */
function normalizeContext(context) {
    const ctx = context || {};
    const result = {};
    if (ctx.command) result.command = String(ctx.command);
    if (ctx.user) {
        result.user = typeof ctx.user === 'string'
            ? ctx.user
            : `${ctx.user.tag ?? ctx.user.username ?? '?'} (${ctx.user.id ?? '?'})`;
    }
    if (ctx.guild) {
        result.guild = typeof ctx.guild === 'string'
            ? ctx.guild
            : `${ctx.guild.name ?? '?'} (${ctx.guild.id ?? '?'})`;
    }
    if (ctx.channel) {
        result.channel = typeof ctx.channel === 'string'
            ? ctx.channel
            : `${ctx.channel.name ? ctx.channel.name + ' ' : ''}(${ctx.channel.id ?? '?'})`;
    }
    return result;
}

/**
 * Takes a snapshot of the process: bot identity, uptime, memory, Node version, platform and commit.
 * @param {import('discord.js').Client|null} client The client, used for the bot tag.
 * @returns {{bot: string, uptime: string, rss: string, heap: string, node: string, platform: string, commit: string}} Text values.
 */
function snapshotProcess(client) {
    const memory = process.memoryUsage();
    return {
        bot: client?.user?.tag ?? 'desconocido',
        uptime: String(Math.round(process.uptime())),
        rss: (memory.rss / MB).toFixed(1),
        heap: (memory.heapUsed / MB).toFixed(1),
        node: process.version,
        platform: process.platform,
        commit: gitCommit
    };
}

/**
 * Builds a report item from the arguments of one error, without sending it.
 * The item holds scrubbed text only and the fingerprint used for dedupe.
 * @param {Array<*>} args The values of the error (console.error arguments, or the rejection reason).
 * @param {Object} [context] Caller context (see normalizeContext).
 * @param {string} kind What reported the error: console.error, unhandledRejection, uncaughtException, discord client, comando.
 * @returns {{kind: string, at: string, short: string, detail: string, fingerprint: string, context: Object<string,string>, proc: Object<string,string>}}
 */
function buildItem(args, context, kind) {
    const now = clock();
    const error = args.find(arg => arg instanceof Error);
    const shortText = args
        .map(arg => (arg instanceof Error
            ? `${arg.name}: ${arg.message}`
            : typeof arg === 'string' ? arg : util.inspect(arg, { depth: 3, maxStringLength: 2000 })))
        .join(' ');
    /* Scrubbed before it is cut, so a cut never leaves part of a secret that the patterns would no longer match. */
    const detail = scrub(args
        .map(arg => (typeof arg === 'string' ? arg : util.inspect(arg, { depth: 3, maxStringLength: 5000 })))
        .join('\n')).slice(0, MAX_DETAIL_CHARS);
    const stackFrame = error && error.stack
        ? (error.stack.split('\n').find(line => line.trim().startsWith('at ')) || '')
        : '';
    const short = clip(firstLine(scrub(shortText)), 300);
    const fingerprint = normalizeKey(`${kind}|${short}|${scrub(stackFrame.trim())}`);
    return {
        kind,
        at: new Date(now).toISOString(),
        short,
        detail,
        fingerprint,
        context: scrubObject(normalizeContext(context)),
        proc: scrubObject(snapshotProcess(activeClient))
    };
}

/**
 * Builds the embed and files of an error DM.
 * @param {ReturnType<typeof buildItem>} item The report item.
 * @param {number} repeats How many times the same error happened and was not sent in the last hour.
 * @returns {Object} The message payload for User#send.
 */
function buildErrorPayload(item, repeats) {
    const embed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle('🚨 Error en el bot')
        .setTimestamp(new Date(item.at));
    if (repeats > 0) {
        embed.setDescription(`Se repitió ${repeats} veces en la última hora`);
    }
    embed.addFields({ name: 'Tipo', value: clip(item.kind, 1024), inline: true });
    embed.addFields({ name: 'Mensaje', value: codeBlock(item.short, 1000) });

    const labels = { command: 'Comando', user: 'Usuario', guild: 'Servidor', channel: 'Canal' };
    for (const key of Object.keys(labels)) {
        if (item.context[key]) embed.addFields({ name: labels[key], value: clip(item.context[key], 1024), inline: true });
    }

    const p = item.proc;
    embed.addFields({
        name: 'Proceso',
        value: clip(`bot: ${p.bot}\nuptime: ${p.uptime}s · RSS ${p.rss} MB · heap ${p.heap} MB\nNode ${p.node} · ${p.platform}\ncommit: ${p.commit}`, 1024)
    });

    const payload = { embeds: [embed], allowedMentions: { parse: [] } };
    if (item.detail.length > ATTACHMENT_THRESHOLD) {
        const name = `error-${item.at.replace(/[:.]/g, '-')}.txt`;
        payload.files = [new AttachmentBuilder(Buffer.from(item.detail, 'utf8'), { name })];
        embed.addFields({ name: 'Detalle', value: `Adjunto: ${name}` });
    } else {
        embed.addFields({ name: 'Detalle', value: codeBlock(item.detail, 1000) });
    }
    return payload;
}

/**
 * Builds the summary DM that says how many reports were not sent because of the hourly cap.
 * @param {number} count Number of skipped reports.
 * @returns {Object} The message payload for User#send.
 */
function buildSummaryPayload(count) {
    const embed = new EmbedBuilder()
        .setColor(0xe67e22)
        .setTitle('🚨 Error en el bot')
        .setDescription(summaryText(count))
        .setTimestamp(new Date(clock()));
    return { embeds: [embed], allowedMentions: { parse: [] } };
}

/**
 * Text of the summary DM. The dashboard reporter uses the same sentence.
 * @param {number} count Number of omitted reports.
 * @returns {string} Spanish summary sentence.
 */
function summaryText(count) {
    return `Se omitieron ${count} errores por superar el límite de ${DM_CAP_PER_HOUR} avisos por hora o porque no se pudo enviar el MD; revisa la consola.`;
}

/**
 * Sends one payload to the owner (config.OWNER_ID, read at call time). Never throws: a failure is written with
 * the original console.error only. The send runs inside senderScope, so console.error calls made during it are not
 * reported. When Discord says the owner does not accept DMs (50007) or does not exist (10013), sending pauses for
 * one hour; after a rate limit (429) it pauses for one minute. Reports made during a pause are counted for the summary.
 * @param {Object} payload The message payload.
 * @returns {Promise<boolean>} True when the DM was sent.
 */
async function sendToOwner(payload) {
    try {
        const config = require('../config.json');
        if (!config.OWNER_ID) {
            originalError('[errorReporter] OWNER_ID no está configurado; el reporte no se envió por MD.');
            return false;
        }
        await senderScope.run(true, async () => {
            const owner = await activeClient.users.fetch(config.OWNER_ID);
            await owner.send(payload);
        });
        return true;
    } catch (error) {
        const pause = pauseFor(error);
        if (pause > 0) pausedUntil = Math.max(pausedUntil, clock() + pause);
        originalError(`[errorReporter] No se pudo enviar el reporte por MD al dueño${pause > 0 ? ` (envíos en pausa ${Math.round(pause / 60000)} min)` : ''}:`, scrub(String(error && error.message ? error.message : error)));
        return false;
    }
}

/**
 * How long sending must pause after a failed DM.
 * @param {*} error The error thrown by the send (a discord.js DiscordAPIError, RateLimitError or any other value).
 * @returns {number} Pause in ms: one hour for 50007 (DMs closed) and 10013 (unknown user), one minute for a 429, else 0.
 */
function pauseFor(error) {
    const code = error && error.code;
    if (code === 50007 || code === 10013) return DM_CLOSED_PAUSE_MS;
    if ((error && error.status === 429) || (error && error.name === 'RateLimitError')) return RATE_LIMIT_PAUSE_MS;
    return 0;
}

/**
 * Removes the DMs older than one hour from the cap counter.
 * @param {number} now Current time in ms.
 * @returns {void}
 */
function pruneSent(now) {
    sentTimes = sentTimes.filter(time => now - time < HOUR_MS);
}

/**
 * Removes dedupe entries whose window has passed, once the map gets large.
 * @param {number} now Current time in ms.
 * @returns {void}
 */
function pruneDedupe(now) {
    if (dedupe.size <= MAX_DEDUPE_ENTRIES) return;
    for (const [key, entry] of dedupe) {
        if (now - entry.lastSent >= DEDUPE_WINDOW_MS) dedupe.delete(key);
    }
    /* Hard cap: the Map keeps insertion order and deliver() re-inserts on every send, so the first key is the oldest. */
    while (dedupe.size > MAX_DEDUPE_ENTRIES) dedupe.delete(dedupe.keys().next().value);
}

/**
 * Time (ms) at which the next DM may be sent: after the pause, and after the oldest DM of the hour leaves the
 * window when the cap is full.
 * @param {number} now Current time in ms (sentTimes already pruned).
 * @returns {number} Time in ms, never earlier than now.
 */
function nextSlotAt(now) {
    const capFreeAt = sentTimes.length >= DM_CAP_PER_HOUR ? sentTimes[0] + HOUR_MS : now;
    return Math.max(now, pausedUntil, capFreeAt);
}

/**
 * Arms the timer that sends the summary DM when the next DM slot is free (see nextSlotAt). Only one timer is armed
 * at a time. The timer is unref'd so it never keeps the process alive.
 * @param {number} now Current time in ms.
 * @returns {void}
 */
function scheduleSummary(now) {
    if (summaryTimer || skipped === 0) return;
    const delay = Math.max(nextSlotAt(now) - now, MIN_SUMMARY_DELAY_MS);
    summaryTimer = setTimeout(() => {
        summaryTimer = null;
        flushSummary().catch(error => originalError('[errorReporter] Falló el resumen:', error));
    }, delay);
    if (summaryTimer.unref) summaryTimer.unref();
}

/**
 * Sends the summary DM for the reports skipped by the hourly cap or by a pause, once a slot is free again.
 * If no slot is free yet, it re-arms the timer and sends nothing. If the send fails with a pause (DMs closed,
 * rate limit), the count is kept for the next attempt.
 * @returns {Promise<void>} Resolves when the summary was sent or no summary was needed.
 */
async function flushSummary() {
    const now = clock();
    pruneSent(now);
    if (skipped === 0) return;
    if (nextSlotAt(now) > now) {
        scheduleSummary(now);
        return;
    }
    const count = skipped;
    skipped = 0;
    sentTimes.push(now);
    const sent = await sendToOwner(buildSummaryPayload(count));
    if (!sent && pausedUntil > clock()) {
        skipped += count;
        scheduleSummary(clock());
    }
}

/**
 * Applies the dedupe window, the pause and the hourly cap to one item, then sends it or counts it. A pending summary
 * is sent first when a slot is free. A report that fails because sending got paused is counted for the summary.
 * @param {ReturnType<typeof buildItem>} item The report item.
 * @returns {Promise<void>} Resolves after the DM was sent, or immediately when the item was counted.
 */
async function deliver(item) {
    const now = clock();
    const entry = dedupe.get(item.fingerprint);
    if (entry && now - entry.lastSent < DEDUPE_WINDOW_MS) {
        entry.repeats += 1;
        return;
    }
    pruneSent(now);
    /* flushSummary() takes its slot synchronously (before its first await), so it is started, not awaited, here. */
    const summaryJob = skipped > 0 && nextSlotAt(now) <= now ? flushSummary() : Promise.resolve();
    if (nextSlotAt(now) > now) {
        skipped += 1;
        scheduleSummary(now);
        await summaryJob;
        return;
    }
    const repeats = entry ? entry.repeats : 0;
    dedupe.delete(item.fingerprint);
    dedupe.set(item.fingerprint, { lastSent: now, repeats: 0 });
    pruneDedupe(now);
    sentTimes.push(now);
    const sent = await sendToOwner(buildErrorPayload(item, repeats));
    if (!sent && pausedUntil > clock()) {
        skipped += 1;
        scheduleSummary(clock());
    }
    await summaryJob;
}

/**
 * Sends the queued reports once the client is ready. Called on ClientReady, or right away when the client
 * was already ready at install().
 * @returns {Promise<void>} Resolves when the queue is empty or the client stopped being ready.
 */
async function flushQueue() {
    if (queueDropped > 0) {
        originalError(`[errorReporter] Se descartaron ${queueDropped} reportes porque la cola estaba llena antes de conectar.`);
        queueDropped = 0;
    }
    while (queue.length > 0 && isReady(activeClient)) {
        const item = queue.shift();
        try {
            await deliver(item);
        } catch (error) {
            originalError('[errorReporter] Fallo al enviar un reporte en cola:', error);
        }
    }
}

/**
 * Reports an error to the owner. The caller decides what is printed; this function only sends (or queues) the DM.
 * Reports made before the client is ready are queued (up to 20). Never throws, and the returned promise never rejects.
 * Calls made while a report is being built are ignored, so the reporter cannot report its own work.
 * @param {*} input An Error, a value, or an array of console.error arguments.
 * @param {Object} [context] Who and where: command (string), user, guild, channel (discord.js objects or IDs).
 * @param {string} [kind='console.error'] What reported the error (for example 'comando' or 'discord client').
 * @returns {Promise<void>} Resolves after the DM was sent, or right away when the report was queued, counted or dropped.
 */
function report(input, context, kind = 'console.error') {
    if (reporting) return Promise.resolve();
    reporting = true;
    let job = null;
    try {
        const args = Array.isArray(input) ? input : [input];
        const item = buildItem(args, context, kind);
        if (!isReady(activeClient)) {
            if (queue.length < QUEUE_CAP) queue.push(item);
            else queueDropped += 1;
            return Promise.resolve();
        }
        job = deliver(item);
    } catch (error) {
        originalError('[errorReporter] No se pudo preparar el reporte:', error);
        return Promise.resolve();
    } finally {
        reporting = false;
    }
    return job.catch(error => originalError('[errorReporter] Fallo al enviar el reporte:', error));
}

/**
 * Reports an error thrown by a command, with its context. Used by events/interactionCreate.js.
 * The caller still logs the error (with originalError) and keeps the user-facing reply.
 * @param {Error} error The error that was thrown.
 * @param {Object} context Command name (command), user, guild and channel of the interaction.
 * @returns {Promise<void>} Same as report().
 */
function reportError(error, context) {
    return report([error], context, 'comando');
}

/**
 * Installs the reporter on the client. Call once, right after the client is created (before login).
 * Wraps console.error, registers the process handlers (unhandledRejection and uncaughtException), reports the
 * client 'error' and 'shardError' events, and flushes the queue on ClientReady.
 * Calling it again only updates the client.
 * @param {import('discord.js').Client} client The discord.js client.
 * @returns {void}
 */
function install(client) {
    activeClient = client;
    if (installed) return;
    installed = true;
    gitCommit = readGitCommit();

    console.error = function reportingConsoleError(...args) {
        originalError(...args);
        /* A console.error made while an owner DM is being sent (discord.js, this file) is only printed. */
        if (senderScope.getStore()) return;
        report(args, undefined, 'console.error');
    };

    process.on('unhandledRejection', (reason) => {
        originalError('[unhandledRejection]', reason);
        report([reason], undefined, 'unhandledRejection');
    });

    /* The default Node behavior is kept: the process exits with code 1. The report gets up to 3 s to leave first. */
    process.on('uncaughtException', (error) => {
        originalError('[uncaughtException]', error);
        let timer = null;
        const wait = new Promise(resolve => {
            timer = setTimeout(resolve, UNCAUGHT_EXIT_WAIT_MS);
        });
        Promise.race([report([error], undefined, 'uncaughtException'), wait]).then(
            () => { clearTimeout(timer); process.exit(1); },
            () => { clearTimeout(timer); process.exit(1); }
        );
    });

    client.on('error', (error) => report([error], undefined, 'discord client'));
    client.on('shardError', (error) => report([error], undefined, 'discord client'));

    if (isReady(client)) {
        flushQueue();
    } else {
        client.once(Events.ClientReady, () => {
            flushQueue();
        });
    }
}

/**
 * Test hooks. Not used by the bot: they let a test move the clock and inspect the state.
 * @type {{setClock: function(function(): number): void, flushSummary: function(): Promise<void>, flushQueue: function(): Promise<void>, reset: function(): void, state: function(): Object}}
 */
const _internal = {
    /**
     * Replaces the clock (ms since epoch) used for the dedupe window, the cap and the timestamps.
     * @param {function(): number} fn Returns the current time in ms.
     * @returns {void}
     */
    setClock(fn) {
        clock = fn;
    },
    flushSummary,
    flushQueue,
    /**
     * Clears the dedupe map, the cap counter, the skipped count and the queue.
     * @returns {void}
     */
    reset() {
        dedupe.clear();
        sentTimes = [];
        skipped = 0;
        queue.length = 0;
        queueDropped = 0;
        pausedUntil = 0;
        if (summaryTimer) clearTimeout(summaryTimer);
        summaryTimer = null;
    },
    /**
     * Current state of the counters.
     * @returns {{sent: number, skipped: number, dedupeEntries: number, queued: number, pausedUntil: number, summaryArmed: boolean}} Counts.
     */
    state() {
        return { sent: sentTimes.length, skipped, dedupeEntries: dedupe.size, queued: queue.length, pausedUntil, summaryArmed: Boolean(summaryTimer) };
    }
};

module.exports = {
    install,
    report,
    reportError,
    scrub,
    originalError,
    _internal
};
