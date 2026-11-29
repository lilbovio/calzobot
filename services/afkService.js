/**
 * @file AFK state service. Keeps AFK users in a Map (in-memory cache) and writes every change
 * to the AFK MongoDB collection (models/afkSchema.js).
 *
 * Lifecycle:
 *   - load() is called once at startup by index.js, before the bot logs in.
 *   - set() is called by commands/utility/afk.js.
 *   - isAfk(), get() and clear() are called by events/messageCreate.js.
 *
 * Cache entries are keyed by Discord user ID and hold { reason: string, timestamp: Date }.
 * Reads only use the cache. Writes go to the database first.
 */
const AFK = require('../models/afkSchema');

/* In-memory mirror of the AFK collection: userId -> { reason, timestamp }. Only AFK users are present. */
const cache = new Map();

/**
 * Loads every AFK document from MongoDB into the cache. Called once at startup.
 * The cache is cleared first, so a failed load leaves it empty.
 *
 * @returns {Promise<void>} Resolves when the load finishes. Errors are logged, not thrown.
 */
async function load() {
    cache.clear();
    try {
        const docs = await AFK.find({}, { userId: 1, reason: 1, timestamp: 1, _id: 0 }).lean();
        for (const doc of docs) {
            cache.set(doc.userId, { reason: doc.reason, timestamp: doc.timestamp });
        }
    } catch (err) {
        console.error('No se pudo cargar el estado AFK:', err.message);
    }
}

/**
 * Checks whether a user is currently AFK. Reads only the cache.
 *
 * @param {string} userId Discord user ID.
 * @returns {boolean} true if the user has an AFK entry.
 */
function isAfk(userId) {
    return cache.has(userId);
}

/**
 * Returns the AFK entry of a user. Reads only the cache.
 *
 * @param {string} userId Discord user ID.
 * @returns {{reason: string, timestamp: Date}|null} The stored reason and the time it was set, or null if the user is not AFK.
 */
function get(userId) {
    return cache.get(userId) || null;
}

/**
 * Marks a user as AFK, or updates the reason and time if the user is already AFK.
 * Writes the database document first, then updates the cache.
 *
 * @param {string} userId Discord user ID.
 * @param {string} reason Reason text. Stored as given. The caller trims it (afk.js limits it to 300 characters).
 * @returns {Promise<void>} Resolves after the database write and the cache update.
 * @throws {Error} If the database write fails. The cache is not changed in that case.
 */
async function set(userId, reason) {
    const timestamp = new Date();
    /* The timestamp is reset on every call, so running /afk again restarts the AFK duration. */
    await AFK.findOneAndUpdate(
        { userId },
        { $set: { reason, timestamp } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    cache.set(userId, { reason, timestamp });
}

/**
 * Removes a user's AFK state from the database and the cache. Called when the user sends a message.
 *
 * @param {string} userId Discord user ID.
 * @returns {Promise<void>} Resolves after the delete.
 * @throws {Error} If the database delete fails. The cache entry is kept in that case.
 */
async function clear(userId) {
    await AFK.deleteOne({ userId });
    cache.delete(userId);
}

/**
 * Returns how many AFK users are in the cache. No other file in this repository calls it.
 *
 * @returns {number} Number of cached AFK entries.
 */
function size() {
    return cache.size;
}

module.exports = { load, isAfk, get, set, clear, size };
