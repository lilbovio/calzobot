/**
 * @file Mongoose model for the economy ledger: an append-only audit log of every coin movement.
 *
 * Fields:
 * - guildId {String, required}: Discord server ID.
 * - userId {String, default null}: member whose balance changed. null for bet_fee rows, where
 *   the coins leave circulation and belong to no wallet.
 * - amount {Number, required}: signed coins. Negative means the wallet lost coins.
 * - type {String, required, enum LEDGER_TYPES}: see the LEDGER_TYPES list below.
 * - balanceAfter {Number, default null}: wallet balance right after this change. null for bet_fee.
 * - relatedUserId {String, default null}: the other member in a transfer or steal.
 * - marketId {String, default null}: market human ID for bet_* rows.
 * - reference {String, required}: idempotency key, unique across the whole collection. Built from
 *   the Discord interaction id plus a suffix (for example ":work", ":sent", ":stake"), or from
 *   refund:<marketId>:<userId>, settle:<marketId>:<userId>, fee:<marketId>.
 * - createdAt {Date}: set automatically. There is no updatedAt because rows are never edited.
 *
 * Indexes:
 * - unique (reference): a duplicate write fails and aborts the surrounding transaction.
 * - (guildId, userId, createdAt desc): member history, used by getHistory.
 * - (guildId, marketId): all rows of one market, for audits.
 */
const mongoose = require('mongoose');

/**
 * Allowed ledger types and what each one means:
 * - work_reward: /work payout, amount > 0.
 * - steal_gain: thief received stolen coins, amount > 0.
 * - steal_loss: target lost stolen coins (amount < 0), or the thief paid a failed-steal fine
 *   (amount < 0, relatedUserId = target). Fines reuse this type because no separate type exists.
 * - transfer_sent / transfer_received: sender (amount < 0) and receiver (amount > 0) of /transfer.
 * - bet_stake: coins debited when a wager is placed or topped up (amount < 0).
 * - bet_refund: wager returned in full on cancel, or on a refund-type resolve (amount > 0).
 * - bet_payout: winner's stake plus winnings on settlement (amount > 0).
 * - bet_fee: market fee removed from circulation (amount < 0, userId null, balanceAfter null).
 * @type {string[]}
 */
const LEDGER_TYPES = [
    'work_reward',
    'steal_gain',
    'steal_loss',
    'transfer_sent',
    'transfer_received',
    'bet_stake',
    'bet_refund',
    'bet_payout',
    'bet_fee'
];

const economyLedgerSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, default: null },
    amount: { type: Number, required: true },
    type: { type: String, required: true, enum: LEDGER_TYPES },
    balanceAfter: { type: Number, default: null },
    relatedUserId: { type: String, default: null },
    marketId: { type: String, default: null },
    reference: { type: String, required: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

/* Idempotency key. A second write with the same reference fails and rolls back the whole transaction. */
economyLedgerSchema.index({ reference: 1 }, { unique: true });
economyLedgerSchema.index({ guildId: 1, userId: 1, createdAt: -1 });
economyLedgerSchema.index({ guildId: 1, marketId: 1 });

module.exports = mongoose.model('EconomyLedger', economyLedgerSchema);
