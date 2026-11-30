/**
 * @file Server-side role computation (admin, mod or none) from the member's Discord roles, cached 60 s per user,
 * and the requireRole middleware that re-checks the role on every request. Write routes recompute without any cache,
 * so a demotion takes effect on the next write immediately and on reads within 60 s.
 */
import { config } from './env.js';
import { GuildSettings, isDbReady } from './db.js';
import { getGuild, getGuildMember, getGuildRoles, isSnowflake } from './discord.js';
import { HttpError } from './errors.js';
import { requireSession } from './security.js';

const ROLE_TTL_MS = 60000;
const ROLE_CACHE_MAX_ENTRIES = 1000;
const PERMISSION_ADMINISTRATOR = 0x8n;
const PERMISSION_MANAGE_GUILD = 0x20n;

/** @type {Map<string, {role: 'admin'|'mod'|null, expires: number}>} */
const roleCache = new Map();

/**
 * Computes the dashboard role of a user. OWNER_ID and the guild owner are admins; a member with Administrator or
 * Manage Server (from @everyone or any of their roles) is admin; a member with a role listed in guildsettings.MOD_ROLES is mod.
 * @param {string} userId - Discord user ID.
 * @param {{fresh?: boolean}} [options] - fresh skips the role cache and the guild/member/roles REST caches.
 * @returns {Promise<'admin'|'mod'|null>} The role, or null when the user has no access.
 * @throws {HttpError} 503 when the database is needed but unavailable.
 */
export async function computeRole(userId, { fresh = false } = {}) {
    const cached = fresh ? undefined : roleCache.get(userId);
    if (cached && cached.expires > Date.now()) return cached.role;

    const role = await resolveRole(userId, fresh);
    roleCache.delete(userId);
    while (roleCache.size >= ROLE_CACHE_MAX_ENTRIES) roleCache.delete(roleCache.keys().next().value);
    roleCache.set(userId, { role, expires: Date.now() + ROLE_TTL_MS });
    return role;
}

/**
 * Performs the uncached role computation. See computeRole().
 * @param {string} userId - Discord user ID.
 * @param {boolean} fresh - Bypass the REST caches.
 * @returns {Promise<'admin'|'mod'|null>} The role or null.
 * @throws {HttpError} 503 when the database is needed but unavailable.
 */
async function resolveRole(userId, fresh) {
    if (userId === config.OWNER_ID) return 'admin';

    const guild = await getGuild({ fresh });
    if (guild.owner_id === userId) return 'admin';

    const member = await getGuildMember(userId, { fresh });
    if (!member) return null;

    const roles = await getGuildRoles({ fresh });
    const rolesById = new Map(roles.map((role) => [role.id, role]));
    let permissions = BigInt(rolesById.get(config.GUILD_ID)?.permissions ?? '0');
    for (const roleId of Array.isArray(member.roles) ? member.roles : []) {
        const role = rolesById.get(roleId);
        if (role) permissions |= BigInt(role.permissions ?? '0');
    }
    if ((permissions & PERMISSION_ADMINISTRATOR) !== 0n || (permissions & PERMISSION_MANAGE_GUILD) !== 0n) {
        return 'admin';
    }

    if (!isDbReady()) throw new HttpError(503, 'db_unavailable', 'La base de datos no está disponible. Inténtalo de nuevo en unos segundos.');
    const settings = await GuildSettings.findOne({ guildId: config.GUILD_ID }, { MOD_ROLES: 1 }).lean();
    const modRoles = modRoleSet(settings?.MOD_ROLES);
    if (Array.isArray(member.roles) && member.roles.some((roleId) => modRoles.has(roleId))) return 'mod';

    return null;
}

/**
 * Normalizes MOD_ROLES from the database into a Set of role IDs that may grant mod. The document is shared with the
 * bot, so it is treated as untrusted: anything that is not an array of snowflakes is ignored (a string would otherwise
 * match by substring through String.prototype.includes), and the guild ID (@everyone) is always excluded so a
 * malformed document can never make every member a mod.
 * @param {unknown} value - Raw MOD_ROLES value.
 * @returns {Set<string>} Role IDs.
 */
export function modRoleSet(value) {
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((roleId) => isSnowflake(roleId) && roleId !== config.GUILD_ID));
}

/**
 * Express middleware factory. Requires a session, recomputes the role on every request (cache hit within 60 s,
 * or no cache at all with fresh), and answers 403 when the role is below the minimum. Stores the result in req.role.
 * @param {'mod'|'admin'} minimum - Lowest role allowed. 'admin' implies admin only; 'mod' accepts mod and admin.
 * @param {{fresh?: boolean}} [options] - fresh recomputes without caches; use it on every write route.
 * @returns {import('express').RequestHandler} Middleware.
 */
export function requireRole(minimum, { fresh = false } = {}) {
    return async function roleGate(req, res, next) {
        requireSession(req, res, async (sessionError) => {
            if (sessionError) return next(sessionError);
            try {
                const role = await computeRole(req.session.user.id, { fresh });
                if (!role) {
                    return next(new HttpError(403, 'no_access', 'Tu cuenta no tiene acceso a este panel.'));
                }
                if (minimum === 'admin' && role !== 'admin') {
                    return next(new HttpError(403, 'forbidden', 'Solo los administradores pueden hacer esto.'));
                }
                req.role = role;
                return next();
            } catch (err) {
                return next(err);
            }
        });
    };
}
