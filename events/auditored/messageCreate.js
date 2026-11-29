/**
 * @file Storage listener for `messageCreate`, used by the audit log. Saves every human
 * message from a guild (author, channel, full content) to the `Message` collection, so
 * that later deletes and edits can show the original text. Also trims the collection to
 * MAX_DOCS by deleting the oldest documents. This file sends nothing to the audit channel.
 * The events/messageCreate.js file handles AFK and prefix commands for the same event.
 * See docs/audit-logs.md.
 */

const { Events } = require('discord.js');
const Message = require('../../models/messageSchema');
const config = require('../../config.json');

// El schema guarda el contenido de todos los mensajes para poder reconstruir
// borrados y ediciones. Sin indice ni limite la coleccion crece sin control.
const MAX_DOCS = 50000;

/**
 * Event module for `messageCreate`. The loader calls `execute(message, client)`.
 */
module.exports = {
    name: Events.MessageCreate,
    /**
     * Saves the message to the database and, about 2% of the time, trims the collection.
     *
     * @param {import('discord.js').Message} message - The new message.
     * @returns {Promise<void>} Resolves after the save (and the optional trim). Save errors other than duplicate keys are logged and stop the handler.
     */
    async execute(message) {
        /* Only guild messages from humans are stored. Messages in the audit channel are skipped, and so are bot messages. */
        if (!message.guild) return;
        if (message.channelId === config.AUDITORY_CHANNEL_ID) return;
        if (message.author?.bot) return;

        try {
            /* Stores the text as received. There is no expiry; only the size cap below removes documents. */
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
            // 11000 = mensaje ya guardado (evento repetido), no es un problema.
            /* Note: messageSchema has no unique index on messageID, so MongoDB will not
               raise 11000 for a repeated message. The check is dead code: if the same event is
               ever delivered twice, a duplicate document is inserted (see docs/audit-logs.md). */
            if (err.code !== 11000 && err.code !== 11001) {
                console.error('[auditoria] no se pudo guardar el mensaje', message.id, err.message);
                return;
            }
        }

        /* Size cap. About 2% of messages trigger a count check, so the cap is approximate.
           When over MAX_DOCS, the oldest documents (by _id, i.e. insertion order) are deleted.
           This block is outside the try above. Its errors are awaited, so they reject the listener's promise,
           which discord.js (captureRejections) re-emits as the client 'error' event (events/errorCreate.js). */
        if (Math.random() < 0.02) {
            const total = await Message.estimatedDocumentCount();
            if (total > MAX_DOCS) {
                const sobra = total - MAX_DOCS;
                const viejos = await Message.find({}, { messageID: 1 }).sort({ _id: 1 }).limit(sobra).select('_id');
                await Message.deleteMany({ _id: { $in: viejos.map(d => d._id) } });
                console.log(`[auditoria] poda: ${sobra} mensajes antiguos (total ${total})`);
            }
        }
    }
};
