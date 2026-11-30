/**
 * @file Permission checks. "Staff" means the owner (config.OWNER_ID) or a member who has one of the
 * roles listed in config.MOD_ROLES; isStaff() is used by the moderation, economy and utility commands.
 * canManageGuild() checks the Manage Server permission (used by the server configuration commands).
 * hasDefaultMemberPermissions() applies a command's default_member_permissions value; Discord enforces that
 * value only for slash commands, so utils/interactionCompat.js calls it for prefix commands.
 * checkModerationTarget() applies the role-hierarchy rules to /jail, /ban and /kick (owner, self, role position, bot capability);
 * fetchTargetMember() looks up their target and treats only "not a member" answers as absent.
 */
const config = require('../config.json');
const { PermissionFlagsBits } = require('discord.js');

/**
 * Checks whether the invoking member is staff.
 * Works with both role shapes: a discord.js RoleManager (role collection in roles.cache) and a plain array of role IDs (raw API shape).
 * @param {import('discord.js').BaseInteraction|object} interaction Interaction, or an interaction-like object with a member
 * property (prefix-mode stubs from utils/interactionCompat.js also work).
 * @returns {boolean} true for the owner or a member with a MOD_ROLES role. false when there is no member.
 */
function isStaff(interaction) {
    const member = interaction.member;
    if (!member) return false;
    if (member.id === config.OWNER_ID) return true;

    const roles = member.roles;
    if (!roles) return false;

    /* Plain-array roles contain role ID strings, not Role objects. */
    if (Array.isArray(roles)) return roles.some(id => config.MOD_ROLES.includes(id));
    if (roles.cache) return roles.cache.some(role => config.MOD_ROLES.includes(role.id));

    return false;
}

/**
 * Throws when the invoking member is not staff, as a guard for code that prefers exceptions over booleans.
 * Not called anywhere in the repository at the time of writing: commands call isStaff() and reply themselves.
 * @param {import('discord.js').BaseInteraction|object} interaction Same shape as isStaff() accepts.
 * @returns {boolean} Always true when it does not throw.
 * @throws {Error} With message "not_staff" when the user is not staff.
 */
function requireStaff(interaction) {
    if (isStaff(interaction)) return true;
    throw new Error('not_staff');
}

/**
 * Checks whether the invoking member can manage the server: the owner, or a member with Manage Server.
 * Administrator also grants it, because discord.js has() treats Administrator as implying every permission.
 * @param {import('discord.js').BaseInteraction|object} interaction Same shape as isStaff() accepts.
 * @returns {boolean} true for the owner or a member with Manage Server. false when there is no member or no permissions object.
 */
function canManageGuild(interaction) {
    const member = interaction.member;
    if (!member) return false;
    if (member.id === config.OWNER_ID) return true;
    if (typeof member.permissions?.has !== 'function') return false;
    return member.permissions.has(PermissionFlagsBits.ManageGuild);
}

/**
 * Reads the default member permissions bitfield of a command, from its slash-command JSON.
 * @param {object} command Command object with a data property (a builder with toJSON, or plain JSON).
 * @returns {string|null} The bitfield as a decimal string, or null when the command sets no default member permissions.
 */
function readDefaultMemberPermissions(command) {
    const data = command?.data;
    if (!data) return null;
    const json = typeof data.toJSON === 'function' ? data.toJSON() : data;
    return json.default_member_permissions ?? null;
}

/**
 * Checks a member against a command's default member permissions, the same rule Discord applies to slash commands.
 * A command with no default permissions is open to everyone. The owner always passes. A value of "0" means that only
 * administrators may use the command (Discord's rule), so it is checked as Administrator.
 * @param {import('discord.js').GuildMember|object|null} member The invoking member (null outside a guild).
 * @param {object} command Command object with a data property (builder or plain JSON).
 * @returns {boolean} true when the member may run the command. false when a permission is required and the member is missing or lacks it.
 */
function hasDefaultMemberPermissions(member, command) {
    const value = readDefaultMemberPermissions(command);
    if (value === null || value === undefined || value === '') return true;
    if (!member) return false;
    if (member.id === config.OWNER_ID) return true;
    if (typeof member.permissions?.has !== 'function') return false;

    const required = BigInt(value);
    return member.permissions.has(required === 0n ? PermissionFlagsBits.Administrator : required);
}

/* Message used when the role data needed by checkModerationTarget() is missing (raw or partial objects). */
const UNVERIFIED_ROLES = 'No pude verificar los roles de ese usuario. Inténtalo de nuevo.';

/* Bot-capability getter that each moderation action needs on the target member (rule f of checkModerationTarget). */
const ACTION_CAPABILITY = { jail: 'manageable', ban: 'bannable', kick: 'kickable' };

/**
 * Checks whether the invoking member may run a moderation action against a target member. Rules, in order:
 *  a) no target (the user is not in the server): allowed, because Discord itself limits what the bot can do;
 *  b) the target is the actor: refused;
 *  c) the target is the guild owner: refused;
 *  d) the actor is the guild owner or config.OWNER_ID: the role comparison (e) is skipped;
 *  e) the target's highest role is at or above the actor's highest role: refused;
 *  f) the bot cannot act on the target (see options.action): refused. Rule f also applies to owners, since it is
 *     about the bot, not the actor.
 * Fails closed: when rule e needs role positions that are missing (raw or partial objects), the action is refused.
 * @param {import('discord.js').GuildMember|null} actor Member who runs the command.
 * @param {import('discord.js').GuildMember|null} target Member the action applies to, or null when the user is not in the server.
 * @param {{ action?: 'jail'|'ban'|'kick' }} [options] Selects rule f: 'jail' checks target.manageable, 'ban' target.bannable,
 *        'kick' target.kickable. Without a known action, rule f is skipped.
 * @returns {{ ok: true } | { ok: false, reason: string }} ok: true when the action may proceed. Otherwise reason is the
 *          Spanish message to show the user.
 */
function checkModerationTarget(actor, target, { action } = {}) {
    if (!target) return { ok: true };
    if (!actor) return { ok: false, reason: UNVERIFIED_ROLES };

    const denied = reason => ({ ok: false, reason });

    if (target.id === actor.id) return denied('No puedes usar este comando contigo mismo.');
    if (target.id === target.guild?.ownerId) return denied('No puedes moderar al dueño del servidor.');

    const isOwner = actor.id === config.OWNER_ID || actor.id === actor.guild?.ownerId;
    if (!isOwner) {
        const actorTop = actor.roles?.highest?.position;
        const targetTop = target.roles?.highest?.position;
        if (typeof actorTop !== 'number' || typeof targetTop !== 'number') return denied(UNVERIFIED_ROLES);
        if (targetTop >= actorTop) return denied('No puedes moderar a alguien con un rol igual o superior al tuyo.');
    }

    const capability = ACTION_CAPABILITY[action];
    if (capability && !target[capability]) {
        return denied('No puedo moderar a ese usuario: su rol está por encima del mío.');
    }

    return { ok: true };
}

/* Discord API error codes that mean the user is not a member of the guild: Unknown Member and Unknown User. */
const NOT_A_MEMBER_CODES = new Set([10007, 10013]);

/**
 * Looks up the target of a moderation command (cache first, then the API).
 * Only "not a member" answers become null. Any other error (network, rate limit, Discord outage) is rethrown, so a
 * transient failure is reported as an error instead of being treated as "the user is not in the server".
 * @param {import('discord.js').Guild} guild Guild to search.
 * @param {string} userId User ID. A value that is not a snowflake (prefix stub for unparsable text) gives null
 *        without calling the API.
 * @returns {Promise<import('discord.js').GuildMember|null>} The member, or null when the user is not in the guild.
 * @throws {Error} Any members.fetch error other than Unknown Member / Unknown User.
 */
async function fetchTargetMember(guild, userId) {
    if (!/^\d{17,20}$/.test(String(userId))) return null;
    try {
        return await guild.members.fetch(userId);
    } catch (err) {
        if (NOT_A_MEMBER_CODES.has(err?.code)) return null;
        throw err;
    }
}

/* The helpers read OWNER_ID and MOD_ROLES from config.json at call time through the cached module object. */
module.exports = { isStaff, requireStaff, canManageGuild, hasDefaultMemberPermissions, checkModerationTarget, fetchTargetMember };
