/**
 * @file Mongoose model "Jail" (MongoDB collection, default pluralization: "jails").
 * One document represents an active jail sentence for one user in one guild. The document is
 * DELETED when the user is released (by /free or services/moderationScheduler.js once liberacion has passed),
 * so it is not a history log.
 *
 * Fields:
 * | Field          | Type     | Required | Default               | Meaning                                                    |
 * |----------------|----------|----------|-----------------------|------------------------------------------------------------|
 * | userId         | String   | yes      | -                     | Discord user ID of the jailed member.                      |
 * | guildId        | String   | yes      | -                     | Discord guild ID where the jail applies.                   |
 * | rolesPrevios   | [String] | yes      | -                     | Role IDs saved before jailing, restored on release.        |
 * | razon          | String   | no       | 'No especificada'     | Reason given with /jail.                                   |
 * | liberacion     | Date     | yes      | -                     | Scheduled release time (Date.now() + duration).            |
 * | activo         | Boolean  | no       | true                  | Declared but NEVER read or written anywhere (unused).      |
 * | timesJailed    | Number   | no       | 1                     | Incremented on every re-jail while a record exists.        |
 * | releaseAttempts| Number   | no       | 0                     | Consecutive failed automatic release attempts.             |
 * | releaseFailed  | Boolean  | no       | false                 | True once automatic release stops retrying after max tries.|
 *
 * Indexes: the default _id, plus an index on liberacion for the scheduler's "due" query. Lookups by
 * userId + guildId are not indexed (the collection is small).
 */
const mongoose = require('mongoose');

/* Schema definition; fields are documented in the file header above. */
const jailSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    guildId: { type: String, required: true },
    rolesPrevios: { type: [String], required: true },
    razon: { type: String, default: 'No especificada' },
    liberacion: { type: Date, required: true },
    activo: { type: Boolean, default: true },
    timesJailed: { type: Number, default: 1 },
    releaseAttempts: { type: Number, default: 0 },
    releaseFailed: { type: Boolean, default: false }
});

/* Queried every minute by services/moderationScheduler.js (liberacion <= now). */
jailSchema.index({ liberacion: 1 });

module.exports = mongoose.model('Jail', jailSchema);