/**
 * @file Permission checks. "Staff" means the owner (config.OWNER_ID) or a member who has one of the
 * roles listed in config.MOD_ROLES; isStaff() is used by the moderation, economy and utility commands.
 * canManageGuild() checks the Manage Server permission (used by the server configuration commands).
 * hasDefaultMemberPermissions() applies a command's default_member_permissions value; Discord enforces that
 * value only for slash commands, so utils/interactionCompat.js calls it for prefix commands.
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

/* The helpers read OWNER_ID and MOD_ROLES from config.json at call time through the cached module object. */
module.exports = { isStaff, requireStaff, canManageGuild, hasDefaultMemberPermissions };
