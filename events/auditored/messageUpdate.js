/**
 * @file Audit listener for `messageUpdate`. Compares the text before and after an edit and
 * posts both versions to the audit channel. The "before" text comes from the stored copy
 * (falling back to the cached old message), and the stored copy is then updated to the
 * new text. Edits that do not change the text (embeds, pins, reactions) are ignored.
 * index.js enables Partials.Message, so either message may be partial: the new one is fetched,
 * and for a partial old one the stored copy is the "before" text. When there is no stored copy for a
 * partial old message, the "before" text is unknown and nothing is posted.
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
     * @param {import('discord.js').Message|import('discord.js').PartialMessage} oldMessage - The message before the edit. May be partial (uncached): then content and author are null and the stored copy gives the "before" text.
     * @param {import('discord.js').Message|import('discord.js').PartialMessage} newMessage - The message after the edit. May be partial; it is fetched when so.
     * @returns {Promise<void>} Resolves after the audit send and the stored-copy update. Errors are logged, never thrown.
     */
    async execute(oldMessage, newMessage) {
        /* Cheap checks first: guildId and channelId are set even on partial messages, so DMs and the audit
           channel are skipped before any fetch. */
        if (!newMessage.guildId) return;
        if (newMessage.channelId === config.AUDITORY_CHANNEL_ID) return;

        /* The new message is fetched when partial. In discord.js 14.27 an uncached message is patched with
           the update payload, so this is rare. If the fetch fails, the listener gives up quietly. */
        let current = newMessage;
        if (current.partial) {
            current = await current.fetch().catch(() => null);
            if (!current) return;
        }
        if (!current.guild) return;
        if (current.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (current.author?.bot) return;

        try {
            /* The stored copy holds the text before the edit (used when the old message is partial). */
            const dbMessage = await Message.findOne({ messageID: current.id });

            /* "Before" text: the stored copy when the old message is partial, otherwise the cached
               old content. null means it is unknown. */
            const before = oldMessage.partial ? (dbMessage?.content ?? null) : oldMessage.content;

            /* An unknown "before" (partial old message and no stored copy: older than the 14-day retention, or sent
               while the bot was offline) is skipped. Discord also sends updates for embed resolution, which cannot be
               told apart from a text edit without the old text, so reporting them would only add noise. */
            if (before === null || before === undefined) return;

            /* Ignores edits where the text did not change (embed resolution, pins, reactions). */
            if (before === current.content) return;

            const authorId = dbMessage?.authorID || oldMessage.author?.id || current.author?.id || null;
            const beforeText = before || '*(contenido no disponible)*';

            /* If the author is not the cached author, fetch the member. If that fails,
               the cached author is kept. */
            let author = oldMessage.author || current.author || null;
            if (authorId && authorId !== author?.id) {
                author = (await current.guild.members.fetch(authorId).catch(() => null))?.user || author;
            }

            await sendAudit(current.guild, buildEmbed({
                executor: author,
                color: COLOR,
                description: `**editó** un mensaje en ${current.channel?.url || (current.channelId ? `<#${current.channelId}>` : 'un canal')}\n\u2016 **Antes:** ${beforeText}\n\u2016 **Después:** ${current.content ?? '*(contenido no disponible)*'}`,
                footer: `ID de Autor: ${authorId || 'desconocido'} | ID de mensaje: ${current.id}`
            }));

            /* Runs only after a successful send. Keeps the stored copy at the latest text, so a later delete shows the edited text. */
            if (typeof current.content === 'string') {
                await Message.updateOne({ messageID: current.id }, { $set: { content: current.content } });
            }
        } catch (err) {
            console.error(`[auditoria] error registrando messageUpdate ${current.id}:`, err.message);
        }
    }
};
