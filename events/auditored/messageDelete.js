/**
 * @file Audit listener for `messageDelete`. Reads the stored copy of the deleted message
 * (content and author) from the database, posts an audit embed to the audit channel, and
 * then removes the stored copy. index.js enables Partials.Message, so this also runs for
 * messages that were not in the discord.js cache (partial: no content or author). In that case
 * the stored copy is the only source; if there is none, nothing is posted (see execute).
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
    /* El loader llama execute(message, client). Antes la firma estaba invertida
       (client, message), asi que message era el client y la funcion volvia
       siempre en la primera linea sin registrar nada. */
    /**
     * Posts the audit embed for a deleted message, then deletes the stored copy.
     *
     * @param {import('discord.js').Message|import('discord.js').PartialMessage} message - The deleted message. May be partial (uncached): then content and author are null and only the stored copy can supply them.
     * @returns {Promise<void>} Resolves after the audit send and the stored-copy delete. Errors are logged, never thrown.
     */
    async execute(message) {
        /* Skip DMs and the audit channel. Bot messages are skipped when the author is known;
           a partial message has no author, so the stored copy (bots are never stored) decides. */
        if (!message.guild) return;
        if (message.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (message.author?.bot) return;

        try {
            /* The stored copy is the source for text and author. It is used even when
               the event message is cached, and it is the only source when the message is partial. */
            const dbMessage = await Message.findOne({ messageID: message.id });

            /* A partial message without a stored copy has no author and no text: it is a bot message (never stored),
               a message older than the 14-day retention, or one sent while the bot was offline. Nothing useful can be
               shown, so no entry is posted (this avoids an "unknown author / content not available" entry for every
               deleted bot message after a restart). */
            if (message.partial && !dbMessage) return;

            const authorId = dbMessage?.authorID || message.author?.id || null;
            const content = dbMessage?.content || (message.partial ? null : message.content) || '*(contenido no disponible)*';

            /* If the stored author differs from the event's author (or the event has no
               author), try to fetch the member. If that fails, the event's author is kept. */
            let author = message.author || null;
            if (authorId && authorId !== author?.id) {
                author = (await message.guild.members.fetch(authorId).catch(() => null))?.user || author;
            }

            /* The embed is sent before the stored copy is removed. sendAudit does not throw,
               so the stored copy is removed even when the send fails. */
            await sendAudit(message.guild, buildEmbed({
                executor: author,
                color: COLOR,
                description: `**eliminó** un mensaje en ${message.channel?.url || (message.channelId ? `<#${message.channelId}>` : 'un canal')}\n${content}`,
                footer: `ID de Autor: ${authorId || 'desconocido'} | ID de mensaje: ${message.id}`
            }));

            await Message.deleteOne({ messageID: message.id });
        } catch (err) {
            console.error(`[auditoria] error registrando messageDelete ${message.id}:`, err.message);
        }
    }
};
