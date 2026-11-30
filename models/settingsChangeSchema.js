/**
 * @file Mongoose model "SettingsChange" (collection "settingschanges"). Activity log of the editable settings:
 * one document per changed key, written by services/settingsService.js. The web dashboard reads it too.
 *
 * Fields:
 *   guildId   {String}  required. Discord guild ID.
 *   key       {String}  required. Setting name (one of SETTINGS_KEYS in models/guildSettingsSchema.js).
 *   oldValue  {Mixed}   value before the change (null when there was none).
 *   newValue  {Mixed}   value after the change.
 *   actorId   {String}  required. User ID that made the change, or 'system' for the initial import.
 *   actorTag  {String}  optional. Readable name of the actor at the time of the change.
 *   source    {String}  required. 'command' (slash command), 'dashboard' or 'import'.
 *   createdAt {Date}    default now. Indexed descending. Documents expire after SETTINGS_CHANGE_TTL_SECONDS (180 days).
 */
const mongoose = require('mongoose');

/* Retention of the activity log: 180 days, in seconds. */
const SETTINGS_CHANGE_TTL_SECONDS = 180 * 24 * 60 * 60;

/* Schema definition; the fields are described in the file header. */
const settingsChangeSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    key: { type: String, required: true },
    oldValue: { type: mongoose.Schema.Types.Mixed },
    newValue: { type: mongoose.Schema.Types.Mixed },
    actorId: { type: String, required: true },
    actorTag: { type: String },
    source: { type: String, enum: ['command', 'dashboard', 'import'], required: true },
    createdAt: { type: Date, default: Date.now }
});

/* TTL index: MongoDB deletes each document 180 days after its createdAt. */
settingsChangeSchema.index({ createdAt: -1 }, { expireAfterSeconds: SETTINGS_CHANGE_TTL_SECONDS });

/* Explicit collection name, shared with the dashboard (dashboard/CONTRACT.md). */
module.exports = mongoose.model('SettingsChange', settingsChangeSchema, 'settingschanges');
