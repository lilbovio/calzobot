/**
 * @file Mongoose model for a member's coin wallet, one document per (guild, user).
 *
 * Fields:
 * - guildId {String, required}: Discord server ID. Every query is scoped by it.
 * - userId {String, required}: Discord user ID.
 * - balance {Number, required, default 0, min 0}: whole coins. The min validator only runs on
 *   save or validated updates, not on $inc updates. The non-negative guarantee comes from the
 *   conditional filter { balance: { $gte: amount } } in services/economyService.js debitWallet.
 * - workAvailableAt {Date, default null}: end of the /work cooldown. null means never claimed.
 * - stealAvailableAt {Date, default null}: end of the /steal cooldown. Set on every attempt.
 * - createdAt / updatedAt: added automatically (timestamps: true).
 *
 * Indexes:
 * - unique (guildId, userId): one wallet per member per server.
 *
 * A wallet is created lazily on first use (see ensureWallet / getWallet), not when a member joins.
 */
const mongoose = require('mongoose');

const walletSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    balance: { type: Number, required: true, default: 0, min: 0 },
    workAvailableAt: { type: Date, default: null },
    stealAvailableAt: { type: Date, default: null }
}, { timestamps: true });

walletSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('Wallet', walletSchema);
