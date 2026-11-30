/**
 * @file GET /api/me: the signed-in user, their role ('admin', 'mod' or null), the CSRF token for writes, and the
 * managed guild. A user without a role still gets 200 with role null, so the frontend can show the "no access"
 * screen with a logout button; every other /api route answers 403 no_access for that user.
 */
import express from 'express';
import { config } from '../env.js';
import { getGuild, guildIconUrl } from '../discord.js';
import { computeRole } from '../roles.js';
import { requireSession } from '../security.js';

const router = express.Router();

/**
 * Returns the session user, role and guild summary. Requires only a session.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function getMe(req, res, next) {
    try {
        const [role, guild] = await Promise.all([computeRole(req.session.user.id), getGuild()]);
        const { id, username, globalName, avatarUrl } = req.session.user;
        res.json({
            user: { id, username, globalName, avatarUrl },
            role,
            csrfToken: req.session.csrfToken,
            guild: { id: config.GUILD_ID, name: guild.name, iconUrl: guildIconUrl(guild) }
        });
    } catch (err) {
        next(err);
    }
}

router.get('/me', requireSession, getMe);

export default router;
