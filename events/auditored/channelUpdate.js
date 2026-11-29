/**
 * @file Audit listener for `channelUpdate`. Compares the old and new channel and
 * collects the visible changes: name, category, NSFW flag, slowmode, bitrate and user
 * limit. If none of these changed, nothing is logged. Otherwise the audit log is
 * checked for the executor and an embed listing the changes is posted to the audit channel.
 * See docs/audit-logs.md.
 */

const { Events, AuditLogEvent } = require('discord.js');
const { findExecutor, sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all channel audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `channelUpdate`. The loader calls `execute(oldChannel, newChannel, client)`.
 */
module.exports = {
    name: Events.ChannelUpdate,
    /**
     * Builds the list of changed fields and, if there are any, sends an audit embed.
     * Permission overwrites, topic, position and other fields are not compared, so
     * changes to them are not logged.
     *
     * @param {import('discord.js').GuildChannel} oldChannel - The channel before the change.
     * @param {import('discord.js').GuildChannel} newChannel - The channel after the change.
     * @returns {Promise<void>} Resolves after the audit send is attempted, or immediately if nothing relevant changed.
     */
    async execute(oldChannel, newChannel) {
        if (!newChannel.guild) return;

        // Discord dispara este evento tambien por cambios de estado (permisos,
        // tema, posicion). Si no cambio nada visible no se registra.
        /* Each comparison adds a line in Spanish. Strings use → (arrow) as the
           separator between the old and new value. */
        const cambios = [];
        /* Stop early: the audit log is only queried when something visible changed. */
        if (oldChannel.name !== newChannel.name) cambios.push(`**Nombre:** \`${oldChannel.name}\` \u2192 \`${newChannel.name}\``);
        if (oldChannel.parentId !== newChannel.parentId) cambios.push(`**Categoría:** \`${oldChannel.parent?.name || 'sin categoría'}\` \u2192 \`${newChannel.parent?.name || 'sin categoría'}\``);
        if (oldChannel.nsfw !== newChannel.nsfw) cambios.push(`**NSFW:** ${oldChannel.nsfw ? 'sí' : 'no'} \u2192 ${newChannel.nsfw ? 'sí' : 'no'}`);
        if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) cambios.push(`**Lento:** ${oldChannel.rateLimitPerUser || 0}s \u2192 ${newChannel.rateLimitPerUser || 0}s`);
        if (oldChannel.bitrate !== newChannel.bitrate) cambios.push(`**Bitrate:** ${oldChannel.bitrate} \u2192 ${newChannel.bitrate}`);
        if (oldChannel.userLimit !== newChannel.userLimit) cambios.push(`**Límite de usuarios:** ${oldChannel.userLimit} \u2192 ${newChannel.userLimit}`);
        if (!cambios.length) return;

        /* Returns null when no recent ChannelUpdate entry matches. */
        const entry = await findExecutor(newChannel.guild, {
            type: AuditLogEvent.ChannelUpdate,
            targetId: newChannel.id
        });
        if (!entry) return;

        await sendAudit(newChannel.guild, buildEmbed({
            executor: entry.executor,
            color: COLOR,
            description: `editó ${newChannel.url}\n${cambios.join('\n')}`,
            footer: `ID de Autor: ${entry.executorId} | ID del canal: ${newChannel.id}`
        }));
    }
};
