/**
 * @file GET /api/overview: bot heartbeat, moderation counters and the five most recent configuration changes.
 */
import express from 'express';
import { config } from '../env.js';
import { BotStatus, GuildSettings, Jail, SettingsChange, TempBan, Warn, requireDb } from '../db.js';
import { getGuildChannels } from '../discord.js';
import { requireRole } from '../roles.js';
import { toActivityItems } from '../serialize.js';

const ONLINE_WINDOW_MS = 90000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RECENT_LIMIT = 5;

const router = express.Router();

/**
 * Builds the overview payload from MongoDB and the guild's channel list.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function getOverview(req, res, next) {
    try {
        const guildId = config.GUILD_ID;
        const now = Date.now();
        const settings = await GuildSettings.findOne({ guildId }, { TICKETS_CATEGORY_ID: 1 }).lean();
        const ticketsCategoryId = settings?.TICKETS_CATEGORY_ID ?? null;

        const [status, activeJails, tempBans, warns7d, recent, channels] = await Promise.all([
            BotStatus.findOne({ _id: 'bot' }).lean(),
            Jail.countDocuments({ guildId }),
            TempBan.countDocuments({ guildId }),
            Warn.countDocuments({ guildId, timestamp: { $gte: new Date(now - WEEK_MS) } }),
            SettingsChange.find({ guildId }).sort({ _id: -1 }).limit(RECENT_LIMIT).lean(),
            ticketsCategoryId ? getGuildChannels() : Promise.resolve([])
        ]);

        const lastSeen = status?.lastSeen ? new Date(status.lastSeen) : null;
        const openTickets = ticketsCategoryId
            ? channels.filter((channel) => channel.parent_id === ticketsCategoryId).length
            : 0;

        res.json({
            bot: {
                online: lastSeen !== null && now - lastSeen.getTime() <= ONLINE_WINDOW_MS,
                lastSeen,
                startedAt: status?.startedAt ?? null,
                ping: status?.ping ?? null,
                version: status?.version ?? null,
                memberCount: status?.memberCount ?? null
            },
            counts: { activeJails, tempBans, warns7d, openTickets },
            recent: await toActivityItems(recent)
        });
    } catch (err) {
        next(err);
    }
}

router.get('/overview', requireRole('mod'), requireDb, getOverview);

export default router;
