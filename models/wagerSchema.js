/**
 * @file Mongoose model for a member's stake on one market.
 *
 * Fields:
 * - guildId {String, required}: Discord server ID.
 * - marketId {String, required}: market human ID (BetMarket.marketId), not the Mongo _id.
 * - userId {String, required}: Discord user ID.
 * - outcomeId {String, required}: outcome the member backed, for example "o1" to "o5".
 * - stake {Number, required, min 1}: total coins the member has on this market. It grows when the
 *   member tops up the same outcome. A member cannot switch outcomes.
 * - createdAt {Date, default Date.now}: time of the first wager.
 * - updatedAt {Date, default Date.now}: set manually on each top-up. The schema has no timestamps option.
 *
 * Indexes:
 * - unique (guildId, marketId, userId): one selection per member per market (PLAN rule).
 * - (guildId, marketId, outcomeId): pool totals per outcome, used by aggregations and settlement.
 */
const mongoose = require('mongoose');

const wagerSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    marketId: { type: String, required: true },
    userId: { type: String, required: true },
    outcomeId: { type: String, required: true },
    stake: { type: Number, required: true, min: 1 },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

/* Last line of defense for the one-outcome-per-member rule. placeWager also checks it before writing. */
wagerSchema.index({ guildId: 1, marketId: 1, userId: 1 }, { unique: true });
wagerSchema.index({ guildId: 1, marketId: 1, outcomeId: 1 });

module.exports = mongoose.model('Wager', wagerSchema);
