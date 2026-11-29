/**
 * @file Core economy service: wallets, cooldowns, /work, /steal, /transfer and ledger writes.
 *
 * Money rules:
 * - Every coin movement runs inside a MongoDB transaction (runTransaction). Multi-document changes
 *   either all commit or none do.
 * - Balances change only through conditional atomic updates: debitWallet refuses to go below zero,
 *   claimCooldown succeeds only if the cooldown has expired.
 * - Every movement writes an EconomyLedger row. Its unique reference makes a duplicate write fail,
 *   which aborts the transaction.
 * - Expected failures throw EconomyError with a code that utils/economyErrors.js turns into text.
 *
 * Requires a MongoDB replica set or sharded cluster (transactions). A standalone mongod fails.
 * Betting (services/betService.js) reuses the exported "ledger" helpers.
 */
const mongoose = require('mongoose');
const Wallet = require('../models/walletSchema');
const EconomyLedger = require('../models/economyLedgerSchema');

/**
 * Tunable constants. Editing them changes live behavior after a restart.
 * - work.minReward / maxReward: inclusive reward range, whole coins (100 to 250).
 * - work.cooldownMs: time between two successful /work claims (1 hour).
 * - steal.successRate: chance a steal attempt succeeds (0.4).
 * - steal.minRate / maxRate: share of the target's balance to steal (0.10 to 0.20). The rate is drawn
 *   in whole-percent steps.
 * - steal.minAmount / maxAmount: clamp for the stolen amount (25 to 500). The target's balance also caps it.
 * - steal.cooldownMs: time between two steal attempts, successful or not (2 hours).
 * - steal.fineRate / maxFine: a failed attempt fines the thief fineRate of the attempted amount,
 *   capped at maxFine (10 percent, max 100).
 * @type {{work: {minReward: number, maxReward: number, cooldownMs: number},
 *   steal: {successRate: number, minRate: number, maxRate: number, minAmount: number,
 *   maxAmount: number, cooldownMs: number, fineRate: number, maxFine: number}}}
 */
const ECONOMY = {
    work: {
        minReward: 100,
        maxReward: 250,
        cooldownMs: 60 * 60 * 1000
    },
    steal: {
        successRate: 0.4,
        minRate: 0.1,
        maxRate: 0.2,
        minAmount: 25,
        maxAmount: 500,
        cooldownMs: 2 * 60 * 60 * 1000,
        fineRate: 0.1,
        maxFine: 100
    }
};

/**
 * Expected, user-facing failure. The code is a key of MESSAGES in utils/economyErrors.js. Extra
 * details (availableAt, balance) are copied onto the instance so the message can show them.
 * @extends Error
 */
class EconomyError extends Error {
    constructor(code, details = {}) {
        super(code);
        this.name = 'EconomyError';
        this.code = code;
        Object.assign(this, details);
    }
}

/**
 * Random integer in the inclusive range [min, max]. Uses Math.random, which is fine for game
 * rewards but is not cryptographically secure.
 * @param {number} min - Lower bound, inclusive.
 * @param {number} max - Upper bound, inclusive.
 * @returns {number} Integer in [min, max].
 */
function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Detects MongoDB duplicate-key errors (codes 11000 and 11001). Used to recover from two requests
 * creating the same wallet at once.
 * @param {*} err - Caught error.
 * @returns {boolean} True for a duplicate-key error.
 */
function isDuplicateKeyError(err) {
    return !!err && (err.code === 11000 || err.code === 11001);
}

/**
 * True when MongoDB refused a transaction because the server is not a replica set or sharded cluster.
 * Matched on the message text because the driver gives no stable code for this case.
 * @param {*} err - Caught error.
 * @returns {boolean} True if the error means transactions are unsupported.
 */
function isTransactionsUnsupported(err) {
    const message = String(err && err.message);
    return /transaction numbers are only allowed|replica set|mongos/i.test(message);
}

/**
 * Validates a coin amount.
 * @param {*} value - Amount to check.
 * @throws {EconomyError} invalid_amount when value is not a positive integer.
 * Note: Number.isInteger also accepts values above Number.MAX_SAFE_INTEGER.
 */
function assertPositiveInteger(value) {
    if (!Number.isInteger(value) || value <= 0) {
        throw new EconomyError('invalid_amount');
    }
}

/**
 * Runs fn inside a MongoDB transaction and returns its result.
 *
 * withTransaction re-runs the callback on transient errors such as write conflicts, so fn must be
 * safe to repeat. It must not change anything outside the database. Random values that must stay
 * stable should be drawn before calling runTransaction.
 *
 * @param {function(import('mongoose').ClientSession): Promise<*>} fn - Work done inside the transaction.
 * @returns {Promise<*>} The value returned by the last successful attempt of fn.
 * @throws Rethrows any error from fn after the transaction is aborted.
 */
async function runTransaction(fn) {
    /* Wait for the first connection, so a command arriving at startup does not fail. Connection.prototype.asPromise exists in the installed mongoose 8.24.4: it awaits the initial connection and rejects if that connection failed (so commands fail fast when MongoDB was down at startup). */
    if (mongoose.connection.readyState !== 1) {
        await mongoose.connection.asPromise();
    }
    const session = await mongoose.startSession();
    try {
        /* Overwritten on every retry. Only the value from the attempt that commits is returned. */
        let result;
        await session.withTransaction(async () => {
            result = await fn(session);
        });
        return result;
    } finally {
        await session.endSession();
    }
}

/**
 * Returns the wallet for (guildId, userId), creating it with balance 0 if it is missing.
 * Safe under concurrency: if a parallel request creates the wallet first, the duplicate-key error
 * is caught and the existing document is returned.
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @param {import('mongoose').ClientSession} [session] - Transaction session, if any.
 * @returns {Promise<Object>} The wallet document.
 * @throws Any error other than a duplicate-key error.
 */
async function ensureWallet(guildId, userId, session) {
    const existing = await Wallet.findOne({ guildId, userId }, null, { session });
    if (existing) return existing;
    try {
        const created = await Wallet.create([{ guildId, userId, balance: 0 }], { session });
        return created[0];
    } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        return Wallet.findOne({ guildId, userId }, null, { session });
    }
}

/**
 * Adds coins to a wallet, creating the wallet if needed (upsert).
 * The upsert is required: a recipient who never used the bot has no wallet yet, and without it
 * the update would return null and look like insufficient funds.
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @param {number} amount - Positive whole coins to add.
 * @param {import('mongoose').ClientSession} session - Transaction session.
 * @returns {Promise<Object>} The updated wallet (new state).
 * @throws Any error other than a duplicate-key error from the concurrent-creation race.
 */
async function creditWallet(guildId, userId, amount, session) {
    // upsert obligatorio: si el receptor nunca uso el bot no tiene wallet y sin esto
    // findOneAndUpdate devuelve null, lo que antes se reportaba como "fondos insuficientes".
    try {
        return await Wallet.findOneAndUpdate(
            { guildId, userId },
            { $inc: { balance: amount } },
            { new: true, upsert: true, setDefaultsOnInsert: true, session }
        );
    } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        await ensureWallet(guildId, userId, session);
        return Wallet.findOneAndUpdate(
            { guildId, userId },
            { $inc: { balance: amount } },
            { new: true, session }
        );
    }
}

/**
 * Removes coins from a wallet only if the balance covers the amount. The check and the decrement
 * are one atomic write, so concurrent debits cannot overspend.
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @param {number} amount - Positive whole coins to remove.
 * @param {import('mongoose').ClientSession} session - Transaction session.
 * @returns {Promise<Object|null>} The updated wallet, or null when the balance is too low.
 */
async function debitWallet(guildId, userId, amount, session) {
    /* The balance filter makes the check and the decrement a single atomic write. */
    const updated = await Wallet.findOneAndUpdate(
        { guildId, userId, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { new: true, session }
    );
    if (updated) return updated;
    await ensureWallet(guildId, userId, session);
    return Wallet.findOneAndUpdate(
        { guildId, userId, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { new: true, session }
    );
}

/**
 * Inserts one ledger row inside the transaction.
 * @param {import('mongoose').ClientSession} session - Transaction session.
 * @param {Object} entry - Row fields: guildId, userId, amount, type, balanceAfter, relatedUserId,
 *   marketId, reference (see models/economyLedgerSchema.js).
 * @returns {Promise<Object>} The created ledger document.
 * @throws Duplicate-key error if reference was already used, which aborts the transaction.
 */
async function writeLedger(session, entry) {
    const created = await EconomyLedger.create([entry], { session });
    return created[0];
}

/**
 * Atomically claims a cooldown and optionally credits a reward in the same write.
 *
 * The claim succeeds only when the cooldown field is null, missing, or already expired (at or before
 * now). On success the field is set to next. Because the filter and the $set are one write, two
 * simultaneous commands cannot both claim.
 *
 * @param {Object} opts - Claim options.
 * @param {string} opts.guildId - Discord server ID.
 * @param {string} opts.userId - Discord user ID.
 * @param {'workAvailableAt'|'stealAvailableAt'} opts.field - Cooldown field to claim.
 * @param {Date} opts.now - Current time, used for the expiry check.
 * @param {Date} opts.next - New cooldown end, written on success.
 * @param {number} [opts.reward=0] - Coins added to the balance in the same write.
 * @param {import('mongoose').ClientSession} session - Transaction session.
 * @returns {Promise<{wallet: Object|null, claimed: boolean}>} claimed false means the cooldown is
 *   still running; wallet is then the current document, used to show when it ends.
 */
async function claimCooldown({ guildId, userId, field, now, next, reward = 0 }, session) {
    const filter = {
        guildId,
        userId,
        $or: [
            { [field]: null },
            { [field]: { $exists: false } },
            { [field]: { $lte: now } }
        ]
    };
    /* The reward and the new cooldown are committed together, or not at all. */
    const update = { $set: { [field]: next }, $inc: { balance: reward } };

    /* No match means either the wallet does not exist yet (create it, then retry once) or the cooldown is still running. */
    const claimed = await Wallet.findOneAndUpdate(filter, update, { new: true, session });
    if (claimed) return { wallet: claimed, claimed: true };

    await ensureWallet(guildId, userId, session);
    const retried = await Wallet.findOneAndUpdate(filter, update, { new: true, session });
    if (retried) return { wallet: retried, claimed: true };

    /* Cooldown still running: re-read the wallet so the caller can show when it ends. */
    const current = await Wallet.findOne({ guildId, userId }, null, { session });
    return { wallet: current, claimed: false };
}

/**
 * Reads a wallet outside any transaction, for display. Creates it with balance 0 if missing, so
 * merely viewing a balance creates a wallet row.
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @returns {Promise<Object>} A plain wallet object (lean, or toObject for a fresh one).
 */
async function getWallet(guildId, userId) {
    const existing = await Wallet.findOne({ guildId, userId }).lean();
    if (existing) return existing;
    try {
        const created = await Wallet.create({ guildId, userId, balance: 0 });
        return created.toObject();
    } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        return Wallet.findOne({ guildId, userId }).lean();
    }
}

/**
 * Returns the balance and cooldown end times used by /balance.
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @returns {Promise<{balance: number, workAvailableAt: Date|null, stealAvailableAt: Date|null}>}
 */
async function getCooldowns(guildId, userId) {
    const wallet = await getWallet(guildId, userId);
    return {
        balance: wallet.balance,
        workAvailableAt: wallet.workAvailableAt,
        stealAvailableAt: wallet.stealAvailableAt
    };
}

/**
 * Returns a member's most recent ledger rows, newest first. No command uses it yet; it is part of
 * the pending history feature (PLAN.md step 6).
 * @param {string} guildId - Discord server ID.
 * @param {string} userId - Discord user ID.
 * @param {number} [limit=10] - Maximum rows to return.
 * @returns {Promise<Object[]>} Plain ledger rows.
 */
async function getHistory(guildId, userId, limit = 10) {
    return EconomyLedger.find({ guildId, userId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
}

/**
 * Claims /work for a member. In one transaction it rolls a reward, checks and starts the cooldown,
 * credits the reward, and writes a work_reward ledger row.
 * @param {Object} params - Work options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.userId - Discord user ID.
 * @param {string} params.reference - Idempotency key for the ledger row (the interaction id).
 * @returns {Promise<{reward: number, balance: number, availableAt: Date}>} Reward, new balance, next claim time.
 * @throws {EconomyError} work_cooldown (details.availableAt) while the cooldown runs.
 */
async function work({ guildId, userId, reference }) {
    const now = new Date();
    /* Rolled outside the transaction, so a retried transaction pays the same amount. */
    const reward = randomInt(ECONOMY.work.minReward, ECONOMY.work.maxReward);
    const availableAt = new Date(now.getTime() + ECONOMY.work.cooldownMs);

    return runTransaction(async (session) => {
        const { wallet, claimed } = await claimCooldown(
            { guildId, userId, field: 'workAvailableAt', now, next: availableAt, reward },
            session
        );

        if (!claimed) {
            throw new EconomyError('work_cooldown', { availableAt: wallet ? wallet.workAvailableAt : null });
        }

        await writeLedger(session, {
            guildId,
            userId,
            amount: reward,
            type: 'work_reward',
            balanceAfter: wallet.balance,
            reference: `${reference}:work`
        });

        return { reward, balance: wallet.balance, availableAt };
    });
}

/**
 * Moves coins from one member to another in one transaction, with no fee.
 * Order: debit the sender (fails if funds are short), credit the receiver (creates the wallet if
 * needed), write two ledger rows (transfer_sent, transfer_received).
 * @param {Object} params - Transfer options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.fromUserId - Sender's Discord user ID.
 * @param {string} params.toUserId - Receiver's Discord user ID.
 * @param {number} params.amount - Positive whole coins.
 * @param {string} params.reference - Idempotency key base (the interaction id).
 * @returns {Promise<{fromBalance: number, toBalance: number, amount: number}>}
 * @throws {EconomyError} invalid_amount, self_transfer, insufficient_funds, credit_failed.
 */
async function transfer({ guildId, fromUserId, toUserId, amount, reference }) {
    assertPositiveInteger(amount);
    if (fromUserId === toUserId) throw new EconomyError('self_transfer');

    return runTransaction(async (session) => {
        const from = await debitWallet(guildId, fromUserId, amount, session);
        if (!from) throw new EconomyError('insufficient_funds');

        /* creditWallet always returns a document (it upserts), so credit_failed is a defensive check. */
        const to = await creditWallet(guildId, toUserId, amount, session);
        if (!to) throw new EconomyError('credit_failed');

        await writeLedger(session, {
            guildId,
            userId: fromUserId,
            amount: -amount,
            type: 'transfer_sent',
            balanceAfter: from.balance,
            relatedUserId: toUserId,
            reference: `${reference}:sent`
        });

        await writeLedger(session, {
            guildId,
            userId: toUserId,
            amount,
            type: 'transfer_received',
            balanceAfter: to.balance,
            relatedUserId: fromUserId,
            reference: `${reference}:received`
        });

        return { fromBalance: from.balance, toBalance: to.balance, amount };
    });
}

/**
 * One steal attempt, run in one transaction. Order of checks:
 * 1. The target must have coins. This is checked before the cooldown is spent, so a failed
 *    precheck costs nothing. The target's wallet is not created here.
 * 2. Claim the thief's steal cooldown. It is spent on success and on failure.
 * 3. Re-read the target's balance inside the transaction.
 * 4. Roll the amount and the success chance.
 * 5. Success: move the amount from target to thief, with steal_gain and steal_loss rows.
 *    Failure: the thief pays a fine (capped at their balance). The fine is removed from circulation,
 *    not given to the target.
 *
 * Amount = min(max(floor(target.balance * rate), minAmount), maxAmount, target.balance),
 * where rate is 0.10 to 0.20 in whole-percent steps.
 *
 * @param {Object} params - Steal options.
 * @param {string} params.guildId - Discord server ID.
 * @param {string} params.userId - Thief's Discord user ID.
 * @param {string} params.targetId - Target's Discord user ID.
 * @param {string} params.reference - Idempotency key base (the interaction id).
 * @returns {Promise<{success: boolean, amount: number, fine: number, balance: number, availableAt: Date}>}
 *   amount is the stolen coins (0 on failure). fine is the applied fine (0 on success). balance is
 *   the thief's new balance.
 * @throws {EconomyError} self_steal, target_empty (details.balance), steal_cooldown (details.availableAt).
 */
async function steal({ guildId, userId, targetId, reference }) {
    if (userId === targetId) throw new EconomyError('self_steal');

    const now = new Date();
    const availableAt = new Date(now.getTime() + ECONOMY.steal.cooldownMs);

    return runTransaction(async (session) => {
        // Se valida la victima antes de gastar el cooldown, y sin crearle la wallet:
        // a alguien sin monedas no se le puede robar y el intento no cuesta el cooldown.
        /* Projection on balance only. A missing wallet counts as empty. */
        const targetSnapshot = await Wallet.findOne({ guildId, userId: targetId }, { balance: 1 }, { session }).lean();
        if (!targetSnapshot || targetSnapshot.balance <= 0) {
            throw new EconomyError('target_empty', { balance: targetSnapshot ? targetSnapshot.balance : 0 });
        }

        const { wallet, claimed } = await claimCooldown(
            { guildId, userId, field: 'stealAvailableAt', now, next: availableAt, reward: 0 },
            session
        );

        if (!claimed) {
            throw new EconomyError('steal_cooldown', { availableAt: wallet ? wallet.stealAvailableAt : null });
        }

        /* Re-read inside the transaction. ensureWallet is effectively a no-op here: the snapshot above already proved the wallet exists. */
        const target = await ensureWallet(guildId, targetId, session);
        if (target.balance <= 0) throw new EconomyError('target_empty', { balance: 0 });

        /* Drawn in whole percent steps (10 to 20), then divided by 100, so the rate has no float noise. */
        const ratio = randomInt(Math.round(ECONOMY.steal.minRate * 100), Math.round(ECONOMY.steal.maxRate * 100)) / 100;
        /* Clamp order: minAmount can raise the amount above the rolled share, but the target's balance is always the ceiling. */
        const rawAmount = Math.floor(target.balance * ratio);
        const amount = Math.min(Math.max(rawAmount, ECONOMY.steal.minAmount), ECONOMY.steal.maxAmount, target.balance);
        /* Computed now, applied only on failure. */
        const fine = Math.min(Math.floor(amount * ECONOMY.steal.fineRate), ECONOMY.steal.maxFine);
        /* Independent of the amount. */
        const success = Math.random() < ECONOMY.steal.successRate;

        if (success) {
            /* Success path: coins move from target to thief. Both sides get a ledger row. */
            const debitedTarget = await debitWallet(guildId, targetId, amount, session);
            if (!debitedTarget) throw new EconomyError('target_empty', { balance: 0 });

            const creditedThief = await creditWallet(guildId, userId, amount, session);

            await writeLedger(session, {
                guildId,
                userId,
                amount,
                type: 'steal_gain',
                balanceAfter: creditedThief.balance,
                relatedUserId: targetId,
                reference: `${reference}:gain`
            });

            await writeLedger(session, {
                guildId,
                userId: targetId,
                amount: -amount,
                type: 'steal_loss',
                balanceAfter: debitedTarget.balance,
                relatedUserId: userId,
                reference: `${reference}:loss`
            });

            return { success: true, amount, fine: 0, balance: creditedThief.balance, availableAt };
        }

        /* Failure path: the fine is capped at the thief's balance, so a failed steal can never make a wallet negative. */
        const thief = await ensureWallet(guildId, userId, session);
        const appliedFine = Math.min(fine, thief.balance);
        let balance = thief.balance;

        /* The fine has no dedicated ledger type and is recorded as steal_loss with relatedUserId = target. */
        if (appliedFine > 0) {
            const debited = await debitWallet(guildId, userId, appliedFine, session);
            balance = debited.balance;
            await writeLedger(session, {
                guildId,
                userId,
                amount: -appliedFine,
                type: 'steal_loss',
                balanceAfter: debited.balance,
                relatedUserId: targetId,
                reference: `${reference}:fine`
            });
        }

        return { success: false, amount: 0, fine: appliedFine, balance, availableAt };
    });
}

/*
 * Public API. Commands use ECONOMY, EconomyError, getWallet, getCooldowns, getHistory, work, steal
 * and transfer. "ledger" is an internal helper bag shared with services/betService.js. Commands should not call it.
 */
module.exports = {
    ECONOMY,
    EconomyError,
    isTransactionsUnsupported,
    getWallet,
    getCooldowns,
    getHistory,
    work,
    steal,
    transfer,
    ledger: { ensureWallet, creditWallet, debitWallet, writeLedger, runTransaction }
};
