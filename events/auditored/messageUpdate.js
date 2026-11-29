/**
 * @file Audit listener for `messageUpdate`. Compares the text before and after an edit and
 * posts both versions to the audit channel. The "before" text comes from the stored copy
 * (falling back to the cached old message), and the stored copy is then updated to the
 * new text. Edits that do not change the text (embeds, pins, reactions) are ignored.
 * See docs/audit-logs.md.
 */

const { Events } = require('discord.js');
const Message = require('../../models/messageSchema');
const config = require('../../config.json');
const { sendAudit, buildEmbed } = require('../../utils/auditHelper');

/* Color used for all message audit embeds. */
const COLOR = 0x1f99e3;

/**
 * Event module for `messageUpdate`.
 */
module.exports = {
    name: Events.MessageUpdate,
    /**
     * Posts the before/after text of a message edit and updates the stored copy.
     *
     * @param {import('discord.js').Message|import('discord.js').PartialMessage} oldMessage - The message before the edit. Without Partials.Message, discord.js emits messageUpdate only for cached messages, so this is always the cached copy (never partial).
     * @param {import('discord.js').Message} newMessage - The message after the edit.
     * @returns {Promise<void>} Resolves after the audit send and the stored-copy update. Errors are logged.
     */
    async execute(oldMessage, newMessage) {
        if (!oldMessage.guild) return;
        if (oldMessage.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (oldMessage.author?.bot) return;
        // Discord dispara esto tambien porpins, embeds y reacciones.
        /* Ignores edits where the text did not change. Uncached messages never reach this
           listener (partials are not enabled), so both contents are real strings. */
        if (oldMessage.content === newMessage.content) return;

        try {
            /* "Before" text: the stored copy first (it survives restarts), then the
               cached old message, then a placeholder. */
            const dbMessage = await Message.findOne({ messageID: oldMessage.id });
            const authorId = dbMessage?.authorID || oldMessage.author?.id;
            const before = dbMessage?.content || oldMessage.content || '*(contenido no disponible)*';

            /* If the author is not the cached author, fetch the member. If that fails,
               the cached author is kept. */
            let author = oldMessage.author;
            if (authorId && authorId !== author?.id) {
                author = (await oldMessage.guild.members.fetch(authorId).catch(() => null))?.user || author;
            }

            await sendAudit(oldMessage.guild, buildEmbed({
                executor: author,
                color: COLOR,
                description: `**editó** un mensaje en ${oldMessage.channel?.url || 'un canal'}\n\u2016 **Antes:** ${before}\n\u2016 **Después:** ${newMessage.content}`,
                footer: `ID de Autor: ${author?.id || 'desconocido'} | ID de mensaje: ${oldMessage.id}`
            }));

            /* Keeps the stored copy at the latest text, so a later delete shows the edited text. */
            await Message.updateOne({ messageID: oldMessage.id }, { $set: { content: newMessage.content } });
        } catch (err) {
            console.error(`[auditoria] error registrando messageUpdate ${oldMessage.id}:`, err.message);
        }
    }
};
