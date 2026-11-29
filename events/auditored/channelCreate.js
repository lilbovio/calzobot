/**
 * @file Audit listener for `channelCreate`. Looks up who created the channel in the
 * guild audit log (AuditLogEvent.ChannelCreate) and posts an embed to the audit channel.
 * If no matching audit log entry is found within the time window, nothing is posted.
 * See docs/audit-logs.md.
 */

const { Events, AuditLogEvent } = require('discord.js');
const { findExecutor, sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all channel audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `channelCreate`. The loader calls `execute(channel, client)`.
 */
module.exports = {
    name: Events.ChannelCreate,
    /**
     * Finds the audit log entry for this channel and sends the audit embed.
     *
     * @param {import('discord.js').GuildChannel} channel - The new channel.
     * @returns {Promise<void>} Resolves after the audit send is attempted. Not called for non-guild channels.
     */
    async execute(channel) {
        if (!channel.guild) return;

        /* Returns null if the log has no recent entry for this channel. The event is
           then not posted, which means the audit log is the only source of the executor. */
        const entry = await findExecutor(channel.guild, {
            type: AuditLogEvent.ChannelCreate,
            targetId: channel.id
        });
        if (!entry) return;

        await sendAudit(channel.guild, buildEmbed({
            executor: entry.executor,
            color: COLOR,
            description: `creo el canal ${channel.url}`,
            footer: `ID de Autor: ${entry.executorId} | ID del canal: ${channel.id}`
        }));
    }
};
