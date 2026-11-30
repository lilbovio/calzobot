/**
 * @file Jail role guard for role changes after a rejoin. Handles `guildMemberUpdate`: when a member who still has an
 * active Jail record joined the server recently and gets roles added (an auto-role bot, or Discord onboarding), those
 * roles are removed again by re-applying the jail state (applyJailState). This covers roles added later than the
 * 15 s recheck in events/jailRejoin.js (known issue N6 b). Bots are ignored, and nothing is posted to LOG_CHANNEL_ID
 * (jailRejoin.js already posts the rejoin notice). Needs the GuildMembers intent (set in index.js); joined members are
 * cached, so no partials are needed.
 */

const { Events } = require('discord.js');
const Jail = require('../models/jailSchema');
const config = require('../config.json');
const { applyJailState, isReleasing, PERSISTENT_ROLE_ID } = require('../services/moderationScheduler');
const { isDbReady } = require('../utils/dbReady');

/*
 * Only members who joined within this window are checked. It matches the rejoin window: a member who has been in the
 * server longer is not a rejoin, so staff who add or change roles by hand on long-standing jailed members are never
 * overridden by this guard.
 */
const GUARD_WINDOW_MS = 10 * 60 * 1000;

module.exports = {
    name: Events.GuildMemberUpdate,

    /**
     * Removes roles added to a recently rejoined jailed member. Checks run from cheapest to most expensive, and the
     * database is only queried when every earlier check passed. Never throws: every error is logged.
     *
     * @param {import('discord.js').GuildMember} oldMember - Member before the update (may be partial).
     * @param {import('discord.js').GuildMember} newMember - Member after the update.
     * @returns {Promise<void>} Resolves after the jail state is re-applied, or immediately when nothing applies.
     */
    async execute(oldMember, newMember) {
        try {
            /* 1. Bots (including auto-role bots themselves) are never jailed. */
            if (newMember.user?.bot) return;

            /* 2. Only recent joins: a rejoin is what this guard is for. */
            if (!newMember.joinedTimestamp) return;
            if (Date.now() - newMember.joinedTimestamp > GUARD_WINDOW_MS) return;

            /*
             * 3. Roles added by this update. A partial oldMember has no cache, so every current role is a candidate.
             * The jail roles are ignored, so the update caused by applyJailState() itself ends here (no loop). Managed
             * roles (booster, bot integration) are ignored as in recheckJailState() of events/jailRejoin.js: the bot
             * cannot remove them.
             */
            const oldRoleIds = oldMember?.partial || !oldMember?.roles ? new Set() : oldMember.roles.cache;
            const ignored = new Set([newMember.guild.id, config.JAIL_ROLE_ID, PERSISTENT_ROLE_ID]);
            const added = [...newMember.roles.cache.values()]
                .filter(role => !oldRoleIds.has(role.id) && !ignored.has(role.id) && !role.managed)
                .map(role => role.id);
            if (added.length === 0) return;

            /*
             * 4. A release in progress (/free) restores the saved roles before it deletes the record; that update must
             * not be undone. Checked again after the query below, which can overlap the release.
             */
            if (isReleasing(newMember.guild.id, newMember.id)) return;

            /* 5. Without a database connection there is no record to check. */
            if (!isDbReady()) return;

            /* 6. Same lookup as events/jailRejoin.js: an active record is one whose release time is still in the future. */
            const record = await Jail.findOne({ userId: newMember.id, guildId: newMember.guild.id });
            if (!record || new Date(record.liberacion).getTime() <= Date.now()) return;
            if (isReleasing(newMember.guild.id, newMember.id)) return;

            /* 7. Re-apply the jail state, which removes the added roles. */
            if (await applyJailState(newMember, record)) {
                console.log(`Jail: roles quitados a ${newMember.id} tras ingresar: ${added.join(', ')}`);
            }
        } catch (err) {
            console.error(`Error en jailRoleGuard para ${newMember?.id} en ${newMember?.guild?.id}:`, err);
        }
    }
};
