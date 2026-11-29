/**
 * @file Mongoose schema for the audit message log. Model name "Message", so the collection is "messages".
 *
 * Keeps a copy of guild messages so that edits and deletions can be reported in the audit channel.
 * All fields are {String}, none are required, none have defaults, and no indexes are declared here:
 *   messageID    Discord message ID. Used as the lookup key.
 *   content      Message text as it was sent.
 *   authorID     Author's user ID.
 *   authorTag    Author's tag at the time it was stored.
 *   channelID    Channel ID.
 *   channelName  Channel name at the time it was stored.
 *   guildID      Guild ID.
 *
 * Used by files in events/auditored/:
 *   messageCreate.js       inserts a document for each non-bot message outside the audit channel. It also
 *                          prunes the oldest documents above 50000. The check runs on about 2% of messages.
 *   messageUpdate.js,
 *   messageDelete.js       read the stored original by messageID.
 *   messageBulkDelete.js   deletes documents by messageID.
 *
 * Note: the duplicate-key codes (11000/11001) handled in messageCreate.js can only occur if a unique
 * index exists. None is declared in this file or anywhere else in the code, so mongoose never creates one and
 * that branch is dead code. Only a manually created index in the live database could change this
 * (needs runtime check: db.messages.getIndexes()).
 */
const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
    messageID: String,
    content: String,
    authorID: String,
    authorTag: String,
    channelID: String,
    channelName: String,
    guildID: String
});

module.exports = mongoose.model('Message', messageSchema);
