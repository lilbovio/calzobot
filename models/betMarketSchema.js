/**
 * @file Mongoose model for a staff-created prediction market.
 *
 * Fields:
 * - guildId {String, required}: Discord server ID.
 * - marketId {String, required}: short human ID, 6 uppercase hex characters, for example "A1B2C3".
 *   Unique per guild, not globally.
 * - creatorId {String, required}: Discord ID of the staff member who created it. This member cannot resolve it.
 * - question {String, required}: title, sanitized of @mentions by the service.
 * - description {String, default ''}: rules and clarifications, sanitized of @mentions.
 * - outcomes {[{id, label}], required, 2 to 5 items}: id is "o1".."o5" (positional and stable),
 *   label is the display text. Validated again here, not only in the service.
 * - status {String, enum, default "open"}: see MARKET_STATUSES.
 * - wagerCount {Number, default 0}: number of wager placements, top-ups included. Not shown anywhere.
 * - createdAt {Date}: creation time.
 * - closesAt {Date, required}: wagers are refused at or after this instant, even if status is still "open".
 * - closedAt {Date, default null}: set when staff close the market, or when it is resolved or cancelled while open.
 * - resolvedAt / resolvedBy {Date, String, default null}: set on settlement or on a refund-type resolve.
 * - winningOutcomeId {String, default null}: set on settlement and on refund-type resolves.
 * - cancelledAt / cancelledBy / cancellationReason {default null}: set on cancel, and on refund-type resolves.
 * - settlement {embedded, default all zeros}: pool and payout figures. See settlementSchema.
 *
 * Indexes:
 * - unique (guildId, marketId): lookup by human ID.
 * - (guildId, status, closesAt): listing and filtering active markets.
 */
const mongoose = require('mongoose');

/**
 * Market lifecycle states:
 * - open: accepts wagers until closesAt.
 * - closed: staff closed it early. Still resolvable or cancellable, but takes no wagers.
 * - settled: terminal. Winners were paid.
 * - cancelled: terminal. Every wager was refunded. Also used when a resolve refunds instead of paying.
 * @type {string[]}
 */
const MARKET_STATUSES = ['open', 'closed', 'settled', 'cancelled'];

/* Embedded outcome. No _id: outcomes are addressed by their "o1".."o5" id. */
const outcomeSchema = new mongoose.Schema({
    id: { type: String, required: true },
    label: { type: String, required: true }
}, { _id: false });

/**
 * Settlement and cancellation figures, stored on the market for display and audits. All coin
 * fields are whole numbers.
 * - totalPool: sum of all wagers on the market.
 * - winningPool / losingPool: stakes on the winning outcome / on all other outcomes.
 * - feeRate / feeAmount: fee rate (0.05) and the fee taken as floor(losingPool * feeRate).
 * - distributable: losingPool minus feeAmount, the amount shared out pro rata among winners.
 * - payoutTotal: total paid to winners, stakes included.
 * - roundingRemainder: distributable minus the sum of the floored winner shares. These coins are
 *   not paid and are not recorded in the ledger.
 * - winnersCount: number of distinct winning members.
 * - refundedTotal / refundsCount: coins and members refunded (cancel, or refund-type resolve).
 * - note: free text, the cancellation reason when cancelled.
 */
const settlementSchema = new mongoose.Schema({
    totalPool: { type: Number, default: 0 },
    winningPool: { type: Number, default: 0 },
    losingPool: { type: Number, default: 0 },
    feeRate: { type: Number, default: 0 },
    feeAmount: { type: Number, default: 0 },
    distributable: { type: Number, default: 0 },
    payoutTotal: { type: Number, default: 0 },
    roundingRemainder: { type: Number, default: 0 },
    winnersCount: { type: Number, default: 0 },
    refundedTotal: { type: Number, default: 0 },
    refundsCount: { type: Number, default: 0 },
    note: { type: String, default: null }
}, { _id: false });

/* Market document. See the file header for the meaning of each field. */
const betMarketSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    marketId: { type: String, required: true },
    creatorId: { type: String, required: true },
    question: { type: String, required: true },
    description: { type: String, default: '' },
    outcomes: {
        type: [outcomeSchema],
        required: true,
        validate: {
            validator: list => Array.isArray(list) && list.length >= 2 && list.length <= 5,
            message: props => `Un mercado necesita entre 2 y 5 opciones (recibidas: ${props.value.length}).`
        }
    },
    status: { type: String, required: true, enum: MARKET_STATUSES, default: 'open' },
    wagerCount: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now },
    closesAt: { type: Date, required: true },
    closedAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: String, default: null },
    winningOutcomeId: { type: String, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: String, default: null },
    cancellationReason: { type: String, default: null },
    settlement: { type: settlementSchema, default: () => ({}) }
});

/* Unique per guild. Lookups are by human ID after trimming and uppercasing it. */
betMarketSchema.index({ guildId: 1, marketId: 1 }, { unique: true });
betMarketSchema.index({ guildId: 1, status: 1, closesAt: 1 });

module.exports = mongoose.model('BetMarket', betMarketSchema);
