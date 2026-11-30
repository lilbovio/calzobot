/**
 * @file Runtime settings writer. updateConfig() is the one entry point the commands use to change an editable
 * setting. It no longer writes config.json: the value is saved in MongoDB (collection GuildSettings) through
 * services/settingsService.js, applied to the cached config object at once and kept after a restart.
 * config.json only supplies the values for keys that are absent from the database document (see settingsService.apply);
 * a key stored as null means "cleared". While MongoDB is disconnected the call fails at once with a clear error.
 */
const config = require('../config.json');
const settingsService = require('../services/settingsService');

/**
 * Saves one or more editable settings for the bot's guild (config.GUILD_ID).
 * @param {Object<string, string|string[]|null>} changes Keys from SETTINGS_KEYS (models/guildSettingsSchema.js) and their new values.
 * @param {{ actorId?: string, actorTag?: string, source?: 'command'|'dashboard'|'import' }} [meta] Who made the change.
 *        actorId defaults to 'system' and source to 'command'.
 * @returns {Promise<object>} The stored settings document after the change.
 * @throws {Error} When a key is not editable, a value has the wrong type, MongoDB is disconnected, or the database write fails.
 */
async function updateConfig(changes, meta = {}) {
    return settingsService.update(config.GUILD_ID, changes, {
        actorId: meta.actorId || 'system',
        actorTag: meta.actorTag,
        source: meta.source || 'command'
    });
}

module.exports = { updateConfig };
