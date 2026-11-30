/**
 * @file Settings endpoints: GET/PATCH /api/settings (guildsettings), PUT /api/prefix and PUT /api/welcome.
 * Writes are CSRF protected, admin only, validated against the live guild, change only the keys that differ,
 * and are audited (settingschanges + log channel embed). null clears a key (the bot treats null as "cleared"), but only
 * for the optional keys in CLEARABLE_KEYS; LOG_CHANNEL_ID, AUDITORY_CHANNEL_ID and JAIL_ROLE_ID must stay set.
 */
import express from 'express';
import { z } from 'zod';
import { config } from '../env.js';
import { GuildSettings, Prefix, Welcome, requireDb } from '../db.js';
import { channelTypeName, getGuildChannels, getGuildRoles } from '../discord.js';
import { HttpError, parseWith } from '../errors.js';
import { recordChanges } from '../audit.js';
import { requireRole } from '../roles.js';
import { requireCsrf } from '../security.js';
import { snowflakeSchema } from '../serialize.js';

/** Keys whose value must be a text or announcement channel. */
const TEXT_CHANNEL_KEYS = ['LOG_CHANNEL_ID', 'AUDITORY_CHANNEL_ID', 'REPORT_CHANNEL_ID', 'videosChannel'];
/** Keys whose value must be a category channel. */
const CATEGORY_KEYS = ['TICKETS_CATEGORY_ID'];
/** Keys whose value must be an existing, non-managed role other than @everyone. */
const ROLE_KEYS = ['JAIL_ROLE_ID'];
/** Keys stored as plain strings. */
const PLAIN_KEYS = ['youtubeChannelId'];
const MOD_ROLES_LIMIT = 25;
const WELCOME_MESSAGE_MAX = 1500;
const PREFIX_MAX = 5;
const PREFIX_ALLOWED = /^[\p{L}\p{N}_~$!.:^@%&+\-=[\]{}|;'",<>/?`¡¿]+$/u;
const MESSAGE_CHANNEL_TYPES = ['text', 'announcement'];
const NOT_INITIALIZED_MESSAGE = 'El bot todavía no ha creado la configuración; inícialo una vez';

const nullableSnowflake = snowflakeSchema.nullable();
const requiredSnowflake = z.string({ error: 'es obligatorio y no se puede vaciar' })
    .regex(/^\d{17,20}$/, 'ID de Discord no válido');

const settingsPatchSchema = z.strictObject({
    LOG_CHANNEL_ID: requiredSnowflake.optional(),
    AUDITORY_CHANNEL_ID: requiredSnowflake.optional(),
    REPORT_CHANNEL_ID: nullableSnowflake.optional(),
    videosChannel: nullableSnowflake.optional(),
    TICKETS_CATEGORY_ID: nullableSnowflake.optional(),
    JAIL_ROLE_ID: requiredSnowflake.optional(),
    youtubeChannelId: z.string().regex(/^UC[\w-]{22}$/, 'debe ser un ID de canal de YouTube (UC...)').nullable().optional(),
    MOD_ROLES: z.array(snowflakeSchema).max(MOD_ROLES_LIMIT, `puede tener como máximo ${MOD_ROLES_LIMIT} roles`)
        .refine((ids) => new Set(ids).size === ids.length, 'no puede repetir roles')
        .optional()
}, { error: (issue) => (issue.code === 'unrecognized_keys' ? 'contiene campos que no se pueden cambiar' : undefined) }).refine(
    (body) => Object.keys(body).length > 0,
    'indica al menos un ajuste'
);

const prefixBodySchema = z.strictObject({
    prefix: z.string()
        .transform((value) => value.trim())
        .pipe(z.string()
            .min(1, 'no puede estar vacío')
            .max(PREFIX_MAX, `puede tener hasta ${PREFIX_MAX} caracteres`)
            .refine((value) => !/\s/.test(value), 'no puede contener espacios')
            .refine((value) => !/^<[@#!]/.test(value), 'no puede empezar con una mención')
            .refine((value) => PREFIX_ALLOWED.test(value), 'tiene caracteres no permitidos'))
});

const welcomeBodySchema = z.strictObject({
    channelId: snowflakeSchema,
    message: z.string()
        .min(1, 'no puede estar vacío')
        .max(WELCOME_MESSAGE_MAX, `puede tener hasta ${WELCOME_MESSAGE_MAX} caracteres`)
        .refine((value) => value.trim().length > 0, 'no puede estar vacío'),
    image: z.boolean()
});

const router = express.Router();

/**
 * Builds the GET /api/settings payload from the three documents that make it up.
 * @param {object|null} settings - guildsettings document.
 * @param {object|null} prefix - prefixes document.
 * @param {object|null} welcome - welcomes document.
 * @returns {object} Contract shape (includes defaultPrefix, the prefix the bot uses when prefix is null).
 */
function buildSettingsView(settings, prefix, welcome) {
    const values = {};
    for (const key of [...TEXT_CHANNEL_KEYS, ...CATEGORY_KEYS, ...ROLE_KEYS, ...PLAIN_KEYS]) {
        values[key] = settings?.[key] ?? null;
    }
    values.MOD_ROLES = settings?.MOD_ROLES ?? [];
    return {
        settings: values,
        prefix: prefix?.prefix ?? null,
        defaultPrefix: config.DEFAULT_PREFIX,
        welcome: welcome ? { channelId: welcome.channelId, message: welcome.message, image: Boolean(welcome.image) } : null,
        updatedAt: settings?.updatedAt ?? null,
        updatedBy: settings?.updatedBy ?? null
    };
}

/**
 * Reads the complete settings view from MongoDB.
 * @returns {Promise<object>} Contract shape.
 */
async function readSettingsView() {
    const guildId = config.GUILD_ID;
    const [settings, prefix, welcome] = await Promise.all([
        GuildSettings.findOne({ guildId }).lean(),
        Prefix.findOne({ guildId }).lean(),
        Welcome.findOne({ guildId }).lean()
    ]);
    return buildSettingsView(settings, prefix, welcome);
}

/**
 * Returns the audit actor for the current request.
 * @param {import('express').Request} req - Request with a session user.
 * @returns {{id: string, tag: string}} Actor id and display name.
 */
function actorOf(req) {
    const user = req.session.user;
    return { id: user.id, tag: user.globalName || user.username };
}

/**
 * Returns the log channel configured in guildsettings, if any.
 * @returns {Promise<string|null>} Channel ID or null.
 */
async function currentLogChannel() {
    const doc = await GuildSettings.findOne({ guildId: config.GUILD_ID }, { LOG_CHANNEL_ID: 1 }).lean();
    return doc?.LOG_CHANNEL_ID ?? null;
}

/**
 * Throws the standard 409 used when the bot has not created the guildsettings document yet.
 * @throws {HttpError} 409 settings_not_initialized.
 */
function notInitialized() {
    throw new HttpError(409, 'settings_not_initialized', NOT_INITIALIZED_MESSAGE);
}

/**
 * Checks that a channel ID exists in the guild and has one of the allowed types.
 * @param {string} key - Setting key (for the message).
 * @param {string} channelId - Candidate channel ID.
 * @param {Map<string, object>} channelsById - Guild channels by ID.
 * @param {string[]} allowedTypes - Allowed contract type names.
 * @returns {void}
 * @throws {HttpError} 400 invalid_channel.
 */
function assertChannel(key, channelId, channelsById, allowedTypes) {
    const channel = channelsById.get(channelId);
    if (!channel || !allowedTypes.includes(channelTypeName(channel.type))) {
        throw new HttpError(400, 'invalid_channel', `${key}: el canal no existe en el servidor o no es del tipo correcto.`);
    }
}

/**
 * Checks that a role ID exists, is not managed by an integration and is not @everyone.
 * @param {string} key - Setting key (for the message).
 * @param {string} roleId - Candidate role ID.
 * @param {Map<string, object>} rolesById - Guild roles by ID.
 * @returns {void}
 * @throws {HttpError} 400 invalid_role.
 */
function assertRole(key, roleId, rolesById) {
    const role = rolesById.get(roleId);
    if (!role || role.managed || roleId === config.GUILD_ID) {
        throw new HttpError(400, 'invalid_role', `${key}: el rol no existe, lo gestiona una integración o es @everyone.`);
    }
}

/**
 * Loads guild channels or roles by ID for validation. When any requested ID is missing from the cached list, the
 * list is fetched once more bypassing the cache (a channel or role created in the last minute), before rejecting.
 * @param {(options?: {fresh?: boolean}) => Promise<Array<{id: string}>>} loader - getGuildChannels or getGuildRoles.
 * @param {string[]} ids - IDs that will be looked up.
 * @returns {Promise<Map<string, object>>} Items by ID.
 */
async function loadById(loader, ids) {
    if (ids.length === 0) return new Map();
    let byId = new Map((await loader()).map((item) => [item.id, item]));
    if (ids.some((id) => !byId.has(id))) {
        byId = new Map((await loader({ fresh: true })).map((item) => [item.id, item]));
    }
    return byId;
}

/**
 * Validates every channel and role reference in a settings patch against the live guild.
 * @param {object} body - Parsed PATCH body.
 * @returns {Promise<void>} Resolves when all references are valid.
 * @throws {HttpError} 400 when a reference is invalid.
 */
async function validateSettingsReferences(body) {
    const channelIds = [...TEXT_CHANNEL_KEYS, ...CATEGORY_KEYS].map((key) => body[key]).filter(Boolean);
    const roleIds = [...ROLE_KEYS.map((key) => body[key]).filter(Boolean), ...(body.MOD_ROLES ?? [])];
    const [channelsById, rolesById] = await Promise.all([
        loadById(getGuildChannels, channelIds),
        loadById(getGuildRoles, roleIds)
    ]);

    for (const key of TEXT_CHANNEL_KEYS) {
        if (body[key]) assertChannel(key, body[key], channelsById, MESSAGE_CHANNEL_TYPES);
    }
    for (const key of CATEGORY_KEYS) {
        if (body[key]) assertChannel(key, body[key], channelsById, ['category']);
    }
    for (const key of ROLE_KEYS) {
        if (body[key]) assertRole(key, body[key], rolesById);
    }
    for (const roleId of body.MOD_ROLES ?? []) {
        assertRole('MOD_ROLES', roleId, rolesById);
    }
}

/**
 * Compares two stored or incoming values for equality.
 * @param {unknown} a - First value.
 * @param {unknown} b - Second value.
 * @returns {boolean} True when they serialize identically.
 */
function sameValue(a, b) {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * GET /api/settings handler.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function getSettings(req, res, next) {
    try {
        res.json(await readSettingsView());
    } catch (err) {
        next(err);
    }
}

/**
 * PATCH /api/settings handler: validates, writes only changed keys with $set, then audits.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function patchSettings(req, res, next) {
    try {
        const body = parseWith(settingsPatchSchema, req.body);
        const guildId = config.GUILD_ID;
        const current = await GuildSettings.findOne({ guildId }).lean();
        if (!current) notInitialized();
        await validateSettingsReferences(body);

        const changes = [];
        for (const key of Object.keys(body)) {
            const oldValue = key === 'MOD_ROLES' ? (current.MOD_ROLES ?? []) : (current[key] ?? null);
            const newValue = body[key] ?? (key === 'MOD_ROLES' ? [] : null);
            if (!sameValue(oldValue, newValue)) changes.push({ key, oldValue, newValue });
        }
        if (changes.length === 0) {
            res.json(await readSettingsView());
            return;
        }

        const $set = { updatedAt: new Date(), updatedBy: req.session.user.id };
        for (const change of changes) $set[change.key] = change.newValue;
        const updated = await GuildSettings.findOneAndUpdate({ guildId }, { $set }, { new: true, upsert: false, lean: true });
        if (!updated) notInitialized();

        await recordChanges({
            requestId: req.requestId,
            actor: actorOf(req),
            changes,
            logChannelId: updated.LOG_CHANNEL_ID ?? null
        });
        res.json(await readSettingsView());
    } catch (err) {
        next(err);
    }
}

/**
 * PUT /api/prefix handler: upserts the guild's custom prefix when it changes, then audits.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function putPrefix(req, res, next) {
    try {
        const { prefix } = parseWith(prefixBodySchema, req.body);
        const guildId = config.GUILD_ID;
        const previous = await Prefix.findOne({ guildId }).lean();
        if (previous?.prefix === prefix) {
            res.json({ prefix });
            return;
        }
        await Prefix.findOneAndUpdate({ guildId }, { $set: { prefix } }, { upsert: true, setDefaultsOnInsert: true });
        await recordChanges({
            requestId: req.requestId,
            actor: actorOf(req),
            changes: [{ key: 'prefix', oldValue: previous?.prefix ?? null, newValue: prefix }],
            logChannelId: await currentLogChannel()
        });
        res.json({ prefix });
    } catch (err) {
        next(err);
    }
}

/**
 * PUT /api/welcome handler: upserts the welcome configuration when it changes, then audits.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function putWelcome(req, res, next) {
    try {
        const body = parseWith(welcomeBodySchema, req.body);
        const guildId = config.GUILD_ID;
        assertChannel('channelId', body.channelId, await loadById(getGuildChannels, [body.channelId]), MESSAGE_CHANNEL_TYPES);

        const welcome = { channelId: body.channelId, message: body.message, image: body.image };
        const previous = await Welcome.findOne({ guildId }).lean();
        const previousView = previous ? { channelId: previous.channelId, message: previous.message, image: Boolean(previous.image) } : null;
        if (previousView && sameValue(previousView, welcome)) {
            res.json(welcome);
            return;
        }

        await Welcome.findOneAndUpdate({ guildId }, { $set: welcome }, { upsert: true, setDefaultsOnInsert: true });
        await recordChanges({
            requestId: req.requestId,
            actor: actorOf(req),
            changes: [{ key: 'welcome', oldValue: previousView, newValue: welcome }],
            logChannelId: await currentLogChannel()
        });
        res.json(welcome);
    } catch (err) {
        next(err);
    }
}

router.get('/settings', requireRole('mod'), requireDb, getSettings);
router.patch('/settings', requireCsrf, requireRole('admin', { fresh: true }), requireDb, patchSettings);
router.put('/prefix', requireCsrf, requireRole('admin', { fresh: true }), requireDb, putPrefix);
router.put('/welcome', requireCsrf, requireRole('admin', { fresh: true }), requireDb, putWelcome);

export default router;
