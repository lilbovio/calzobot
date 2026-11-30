/**
 * @file Mongoose schema for the audit message log. Model name "Message", so the collection is "messages".
 *
 * Keeps a copy of guild messages so that edits and deletions can be reported in the audit channel.
 * Fields (none are required):
 *   messageID    Discord message ID. Used as the lookup key.
 *   content      Message text as it was sent (updated when the message is edited).
 *   authorID     Author's user ID.
 *   authorTag    Author's tag at the time it was stored.
 *   channelID    Channel ID.
 *   channelName  Channel name at the time it was stored.
 *   guildID      Guild ID.
 *   createdAt    Date the copy was stored (default Date.now). The TTL index below uses it.
 *
 * Retention: a TTL index on createdAt deletes each document MESSAGE_RETENTION_SECONDS after it was
 * stored (14 days). MongoDB runs the TTL monitor about once a minute. Mongoose creates the index on
 * startup (autoIndex). MongoDB only applies a TTL index to documents whose indexed field holds a Date,
 * so documents stored before createdAt existed would never expire: index.js (backfillMessageCreatedAt) sets
 * their createdAt from the _id timestamp at startup. If that fails, remove them by hand with
 * db.messages.deleteMany({ createdAt: { $exists: false } }). Changing MESSAGE_RETENTION_SECONDS later
 * does not update the existing index: the old index must be dropped (db.messages.dropIndex("createdAt_1")) or
 * changed with collMod { index: { keyPattern: { createdAt: 1 }, expireAfterSeconds: <new value> } }.
 *
 * Used by files in events/auditored/:
 *   messageCreate.js       inserts a document for each non-bot message outside the audit channel.
 *   messageUpdate.js,
 *   messageDelete.js       read the stored original by messageID (also for partial messages).
 *   messageUpdate.js       updates content after an edit.
 *   messageBulkDelete.js   deletes documents by messageID.
 *
 * Note: messageID has a plain (non-unique) index so the per-event lookups do not scan the collection.
 * It is not unique, so duplicate documents are possible if an event repeats, and the duplicate-key codes
 * (11000/11001) handled in messageCreate.js are never raised. A unique index was not added because existing
 * duplicates would make its creation fail.
 */
const mongoose = require('mongoose');

/* Retention period for stored message copies: 14 days, in seconds (the unit expireAfterSeconds expects). */
const MESSAGE_RETENTION_SECONDS = 14 * 24 * 60 * 60;

/**
 * Mongoose schema for stored message copies.
 * @type {import('mongoose').Schema}
 */
const messageSchema = new mongoose.Schema({
    messageID: { type: String, index: true },
    content: String,
    authorID: String,
    authorTag: String,
    channelID: String,
    channelName: String,
    guildID: String,
    createdAt: { type: Date, default: Date.now }
});

/* TTL index: MongoDB removes documents once createdAt is older than MESSAGE_RETENTION_SECONDS. */
messageSchema.index({ createdAt: 1 }, { expireAfterSeconds: MESSAGE_RETENTION_SECONDS });

module.exports = mongoose.model('Message', messageSchema);
