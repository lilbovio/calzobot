/**
 * @file Moderation read endpoints: active jails, temporary bans and paginated warnings.
 */
import express from 'express';
import { z } from 'zod';
import { config } from '../env.js';
import { Jail, TempBan, Warn, requireDb } from '../db.js';
import { requireRole } from '../roles.js';
import { PAGE_SIZE, cursorFilter, cursorSchema, lookupUsers, optionalQuerySnowflake, splitPage } from '../serialize.js';
import { parseWith } from '../errors.js';

const LIST_LIMIT = 200;

const warnsQuerySchema = z.strictObject({
    userId: optionalQuerySnowflake,
    cursor: cursorSchema
});

const router = express.Router();

/**
 * Lists active jails of the guild, soonest release first.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function listJails(req, res, next) {
    try {
        const docs = await Jail.find({ guildId: config.GUILD_ID }).sort({ liberacion: 1 }).limit(LIST_LIMIT).lean();
        const users = await lookupUsers(docs.map((doc) => doc.userId));
        res.json({
            items: docs.map((doc) => ({
                userId: doc.userId,
                user: users.get(doc.userId) ?? null,
                razon: doc.razon ?? null,
                liberacion: doc.liberacion,
                timesJailed: doc.timesJailed ?? 1
            }))
        });
    } catch (err) {
        next(err);
    }
}

/**
 * Lists temporary bans of the guild, soonest expiry first.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function listTempBans(req, res, next) {
    try {
        const docs = await TempBan.find({ guildId: config.GUILD_ID }).sort({ expiresAt: 1 }).limit(LIST_LIMIT).lean();
        const users = await lookupUsers(docs.map((doc) => doc.userId));
        res.json({
            items: docs.map((doc) => ({
                userId: doc.userId,
                user: users.get(doc.userId) ?? null,
                reason: doc.reason ?? null,
                moderatorId: doc.moderatorId ?? null,
                expiresAt: doc.expiresAt
            }))
        });
    } catch (err) {
        next(err);
    }
}

/**
 * Lists warnings newest first, 25 per page, optionally filtered by user.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function listWarns(req, res, next) {
    try {
        const query = parseWith(warnsQuerySchema, req.query);
        const filter = {
            guildId: config.GUILD_ID,
            ...(query.userId ? { userId: query.userId } : {}),
            ...cursorFilter(query.cursor)
        };
        const docs = await Warn.find(filter).sort({ _id: -1 }).limit(PAGE_SIZE + 1).lean();
        const { docs: page, nextCursor } = splitPage(docs);
        const users = await lookupUsers(page.flatMap((doc) => [doc.userId, doc.moderatorId]));
        res.json({
            items: page.map((doc) => ({
                id: String(doc._id),
                userId: doc.userId,
                user: users.get(doc.userId) ?? null,
                reason: doc.reason,
                moderatorId: doc.moderatorId,
                moderator: users.get(doc.moderatorId) ?? null,
                timestamp: doc.timestamp
            })),
            nextCursor
        });
    } catch (err) {
        next(err);
    }
}

router.get('/moderation/jails', requireRole('mod'), requireDb, listJails);
router.get('/moderation/tempbans', requireRole('mod'), requireDb, listTempBans);
router.get('/moderation/warns', requireRole('mod'), requireDb, listWarns);

export default router;
