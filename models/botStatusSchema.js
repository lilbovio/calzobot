/**
 * @file Mongoose model "BotStatus" (collection "botstatuses"). A single document, _id 'bot', that the bot
 * rewrites every 30 s (services/settingsService.js startHeartbeat). The web dashboard reads it to show whether
 * the bot is online. The document is not written while MongoDB is disconnected.
 *
 * Fields:
 *   _id         {String}  always 'bot'.
 *   startedAt   {Date}    when this process started.
 *   lastSeen    {Date}    time of the last heartbeat.
 *   ping        {Number}  client.ws.ping in milliseconds.
 *   guildCount  {Number}  guilds in the client cache.
 *   memberCount {Number}  member count of config.GUILD_ID, or null when that guild is not cached.
 *   version     {String}  version field of package.json.
 */
const mongoose = require('mongoose');

/* Schema definition; the fields are described in the file header. */
const botStatusSchema = new mongoose.Schema({
    _id: { type: String },
    startedAt: { type: Date },
    lastSeen: { type: Date },
    ping: { type: Number },
    guildCount: { type: Number },
    memberCount: { type: Number, default: null },
    version: { type: String }
});

/* Explicit collection name, shared with the dashboard (dashboard/CONTRACT.md). */
module.exports = mongoose.model('BotStatus', botStatusSchema, 'botstatuses');
