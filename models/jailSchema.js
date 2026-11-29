/**
 * @file Mongoose model "Jail" (MongoDB collection, default pluralization: "jails").
 * One document represents an active jail sentence for one user in one guild. The document is
 * DELETED when the user is released (by /free or the release timer), so it is not a history log.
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
 *
 * No indexes are declared beyond the default _id; lookups are by userId + guildId.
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
    timesJailed: { type: Number, default: 1 } // Nuevo campo para contar los jail
});

module.exports = mongoose.model('Jail', jailSchema);