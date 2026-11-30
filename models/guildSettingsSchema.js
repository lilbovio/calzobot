/**
 * @file Mongoose model "GuildSettings" (collection "guildsettings"). One document per guild with the bot
 * settings that can be changed at runtime, from the slash commands and from the web dashboard.
 * services/settingsService.js copies these values onto the cached config.json object, so the bot applies a
 * change without a restart.
 *
 * Fields:
 *   guildId         {String}   required, unique. Discord guild ID (config.GUILD_ID).
 *   LOG_CHANNEL_ID, AUDITORY_CHANNEL_ID, REPORT_CHANNEL_ID, JAIL_ROLE_ID, TICKETS_CATEGORY_ID,
 *   videosChannel, youtubeChannelId {String} default null. Same names as the keys of config.json. null means
 *                   "cleared" (the bot uses no value); only a field that is absent falls back to config.json.
 *   MOD_ROLES       {[String]} default []. Role IDs that count as staff.
 *   updatedAt       {Date}     when the document was last changed by update().
 *   updatedBy       {String}   user ID of the last change, or 'system' for the first import.
 *
 * Exports: { GuildSettings, SETTINGS_KEYS }. SETTINGS_KEYS is the one list of editable keys; the dashboard and
 * services/settingsService.js use it, so nobody keeps a second copy.
 */
const mongoose = require('mongoose');

/**
 * Keys that can be edited at runtime. Same names as config.json. Anything else sent to settingsService.update()
 * is rejected.
 * @type {ReadonlyArray<string>}
 */
const SETTINGS_KEYS = Object.freeze([
    'LOG_CHANNEL_ID',
    'AUDITORY_CHANNEL_ID',
    'REPORT_CHANNEL_ID',
    'JAIL_ROLE_ID',
    'TICKETS_CATEGORY_ID',
    'videosChannel',
    'youtubeChannelId',
    'MOD_ROLES'
]);

/* Schema definition; the fields are described in the file header. */
const guildSettingsSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    LOG_CHANNEL_ID: { type: String, default: null },
    AUDITORY_CHANNEL_ID: { type: String, default: null },
    REPORT_CHANNEL_ID: { type: String, default: null },
    JAIL_ROLE_ID: { type: String, default: null },
    TICKETS_CATEGORY_ID: { type: String, default: null },
    videosChannel: { type: String, default: null },
    youtubeChannelId: { type: String, default: null },
    MOD_ROLES: { type: [String], default: [] },
    updatedAt: { type: Date },
    updatedBy: { type: String }
});

/** @type {import('mongoose').Model} Explicit collection name, shared with the dashboard (dashboard/CONTRACT.md). */
const GuildSettings = mongoose.model('GuildSettings', guildSettingsSchema, 'guildsettings');

module.exports = { GuildSettings, SETTINGS_KEYS };
