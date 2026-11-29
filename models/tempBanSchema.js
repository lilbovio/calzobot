/**
 * @file Mongoose model "TempBan" (MongoDB collection "tempbans"). One document per user that is banned
 * for a fixed period with /ban tiempo:<duration>. The document is DELETED when the ban is lifted, either
 * by services/moderationScheduler.js when expiresAt passes, or when the unban finds no active ban.
 * A permanent /ban removes any TempBan for that user, so the record never outlives the intended ban.
 *
 * Fields:
 * | Field       | Type   | Required | Default | Meaning                                                     |
 * |-------------|--------|----------|---------|-------------------------------------------------------------|
 * | guildId     | String | yes      | -       | Discord guild ID where the ban applies.                     |
 * | userId      | String | yes      | -       | Discord user ID of the banned member.                       |
 * | expiresAt   | Date   | yes      | -       | When the ban should be lifted (indexed for the scheduler).  |
 * | reason      | String | no       | -       | Reason given with /ban.                                     |
 * | moderatorId | String | no       | -       | Discord user ID of the moderator who issued the ban.        |
 *
 * Indexes: unique compound { guildId, userId } (one temporary ban per user per guild), and a plain
 * index on expiresAt for the scheduler's "due" query.
 */
const mongoose = require('mongoose');

/* Schema definition; fields are documented in the file header above. */
const tempBanSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: true },
    reason: { type: String },
    moderatorId: { type: String }
});

/* Upserts by guild + user, so a second temporary ban replaces the first one's expiry. */
tempBanSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('TempBan', tempBanSchema);
