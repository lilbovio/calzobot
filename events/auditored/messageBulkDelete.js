/**
 * @file Audit listener for `messageBulkDelete` (for example a purge). Removes the deleted
 * messages from the stored message copy and posts one summary embed with the count to the
 * audit channel. The executor is not known from this event, so the embed has no author.
 * See docs/audit-logs.md.
 */

const { Events } = require('discord.js');
const Message = require('../../models/messageSchema');
const config = require('../../config.json');
const { sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all message audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `messageBulkDelete`. The loader calls `execute(messages, channel, client)`.
 */
module.exports = {
    name: Events.MessageBulkDelete,
    /**
     * Deletes the stored copies of the messages and posts a summary embed.
     *
     * @param {import('discord.js').Collection<string, import('discord.js').Message>} messages - Deleted messages keyed by ID. Only the keys and the size are used, so partial messages are safe here. Verified in discord.js 14.27 (MessageDeleteBulkAction): with Partials.Message enabled (index.js), uncached messages are included as partial messages, so the collection holds every deleted ID. The event is not emitted when the channel itself is not cached.
     * @param {import('discord.js').TextChannel} channel - The channel where the bulk delete happened.
     * @returns {Promise<void>} Resolves after the summary is sent. Not called for non-guild channels.
     */
    async execute(messages, channel) {
        /* Antes referenciaba oldMessage, que no existe en este ambito: eso era
           un ReferenceError que rompia el handler entero. */
        if (!channel || !channel.guild) return;
        /* Bulk deletes in the audit channel are not reported. */
        if (channel.id === config.AUDITORY_CHANNEL_ID) return;

        /* IDs and count come from the event collection, which holds cached and partial (uncached) messages. */
        const messageIDs = [...messages.keys()];
        const count = messages.size;

        /* Removes the stored copies of all deleted messages. */
        try {
            await Message.deleteMany({ messageID: { $in: messageIDs } });
        } catch (err) {
            console.error(`[auditoria] error limpiando mensajes borrados:`, err.message);
        }

        /* Defensive only: discord.js does not emit this event with an empty collection, so count is never 0 here. */
        if (!count) return;

        await sendAudit(channel.guild, buildEmbed({
            executor: null,
            color: COLOR,
            description: `se borraron **${count}** mensajes de golpe en ${channel.url}`,
            footer: `Mensajes afectados: ${count}`
        }));
    }
};
