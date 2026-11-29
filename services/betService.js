/**
 * @file Betting service: prediction markets with pari-mutuel pools.
 *
 * Covers market creation and validation, wagers (placement and top-up), pool statistics, odds
 * estimates, early close, settlement (resolve), and cancellation with refunds. Every coin movement
 * goes through economyService.ledger inside a transaction. Staff permission is NOT checked here;
 * the command layer (commands/economy/bet.js) checks isStaff before calling the staff functions.
 *
 * Market lifecycle: open -> closed -> settled | cancelled (open may also go straight to settled or
 * cancelled). See docs/betting.md.
 */
const crypto = require('crypto');
const BetMarket = require('../models/betMarketSchema');
const Wager = require('../models/wagerSchema');
const economyService = require('./economyService');
const { EconomyError, ledger } = economyService;

/**
 * Betting constants.
 * - feeRate (0.05): share of the losing pool kept as a fee on settlement.
 * - minOutcomes / maxOutcomes (2 / 5): outcome count range.
 * - minStake (1): smallest wager, in whole coins.
 * - maxQuestionLength (200), maxDescriptionLength (1000), maxOutcomeLength (50), maxReasonLength (300):
 *   text limits. commands/economy/bet.js uses the same constants for Discord option limits, and
 *   utils/economyErrors.js repeats the numbers in its messages by hand.
 * @type {{feeRate: number, minOutcomes: number, maxOutcomes: number, minStake: number,
 *   maxQuestionLength: number, maxDescriptionLength: number, maxOutcomeLength: number,
 *   maxReasonLength: number}}
 */
const BET = {
    feeRate: 0.05,
    minOutcomes: 2,
    maxOutcomes: 5,
    minStake: 1,
    maxQuestionLength: 200,
    maxDescriptionLength: 1000,
    maxOutcomeLength: 50,
    maxReasonLength: 300
};

/* Statuses that still hold unsettled money. Resolve and cancel accept these; settled and cancelled are terminal. */
const OPEN_STATUSES = ['open', 'closed'];

/**
 * Random human-readable market ID: 3 random bytes as 6 uppercase hex characters. createMarket
 * retries on the unique index if one collides.
 * @returns {string} For example "A1B2C3".
 */
function generateMarketId() {
    return crypto.randomBytes(3).toString('hex').toUpperCase();
}

/**
 * Trims the label and collapses runs of whitespace into one space.
 * @param {*} label - Raw label.
 * @returns {string} Normalized label.
 */
function normalizeOutcomeLabel(label) {
    return String(label).trim().replace(/\s+/g, ' ');
}

/**
 * Normalizes outcome labels and checks count, length and uniqueness. Empty labels are dropped first.
 * Uniqueness is case-insensitive.
 * @param {Array<*>} labels - Raw labels from the command.
 * @returns {string[]} Cleaned labels, in input order.
 * @throws {EconomyError} min_outcomes, max_outcomes, outcome_too_long, duplicate_outcome.
 */
function validateOutcomes(labels) {
    const cleaned = labels
        .map(normalizeOutcomeLabel)
        .filter(label => label.length > 0);

    if (cleaned.length < BET.minOutcomes) throw new EconomyError('min_outcomes');
    if (cleaned.length > BET.maxOutcomes) throw new EconomyError('max_outcomes');

    for (const label of cleaned) {
        if (label.length > BET.maxOutcomeLength) throw new EconomyError('outcome_too_long');
    }

    /* Compared in lowercase, so "Tie" and "tie" count as duplicates. */
    const seen = new Set();
    for (const label of cleaned) {
        const key = label.toLowerCase();
        if (seen.has(key)) throw new EconomyError('duplicate_outcome');
        seen.add(key);
    }

    return cleaned;
}

/**
 * Neutralizes @mentions by inserting a zero-width space after every "@", so pings do not fire.
 * Applied to the question and description only. Outcome labels and cancellation reasons are not sanitized.
 * @param {*} text - Raw text.
 * @returns {string} Text safe to store and display.
 */
function sanitizeText(text) {
    return String(text).replace(/@/g, '@\u200b');
}

/**
 * Creates an open market. Validates question, description, outcomes and close time, then stores
 * the document under a fresh random market ID (up to 5 attempts on collision).
 * @param {Object} params - Market options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.creatorId - Discord ID of the creating staff member.
 * @param {string} params.question - Title, 2 to 200 characters.
 * @param {string} [params.description] - Rules, up to 1000 characters.
 * @param {Array<string>} params.outcomeLabels - 2 to 5 distinct labels, up to 50 characters each.
 * @param {Date} params.closesAt - Close time. Must be in the future.
 * @returns {Promise<Object>} The created BetMarket document.
 * @throws {EconomyError} invalid_question, question_too_long, description_too_long, min_outcomes,
 *   max_outcomes, outcome_too_long, duplicate_outcome, invalid_close_time, close_time_past,
 *   market_id_generation_failed.
 */
async function createMarket({ guildId, creatorId, question, description, outcomeLabels, closesAt }) {
    const cleanQuestion = sanitizeText(String(question).trim());
    if (cleanQuestion.length < 2) throw new EconomyError('invalid_question');
    if (cleanQuestion.length > BET.maxQuestionLength) throw new EconomyError('question_too_long');

    const cleanDescription = sanitizeText(String(description || '').trim());
    if (cleanDescription.length > BET.maxDescriptionLength) throw new EconomyError('description_too_long');

    const labels = validateOutcomes(outcomeLabels);
    if (!(closesAt instanceof Date) || Number.isNaN(closesAt.getTime())) throw new EconomyError('invalid_close_time');
    if (closesAt.getTime() <= Date.now()) throw new EconomyError('close_time_past');

    /* Outcome ids are positional ("o1".."o5"). Wagers and settlement refer to outcomes by these ids. */
    const outcomes = labels.map((label, index) => ({ id: `o${index + 1}`, label }));

    /* Random IDs can collide. The unique index catches it, and we try again. */
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const marketId = generateMarketId();
        try {
            return await BetMarket.create({ guildId, marketId, creatorId, question: cleanQuestion, description: cleanDescription, outcomes, closesAt });
        } catch (err) {
            if (err && (err.code === 11000 || err.code === 11001)) continue;
            throw err;
        }
    }

    throw new EconomyError('market_id_generation_failed');
}

/**
 * Loads a market by guild and human ID. The input is trimmed and uppercased first.
 * @param {string} guildId - Discord server ID.
 * @param {string} marketId - Human market ID typed by the user.
 * @param {import('mongoose').ClientSession} [session] - Transaction session, when read inside one.
 * @returns {Promise<Object|null>} The BetMarket document, or null.
 */
async function getMarket(guildId, marketId, session) {
    return BetMarket.findOne(
        { guildId, marketId: String(marketId).trim().toUpperCase() },
        null,
        { session }
    );
}

/**
 * Lists the newest markets of a guild.
 * @param {string} guildId - Discord server ID.
 * @param {Object} [opts] - Filters.
 * @param {string[]} [opts.statuses] - Only these statuses. Omitted or empty means all statuses.
 * @param {number} [opts.limit=10] - Maximum documents.
 * @returns {Promise<Object[]>} BetMarket documents, newest first.
 */
async function listMarkets(guildId, { statuses, limit = 10 } = {}) {
    const query = { guildId };
    if (statuses && statuses.length) query.status = { $in: statuses };
    return BetMarket.find(query).sort({ createdAt: -1 }).limit(limit);
}

/**
 * Prefix search on the market ID, used by autocomplete. The query is uppercased and regex-escaped.
 * The default limit of 25 matches Discord's autocomplete maximum.
 * @param {string} guildId - Discord server ID.
 * @param {string} query - Typed text. Empty matches every market.
 * @param {Object} [opts] - Filters, as in listMarkets.
 * @returns {Promise<Object[]>} BetMarket documents, newest first.
 */
async function searchMarkets(guildId, query, { statuses, limit = 25 } = {}) {
    const filter = { guildId };
    if (statuses && statuses.length) filter.status = { $in: statuses };
    const value = String(query || '').trim().toUpperCase();
    if (value) filter.marketId = { $regex: `^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` };
    return BetMarket.find(filter).sort({ createdAt: -1 }).limit(limit);
}

/**
 * Totals the wagers of one market per outcome.
 *
 * Not transactional, so a read can lag a concurrent wager by one request. Use it for display only.
 * Settlement reads wagers inside its own transaction.
 *
 * @param {string} guildId - Discord server ID.
 * @param {string} marketId - Human market ID.
 * @returns {Promise<{pools: Map<string, {total: number, bettors: number}>, totalPool: number}>}
 *   pools is keyed by outcome id. Outcomes with no wagers are absent.
 */
async function getPools(guildId, marketId) {
    const rows = await Wager.aggregate([
        { $match: { guildId, marketId } },
        { $group: { _id: '$outcomeId', total: { $sum: '$stake' }, bettors: { $sum: 1 } } }
    ]);

    const pools = new Map();
    let totalPool = 0;
    for (const row of rows) {
        pools.set(row._id, { total: row.total, bettors: row.bettors });
        totalPool += row.total;
    }
    return { pools, totalPool };
}

/**
 * Batch version of getPools: one aggregation for several markets. Every requested market gets an
 * entry, even one with no wagers.
 * @param {string} guildId - Discord server ID.
 * @param {string[]} marketIds - Human market IDs.
 * @returns {Promise<Map<string, {pools: Map<string, {total: number, bettors: number}>, totalPool: number}>>}
 */
async function getPoolsForMarkets(guildId, marketIds) {
    if (!marketIds.length) return new Map();

    const rows = await Wager.aggregate([
        { $match: { guildId, marketId: { $in: marketIds } } },
        { $group: { _id: { marketId: '$marketId', outcomeId: '$outcomeId' }, total: { $sum: '$stake' }, bettors: { $sum: 1 } } }
    ]);

    const result = new Map();
    for (const marketId of marketIds) result.set(marketId, { pools: new Map(), totalPool: 0 });

    for (const row of rows) {
        const entry = result.get(row._id.marketId);
        entry.pools.set(row._id.outcomeId, { total: row.total, bettors: row.bettors });
        entry.totalPool += row.total;
    }
    return result;
}

/**
 * Estimated gross payout for a stake under pari-mutuel rules, from the current pools.
 *
 *   fee          = floor(losingPool * feeRate)
 *   distributable = losingPool - fee
 *   payout       = stake + floor(stake / winningPool * distributable)
 *
 * This is the same formula settlement uses, so the estimate equals the real payout if the pools
 * do not change. Pure function: no database access.
 *
 * @param {number} stake - The member's stake on the winning outcome.
 * @param {number} winningPool - Total on the outcome. Include this stake.
 * @param {number} losingPool - Total on all other outcomes.
 * @param {number} [feeRate=BET.feeRate] - Fee rate.
 * @returns {number|null} Estimated payout in whole coins, or null when winningPool is 0 (no odds yet).
 */
function estimatePayout(stake, winningPool, losingPool, feeRate = BET.feeRate) {
    if (winningPool <= 0) return null;
    /* Fee is rounded down, so the rounding difference goes to the winners. Same rule as settlement. */
    const fee = Math.floor(losingPool * feeRate);
    const distributable = losingPool - fee;
    return stake + Math.floor((stake / winningPool) * distributable);
}

/**
 * Places a wager, or tops one up, in one transaction.
 *
 * Steps: validate amount, load the market (must be open and before closesAt), validate outcome,
 * claim the market row (conditional update, also increments wagerCount), reject a different outcome
 * than an existing wager, debit the wallet, insert or increment the wager, write a bet_stake row.
 *
 * @param {Object} params - Wager options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.marketId - Human market ID.
 * @param {string} params.userId - Bettor's Discord user ID.
 * @param {string} params.outcomeId - Outcome id, for example "o2".
 * @param {number} params.amount - Positive whole coins, at least BET.minStake.
 * @param {string} params.reference - Idempotency key base (the interaction id).
 * @returns {Promise<{market: Object, outcome: Object, wager: Object, totalStake: number, balance: number}>}
 *   totalStake is the member's total on this market, not the pool. balance is the new wallet balance.
 * @throws {EconomyError} invalid_amount, market_not_found, market_not_open, market_closed,
 *   invalid_outcome, outcome_locked, insufficient_funds.
 */
async function placeWager({ guildId, marketId, userId, outcomeId, amount, reference }) {
    if (!Number.isInteger(amount) || amount < BET.minStake) throw new EconomyError('invalid_amount');

    return ledger.runTransaction(async (session) => {
        const market = await getMarket(guildId, marketId, session);
        if (!market) throw new EconomyError('market_not_found');
        if (market.status !== 'open') throw new EconomyError('market_not_open');
        if (market.closesAt.getTime() <= Date.now()) throw new EconomyError('market_closed');

        const outcome = market.outcomes.find(item => item.id === outcomeId);
        if (!outcome) throw new EconomyError('invalid_outcome');

        /* Conditional update that doubles as a lock. Concurrent wagers and settlement on this market conflict here, so the market cannot change status under an accepted wager. wagerCount counts placements, top-ups included. */
        const claim = await BetMarket.updateOne(
            { _id: market._id, status: 'open', closesAt: { $gt: new Date() } },
            { $inc: { wagerCount: 1 } },
            { session }
        );
        if (claim.matchedCount !== 1) throw new EconomyError('market_not_open');

        /* One selection per member per market. A different outcome is refused. A same-outcome wager is a top-up. */
        const existing = await Wager.findOne({ guildId, marketId: market.marketId, userId }, null, { session });
        if (existing && existing.outcomeId !== outcome.id) throw new EconomyError('outcome_locked');

        const wallet = await ledger.debitWallet(guildId, userId, amount, session);
        if (!wallet) throw new EconomyError('insufficient_funds');

        /* A top-up increments the existing row. A first bet inserts one. The unique index is the final guard against duplicates. */
        let wager;
        if (existing) {
            wager = await Wager.findOneAndUpdate(
                { _id: existing._id },
                { $inc: { stake: amount }, $set: { updatedAt: new Date() } },
                { new: true, session }
            );
        } else {
            const created = await Wager.create([{
                guildId,
                marketId: market.marketId,
                userId,
                outcomeId: outcome.id,
                stake: amount
            }], { session });
            wager = created[0];
        }

        await ledger.writeLedger(session, {
            guildId,
            userId,
            amount: -amount,
            type: 'bet_stake',
            balanceAfter: wallet.balance,
            marketId: market.marketId,
            reference: `${reference}:stake`
        });

        return { market, outcome, wager, totalStake: wager.stake, balance: wallet.balance };
    });
}

/**
 * Closes an open market early. A single conditional update flips open to closed, so only one
 * caller can win. Once closed, placeWager refuses wagers, and closesAt also stops them if this is never run.
 *
 * Staff permission is NOT checked here. The command must check isStaff first.
 *
 * @param {Object} params - Close options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.marketId - Human market ID.
 * @param {string} params.staffId - Staff member's Discord ID, recorded in the result only.
 * @returns {Promise<{market: Object, totalPool: number, by: string}>}
 * @throws {EconomyError} market_not_found, market_not_open (status is not open).
 */
async function closeMarket({ guildId, marketId, staffId }) {
    const market = await getMarket(guildId, marketId);
    if (!market) throw new EconomyError('market_not_found');
    if (market.status !== 'open') throw new EconomyError('market_not_open');

    const updated = await BetMarket.findOneAndUpdate(
        { _id: market._id, status: 'open' },
        { $set: { status: 'closed', closedAt: new Date() } },
        { new: true }
    );
    if (!updated) throw new EconomyError('market_not_open');

    const { totalPool } = await getPools(guildId, updated.marketId);
    return { market: updated, totalPool, by: staffId };
}

/**
 * Refunds every wager in full. Stakes are summed per member (normally one wager each), each wallet is
 * credited, and one bet_refund row is written with reference refund:<marketId>:<userId>.
 * Must run inside the caller's transaction.
 * @param {import('mongoose').ClientSession} session - Transaction session.
 * @param {Object} market - BetMarket document (guildId, marketId are used).
 * @param {Array<{userId: string, stake: number}>} wagers - Wager rows of the market.
 * @returns {Promise<{refundedTotal: number, refundsCount: number}>} Coins returned and members refunded.
 */
async function refundAll(session, market, wagers) {
    const totals = new Map();
    for (const wager of wagers) {
        totals.set(wager.userId, (totals.get(wager.userId) || 0) + wager.stake);
    }

    let refundedTotal = 0;
    let refundsCount = 0;
    for (const [userId, amount] of totals) {
        const wallet = await ledger.creditWallet(market.guildId, userId, amount, session);
        await ledger.writeLedger(session, {
            guildId: market.guildId,
            userId,
            amount,
            type: 'bet_refund',
            balanceAfter: wallet.balance,
            marketId: market.marketId,
            reference: `refund:${market.marketId}:${userId}`
        });
        refundedTotal += amount;
        refundsCount += 1;
    }

    return { refundedTotal, refundsCount };
}

/**
 * Settles a market for the winning outcome, in one transaction. Three possible results:
 *
 * 1. No wagers on the winning outcome: every wager is refunded and the market becomes "cancelled"
 *    (winningOutcomeId is still recorded). Result refunded: true, reason "no_winning_wagers".
 * 2. Wagers exist on only one outcome: no opposing side, so everything is refunded with no fee
 *    and the market becomes "cancelled". Result refunded: true, reason "single_outcome".
 * 3. Otherwise the market becomes "settled". Fee is floor(losingPool * feeRate), and each winner
 *    receives stake + floor(stake / winningPool * distributable). Each winner gets a bet_payout row,
 *    and the fee gets a bet_fee row.
 *
 * The status claim is last. Any earlier write is rolled back if the claim misses, so a market is
 * finished exactly once. The creator of a market cannot resolve it. Staff permission is NOT checked here.
 *
 * @param {Object} params - Resolve options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.marketId - Human market ID.
 * @param {string} params.outcomeId - Winning outcome id.
 * @param {string} params.staffId - Resolving staff member's Discord ID.
 * @returns {Promise<Object>} For a refund: {refunded: true, reason, market, totalPool, refundedTotal, refundsCount}.
 *   For a payout: {refunded: false, market, settlement, outcome}.
 * @throws {EconomyError} market_not_found, already_settled, creator_cannot_resolve, invalid_outcome.
 */
async function resolveMarket({ guildId, marketId, outcomeId, staffId }) {
    return ledger.runTransaction(async (session) => {
        const market = await getMarket(guildId, marketId, session);
        if (!market) throw new EconomyError('market_not_found');
        if (!OPEN_STATUSES.includes(market.status)) throw new EconomyError('already_settled');
        /* Creator rule from PLAN.md, enforced in the service so every caller gets it. */
        if (market.creatorId === staffId) throw new EconomyError('creator_cannot_resolve');

        const outcome = market.outcomes.find(item => item.id === outcomeId);
        if (!outcome) throw new EconomyError('invalid_outcome');

        /* Read inside the transaction, so the math uses the wagers that actually commit. Concurrent wagers either conflict with the market row or are refused for status. */
        const wagers = await Wager.find({ guildId, marketId: market.marketId }, null, { session }).lean();
        const totalPool = wagers.reduce((sum, wager) => sum + wager.stake, 0);
        const winningPool = wagers
            .filter(wager => wager.outcomeId === outcome.id)
            .reduce((sum, wager) => sum + wager.stake, 0);
        const losingPool = totalPool - winningPool;

        /* Nobody backed the winning outcome. Refund everyone instead of paying a pool to nobody. The market ends "cancelled", with winningOutcomeId recorded. */
        if (winningPool <= 0) {
            const refunds = await refundAll(session, market, wagers);
            const claimed = await BetMarket.findOneAndUpdate(
                { _id: market._id, status: { $in: OPEN_STATUSES } },
                {
                    $set: {
                        status: 'cancelled',
                        resolvedAt: new Date(),
                        resolvedBy: staffId,
                        winningOutcomeId: outcome.id,
                        cancelledAt: new Date(),
                        cancelledBy: staffId,
                        cancellationReason: 'Sin apuestas en la opcion ganadora, se devolvieron todas las apuestas.',
                        settlement: { totalPool, winningPool, losingPool, ...refunds }
                    }
                },
                { new: true, session }
            );
            if (!claimed) throw new EconomyError('already_settled');
            return { refunded: true, reason: 'no_winning_wagers', market: claimed, totalPool, ...refunds };
        }

        /* Only one outcome was ever funded. There is no opposing side to win from, so no fee is charged and everything is refunded. */
        const fundedOutcomes = new Set(wagers.map(wager => wager.outcomeId));
        if (fundedOutcomes.size <= 1) {
            const refunds = await refundAll(session, market, wagers);
            const claimed = await BetMarket.findOneAndUpdate(
                { _id: market._id, status: { $in: OPEN_STATUSES } },
                {
                    $set: {
                        status: 'cancelled',
                        resolvedAt: new Date(),
                        resolvedBy: staffId,
                        winningOutcomeId: outcome.id,
                        cancelledAt: new Date(),
                        cancelledBy: staffId,
                        cancellationReason: 'Todas las apuestas cayeron en una sola opcion, se devolvieron sin cobrar comision.',
                        settlement: { totalPool, winningPool, losingPool, ...refunds }
                    }
                },
                { new: true, session }
            );
            if (!claimed) throw new EconomyError('already_settled');
            return { refunded: true, reason: 'single_outcome', market: claimed, totalPool, ...refunds };
        }

        /*
         * Pari-mutuel payout math:
         *   fee           = floor(losingPool * feeRate)
         *   distributable = losingPool - fee
         *   payout(user)  = stake + floor(stake / winningPool * distributable)
         * Winners get their stake back plus a share of the losing side, less the fee. Floors leave a few
         * coins unpaid (roundingRemainder). Those are not in any ledger row, so they leave circulation.
         */
        const feeAmount = Math.floor(losingPool * BET.feeRate);
        const distributable = losingPool - feeAmount;

        const winnerTotals = new Map();
        for (const wager of wagers) {
            if (wager.outcomeId !== outcome.id) continue;
            winnerTotals.set(wager.userId, (winnerTotals.get(wager.userId) || 0) + wager.stake);
        }

        let payoutTotal = 0;
        for (const [userId, stake] of winnerTotals) {
            const payout = stake + Math.floor((stake / winningPool) * distributable);
            const wallet = await ledger.creditWallet(guildId, userId, payout, session);
            payoutTotal += payout;
            await ledger.writeLedger(session, {
                guildId,
                userId,
                amount: payout,
                type: 'bet_payout',
                balanceAfter: wallet.balance,
                marketId: market.marketId,
                reference: `settle:${market.marketId}:${userId}`
            });
        }

        /*
         * The fee gets a bet_fee row with userId null. Stakes were already debited in full, so this row is
         * an extra negative entry. Summing all ledger amounts of a market does not match the wallet changes.
         * See docs/betting.md, "known issues".
         */
        if (feeAmount > 0) {
            await ledger.writeLedger(session, {
                guildId,
                userId: null,
                amount: -feeAmount,
                type: 'bet_fee',
                balanceAfter: null,
                marketId: market.marketId,
                reference: `fee:${market.marketId}`
            });
        }

        /* Stored on the market, so the embed and audits can show the exact math later. */
        const settlement = {
            totalPool,
            winningPool,
            losingPool,
            feeRate: BET.feeRate,
            feeAmount,
            distributable,
            payoutTotal,
            roundingRemainder: distributable - (payoutTotal - winningPool),
            winnersCount: winnerTotals.size,
            refundedTotal: 0,
            refundsCount: 0,
            note: null
        };

        const claimed = await BetMarket.findOneAndUpdate(
            { _id: market._id, status: { $in: OPEN_STATUSES } },
            {
                $set: {
                    status: 'settled',
                    resolvedAt: new Date(),
                    resolvedBy: staffId,
                    winningOutcomeId: outcome.id,
                    closedAt: market.closedAt || new Date(),
                    settlement
                }
            },
            { new: true, session }
        );
        if (!claimed) throw new EconomyError('already_settled');

        return { refunded: false, market: claimed, settlement, outcome };
    });
}

/**
 * Cancels a market and refunds every wager in full, with no fee, in one transaction. Allowed on
 * open and closed markets. Staff permission is NOT checked here.
 * @param {Object} params - Cancel options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.marketId - Human market ID.
 * @param {string} params.staffId - Cancelling staff member's Discord ID.
 * @param {string} params.reason - Required reason, 3 to 300 characters after trimming.
 * @returns {Promise<{market: Object, totalPool: number, refundedTotal: number, refundsCount: number}>}
 * @throws {EconomyError} reason_required, reason_too_long, market_not_found, already_settled.
 */
async function cancelMarket({ guildId, marketId, staffId, reason }) {
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3) throw new EconomyError('reason_required');
    if (cleanReason.length > BET.maxReasonLength) throw new EconomyError('reason_too_long');

    return ledger.runTransaction(async (session) => {
        const market = await getMarket(guildId, marketId, session);
        if (!market) throw new EconomyError('market_not_found');
        if (!OPEN_STATUSES.includes(market.status)) throw new EconomyError('already_settled');

        const wagers = await Wager.find({ guildId, marketId: market.marketId }, null, { session }).lean();
        const totalPool = wagers.reduce((sum, wager) => sum + wager.stake, 0);
        const refunds = await refundAll(session, market, wagers);

        const claimed = await BetMarket.findOneAndUpdate(
            { _id: market._id, status: { $in: OPEN_STATUSES } },
            {
                $set: {
                    status: 'cancelled',
                    cancelledAt: new Date(),
                    cancelledBy: staffId,
                    cancellationReason: cleanReason,
                    closedAt: market.closedAt || new Date(),
                    settlement: { totalPool, refundedTotal: refunds.refundedTotal, refundsCount: refunds.refundsCount, note: cleanReason }
                }
            },
            { new: true, session }
        );
        if (!claimed) throw new EconomyError('already_settled');

        return { market: claimed, totalPool, ...refunds };
    });
}

/*
 * Public API. estimatePayout is pure and touches no database. EconomyError is re-exported
 * from economyService so both commands and services use the same class.
 */
module.exports = {
    BET,
    EconomyError,
    estimatePayout,
    createMarket,
    getMarket,
    listMarkets,
    searchMarkets,
    getPools,
    getPoolsForMarkets,
    placeWager,
    closeMarket,
    resolveMarket,
    cancelMarket
};
