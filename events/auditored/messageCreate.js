/**
 * @file Storage listener for `messageCreate`, used by the audit log. Saves every human
 * message from a guild (author, channel, full content) to the `Message` collection, so
 * that later deletes and edits can show the original text. Stored copies expire after 14 days
 * through the TTL index in models/messageSchema.js. This file sends nothing to the audit channel.
 * The events/messageCreate.js file handles AFK and prefix commands for the same event.
 * See docs/audit-logs.md.
 */

const { Events } = require('discord.js');
const Message = require('../../models/messageSchema');
const config = require('../../config.json');

/**
 * Event module for `messageCreate`. The loader calls `execute(message, client)`.
 */
module.exports = {
    name: Events.MessageCreate,
    /**
     * Saves the message copy to the database. Expiry is handled by the TTL index, not here.
     *
     * @param {import('discord.js').Message} message - The new message.
     * @returns {Promise<void>} Resolves after the save. Save errors other than duplicate keys are logged and stop the handler.
     */
    async execute(message) {
        /* Only guild messages from humans are stored. Messages in the audit channel are skipped, and so are bot messages. */
        if (!message.guild) return;
        if (message.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (message.author?.bot) return;

        try {
            /* Stores the text as received. createdAt is set by the schema default and drives the 14-day TTL. */
            await Message.create({
                messageID: message.id,
                content: message.content,
                authorID: message.author.id,
                authorTag: message.author.tag,
                channelID: message.channel.id,
                channelName: message.channel.name,
                guildID: message.guild.id
            });
        } catch (err) {
            /* 11000 = mensaje ya guardado (evento repetido), no es un problema.
               Note: messageSchema has no unique index on messageID, so MongoDB will not
               raise 11000 for a repeated message. The check is dead code: if the same event is
               ever delivered twice, a duplicate document is inserted (see docs/audit-logs.md). */
            if (err.code !== 11000 && err.code !== 11001) {
                console.error('[auditoria] no se pudo guardar el mensaje', message.id, err.message);
                return;
            }
        }
    }
};
