/**
 * @file Mongoose schema for the per-guild welcome configuration. Model name "Welcome", so the collection is "welcomes".
 *
 * Fields:
 *   guildId   {String}  required. Discord guild (server) ID. Not declared unique: one document per guild is kept by the upsert in setwelcome.js.
 *   channelId {String}  required. ID of the channel where welcome messages are posted, as typed by the admin.
 *   message   {String}  required. Welcome text. {usuario} is replaced with a mention of the new member.
 *   image     {Boolean} default false. If true, the member's avatar is used as the embed thumbnail.
 *
 * Written by commands/utility/setwelcome.js and read by events/guildMemberAdd.js.
 */
const mongoose = require('mongoose');

const welcomeSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    message: { type: String, required: true },
    image: { type: Boolean, default: false }
});

module.exports = mongoose.model('Welcome', welcomeSchema);

