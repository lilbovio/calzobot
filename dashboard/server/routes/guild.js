/**
 * @file GET /api/guild/meta: channels and roles of the managed guild, used by the settings screen (cached 60 s).
 */
import express from 'express';
import { channelTypeName, getGuildChannels, getGuildRoles } from '../discord.js';
import { requireRole } from '../roles.js';

const router = express.Router();

/**
 * Returns the guild's channels and roles in contract shape, sorted by position.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function getMeta(req, res, next) {
    try {
        const [channels, roles] = await Promise.all([getGuildChannels(), getGuildRoles()]);
        res.json({
            channels: channels
                .map((channel) => ({
                    id: channel.id,
                    name: channel.name ?? '',
                    type: channelTypeName(channel.type),
                    parentId: channel.parent_id ?? null,
                    position: channel.position ?? 0
                }))
                .sort((a, b) => a.position - b.position),
            roles: roles
                .map((role) => ({
                    id: role.id,
                    name: role.name,
                    color: role.color ?? 0,
                    position: role.position ?? 0,
                    managed: Boolean(role.managed)
                }))
                .sort((a, b) => b.position - a.position)
        });
    } catch (err) {
        next(err);
    }
}

router.get('/guild/meta', requireRole('mod'), getMeta);

export default router;
