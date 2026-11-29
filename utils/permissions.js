/**
 * @file Staff permission checks. "Staff" means the owner (config.OWNER_ID) or a member who has one of the
 * roles listed in config.MOD_ROLES. isStaff() is used by commands/economy/bet.js and commands/moderation/setprefix.js.
 * Other moderation commands compare config.MOD_ROLES against member roles directly instead of calling this module.
 */
const config = require('../config.json');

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

/* Both helpers read OWNER_ID and MOD_ROLES from config.json at call time through the cached module object. */
module.exports = { isStaff, requireStaff };
