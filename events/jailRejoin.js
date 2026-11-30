/**
 * @file Jail re-application on rejoin. Handles `guildMemberAdd`: when a member who still has an active Jail record
 * (liberacion has not passed) joins the server again, the jail roles are put back (applyJailState) and a short
 * notice is posted to LOG_CHANNEL_ID. This closes the jail evasion by leaving and rejoining (known issue N3).
 *
 * A record whose release time has already passed is left alone: services/moderationScheduler.js releases it
 * within a minute. Runs independently of events/guildMemberAdd.js (the welcome message); both listeners run.
 * After a successful re-jail, recheckJailState() runs once more RECHECK_DELAY_MS later, for roles added by auto-role bots.
 */

const { Events, EmbedBuilder } = require('discord.js');
const Jail = require('../models/jailSchema');
const config = require('../config.json');
const { applyJailState, jailRoleIds, PERSISTENT_ROLE_ID } = require('../services/moderationScheduler');
const { fetchTargetMember } = require('../utils/permissions');

/* Delay before the second check. Auto-role bots usually add their roles within a few seconds of the join, after our roles.set. */
const RECHECK_DELAY_MS = 15000;

/**
 * Second pass after a rejoin re-jail (N6 b): if roles were added after applyJailState() (another bot's auto-role),
 * the jail state is set again. Re-reads the record first, so a member freed in the meantime is not jailed again.
 * Never throws: errors are logged.
 * @param {import('discord.js').Guild} guild Guild the member joined.
 * @param {string} userId Member to check.
 * @returns {Promise<void>}
 */
async function recheckJailState(guild, userId) {
    try {
        const record = await Jail.findOne({ userId, guildId: guild.id });
        if (!record || new Date(record.liberacion).getTime() <= Date.now()) return;

        const member = await fetchTargetMember(guild, userId);
        if (!member) return;

        const expected = jailRoleIds(member.roles.cache.has(PERSISTENT_ROLE_ID));
        const extra = member.roles.cache.some(r => r.id !== guild.id && !r.managed && !expected.includes(r.id));
        if (!extra && member.roles.cache.has(config.JAIL_ROLE_ID)) return;

        if (await applyJailState(member, record)) {
            console.warn(`Jail de ${userId} en ${guild.id}: roles añadidos después del ingreso; se volvió a aplicar el Jail.`);
        }
    } catch (err) {
        console.error(`Error al revisar de nuevo el Jail de ${userId} en ${guild.id}:`, err);
    }
}

module.exports = {
    name: Events.GuildMemberAdd,

    /**
     * Re-applies the jail state to a rejoining member who is still serving a sentence, then logs it.
     * Never throws: every error is logged, so a failure here cannot crash the bot.
     *
     * @param {import('discord.js').GuildMember} member - The member who joined.
     * @returns {Promise<void>} Resolves after the roles are set and the log message is started (or after nothing to do).
     */
    async execute(member) {
        try {
            const record = await Jail.findOne({ userId: member.id, guildId: member.guild.id });
            if (!record) return;

            const liberacion = new Date(record.liberacion);
            if (liberacion.getTime() <= Date.now()) return;

            const applied = await applyJailState(member, record);

            /* One delayed second pass for roles added after the join. unref(): the timer alone does not keep the process alive. */
            if (applied) setTimeout(() => recheckJailState(member.guild, member.id), RECHECK_DELAY_MS).unref();

            /* Same log channel as the other moderation notices. A missing channel in the cache means no notice. */
            const logChannel = member.guild.channels.cache.get(config.LOG_CHANNEL_ID);
            if (!logChannel) return;

            const embed = new EmbedBuilder()
                .setColor(applied ? 0xff0000 : 0xffa500)
                .setTitle(applied ? '🚨 Usuario re-jaileado al volver a entrar' : '⚠️ Usuario en Jail volvió a entrar')
                .setDescription(applied
                    ? `🔹 **Usuario:** <@${member.id}>\n🔹 **Liberación:** <t:${Math.floor(liberacion.getTime() / 1000)}:R>\n🔹 El rol de Jail se volvió a aplicar.`
                    : `🔹 **Usuario:** <@${member.id}>\n🔹 **Liberación:** <t:${Math.floor(liberacion.getTime() / 1000)}:R>\n🔹 No pude volver a aplicar el rol de Jail. Revisa los permisos del bot.`)
                .setFooter({ text: 'El usuario tenía una condena de Jail activa.' });

            await logChannel.send({ embeds: [embed] }).catch(console.error);
        } catch (err) {
            console.error(`Error al re-aplicar Jail a ${member.id} en ${member.guild?.id}:`, err);
        }
    }
};
