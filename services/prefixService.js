/**
 * @file Per-guild text-command prefix service.
 *
 * Source of truth: the "Prefix" collection (models/prefixSchema.js). Reads are served from an
 * in-memory Map (guildId -> prefix) loaded at startup by load() (called from index.js) and updated by
 * setPrefix(). Only process-local: multiple bot instances would not share changes until restarted.
 *
 * Resolution rule: a guild with a custom prefix uses ONLY that prefix (the defaults stop working there);
 * other guilds, and DMs, use the defaults from config.json "PREFIX" (string or array).
 */
const PrefixSchema = require('../models/prefixSchema');
const config = require('../config.json');

/**
 * In-memory cache of custom prefixes: Map<guildId: string, prefix: string>.
 * Only guilds with a custom prefix are present.
 */
const cache = new Map();

/**
 * Returns the default prefixes from config.json "PREFIX". Accepts a string or an array.
 * @returns {string[]} Non-empty default prefixes (falls back to ['c!'] when PREFIX is missing).
 */
function defaultPrefixes() {
    const raw = Array.isArray(config.PREFIX) ? config.PREFIX : [config.PREFIX || 'c!'];
    return raw.map(String).filter(prefix => prefix.length > 0);
}

/**
 * Reloads every custom prefix from MongoDB into the cache. Called at startup (index.js).
 * The cache is cleared first; if the query fails, the cache stays empty and defaults apply.
 * Errors are logged, not thrown.
 * @returns {Promise<void>}
 */
async function load() {
    cache.clear();
    try {
        const docs = await PrefixSchema.find({}, { guildId: 1, prefix: 1, _id: 0 }).lean();
        for (const doc of docs) {
            if (doc.prefix) cache.set(doc.guildId, doc.prefix);
        }
        console.log(`Prefijos cargados para ${cache.size} servidor(es).`);
    } catch (err) {
        console.error('No se pudieron cargar los prefijos:', err.message);
    }
}

/**
 * Returns the prefixes that apply in a guild. Used by events/messageCreate.js and utils/interactionCompat.js.
 * @param {string|undefined} guildId - Guild ID, or undefined in DMs.
 * @returns {string[]} A single-element array with the custom prefix, or the default prefixes.
 */
function getPrefixes(guildId) {
    if (guildId && cache.has(guildId)) return [cache.get(guildId)];
    return defaultPrefixes();
}

/**
 * Saves a custom prefix for a guild (upsert in MongoDB) and updates the cache.
 * Does NOT validate the value; callers must run validatePrefix first.
 * @param {string} guildId - Discord guild ID.
 * @param {string} prefix - New prefix, already validated.
 * @returns {Promise<string>} The stored prefix.
 * @throws {Error} Database errors propagate; the cache is then not updated.
 */
async function setPrefix(guildId, prefix) {
    await PrefixSchema.findOneAndUpdate(
        { guildId },
        { $set: { prefix } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    cache.set(guildId, prefix);
    return prefix;
}

/**
 * Validates a candidate prefix.
 * Rules: not empty after trimming; at most 5 characters; no whitespace; must not start with a mention
 * (<@, <#, <!); only letters, digits and the symbols listed in the regex below.
 * @param {*} prefix - Raw input (converted with String()).
 * @returns {{value: string}|{error: string}} The trimmed value, or an error message in Spanish.
 */
function validatePrefix(prefix) {
    const value = String(prefix || '').trim();
    if (!value) return { error: 'El prefijo no puede estar vacío.' };
    if (value.length > 5) return { error: 'El prefijo puede tener hasta 5 caracteres.' };
    if (/\s/.test(value)) return { error: 'El prefijo no puede contener espacios.' };
    if (/^<[@#!]/.test(value)) return { error: 'El prefijo no puede empezar con una mención.' };
    /*
     * Allowed character set. Length is counted in UTF-16 code units, so some emoji count as 2.
     */
    if (!/^[\p{L}\p{N}_~$!.:^@%&+\-=[\]{}|;'",<>/?`¡¿]+$/u.test(value)) {
        return { error: 'El prefijo tiene caracteres no permitidos.' };
    }
    return { value };
}

module.exports = { load, getPrefixes, setPrefix, defaultPrefixes, validatePrefix };
