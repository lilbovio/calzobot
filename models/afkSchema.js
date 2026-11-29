/**
 * @file Mongoose schema for AFK state. Model name "AFK", so the collection is "afks" (Mongoose default).
 *
 * Fields:
 *   userId    {String}  required, unique. Discord user ID of the AFK member. The unique index allows one document per user.
 *   reason    {String}  default "Sin razón", maxlength 300. Reason given with /afk.
 *   timestamp {Date}    default Date.now. When the AFK state was last set.
 *
 * Used only by services/afkService.js.
 */
const mongoose = require('mongoose');

const afkSchema = new mongoose.Schema({
    userId: { type: String, required: true, unique: true },
    reason: { type: String, default: "Sin razón", maxlength: 300 },
    timestamp: { type: Date, default: Date.now }
});

module.exports = mongoose.model("AFK", afkSchema);
