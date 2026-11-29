/**
 * @file Audit listener for `messageDelete`. Reads the stored copy of the deleted message
 * (content and author) from the database, posts an audit embed to the audit channel, and
 * then removes the stored copy. Partials.Message is not enabled (index.js), so discord.js emits
 * messageDelete only for messages still in its cache: messages deleted after a restart, or evicted
 * from the cache, produce no event at all, even when a stored copy exists.
 * The embed names the message author, not the person who deleted it, because the guild
 * audit log is not queried here. See docs/audit-logs.md.
 */

const { Events } = require('discord.js');
const Message = require('../../models/messageSchema');
const config = require('../../config.json');
const { sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all message audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `messageDelete`.
 */
module.exports = {
    name: Events.MessageDelete,
    // El loader llama execute(message, client). Antes la firma estaba invertida
    // (client, message), asi que message era el client y la funcion volvia
    // siempre en la primera linea sin registrar nada.
    /**
     * Posts the audit embed for a deleted message, then deletes the stored copy.
     *
     * @param {import('discord.js').Message|import('discord.js').PartialMessage} message - The deleted message. Always a cached, full message here, because partials are not enabled.
     * @returns {Promise<void>} Resolves after the audit send and the stored-copy delete. Errors are logged.
     */
    async execute(message) {
        /* Skip DMs, the audit channel, and bot messages. Uncached messages do not reach
           this listener (partials are not enabled), so message.author is always present. */
        if (!message.guild) return;
        if (message.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (message.author?.bot) return;

        try {
            /* The stored copy is the source for text and author. It is used even when
               the event message is cached, because the stored copy has the author and text. */
            const dbMessage = await Message.findOne({ messageID: message.id });
            const authorId = dbMessage?.authorID;
            const content = dbMessage?.content || message.content || '*(contenido no disponible)*';

            /* If the stored author differs from the event's author (or the event has no
               author), try to fetch the member. If that fails, the event's author is kept. */
            let author = message.author;
            if (authorId && authorId !== message.author?.id) {
                author = (await message.guild.members.fetch(authorId).catch(() => null))?.user || author;
            }

            /* The embed is sent before the stored copy is removed. sendAudit does not throw,
               so the stored copy is removed even when the send fails. */
            await sendAudit(message.guild, buildEmbed({
                executor: author,
                color: COLOR,
                description: `**eliminó** un mensaje en ${message.channel?.url || 'un canal'}\n${content}`,
                footer: `ID de Autor: ${author?.id || 'desconocido'} | ID de mensaje: ${message.id}`
            }));

            await Message.deleteOne({ messageID: message.id });
        } catch (err) {
            console.error(`[auditoria] error registrando messageDelete ${message.id}:`, err.message);
        }
    }
};
