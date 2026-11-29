/**
 * @file Mongoose model "Warns" (MongoDB collection, default pluralization: "warns").
 * One document per warning issued with /warn. Warnings are only removed by /removewarn.
 *
 * Fields:
 * | Field       | Type   | Required | Default      | Meaning                                              |
 * |-------------|--------|----------|--------------|------------------------------------------------------|
 * | userId      | String | yes      | -            | Discord user ID of the warned member.                |
 * | guildId     | String | yes      | -            | Discord guild ID where the warning was issued.       |
 * | reason      | String | yes      | -            | Reason text given with /warn.                        |
 * | moderatorId | String | yes      | -            | Discord user ID of the moderator who issued it.      |
 * | timestamp   | Date   | no       | Date.now     | When the warning was created.                        |
 *
 * No indexes are declared beyond _id; queries use userId + guildId, without sorting.
 */
const mongoose = require('mongoose');

/* Schema definition; fields are documented in the file header above. */
const warnSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    guildId: { type: String, required: true }, // Asegúrate de que esto esté aquí
    reason: { type: String, required: true },
    moderatorId: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
});


module.exports = mongoose.model('Warns', warnSchema);
