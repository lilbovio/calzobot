/**
 * @file GET /api/activity: paginated history of configuration changes, newest first (25 per page).
 */
import express from 'express';
import { config } from '../env.js';
import { SettingsChange, requireDb } from '../db.js';
import { requireRole } from '../roles.js';
import { PAGE_SIZE, cursorFilter, cursorSchema, splitPage, toActivityItems } from '../serialize.js';
import { z } from 'zod';
import { parseWith } from '../errors.js';

const activityQuerySchema = z.strictObject({ cursor: cursorSchema });

const router = express.Router();

/**
 * Returns one page of settingschanges documents for the guild.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function listActivity(req, res, next) {
    try {
        const query = parseWith(activityQuerySchema, req.query);
        const docs = await SettingsChange.find({ guildId: config.GUILD_ID, ...cursorFilter(query.cursor) })
            .sort({ _id: -1 })
            .limit(PAGE_SIZE + 1)
            .lean();
        const { docs: page, nextCursor } = splitPage(docs);
        res.json({ items: await toActivityItems(page), nextCursor });
    } catch (err) {
        next(err);
    }
}

router.get('/activity', requireRole('mod'), requireDb, listActivity);

export default router;
