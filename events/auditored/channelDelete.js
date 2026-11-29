/**
 * @file Audit listener for `channelDelete`. Looks up who deleted the channel in the guild
 * audit log (AuditLogEvent.ChannelDelete) and posts an embed with the channel name to the
 * audit channel. If no matching audit log entry is found, nothing is posted.
 * See docs/audit-logs.md.
 */

const { Events, AuditLogEvent } = require('discord.js');
const { findExecutor, sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all channel audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `channelDelete`. The loader calls `execute(channel, client)`.
 */
module.exports = {
    name: Events.ChannelDelete,
    /**
     * Finds the audit log entry for the deleted channel and sends the audit embed.
     *
     * @param {import('discord.js').GuildChannel} channel - The deleted channel.
     * @returns {Promise<void>} Resolves after the audit send is attempted. Not called for non-guild channels.
     */
    async execute(channel) {
        if (!channel.guild) return;

        /* Returns null when no recent entry matches, so nothing is posted. */
        const entry = await findExecutor(channel.guild, {
            type: AuditLogEvent.ChannelDelete,
            targetId: channel.id
        });
        if (!entry) return;

        /* The channel is already gone, so its name is taken from the event object. */
        await sendAudit(channel.guild, buildEmbed({
            executor: entry.executor,
            color: COLOR,
            description: `elimino el canal **#${channel.name}** (${channel.id})`,
            footer: `ID de Autor: ${entry.executorId} | ID del canal: ${channel.id}`
        }));
    }
};
