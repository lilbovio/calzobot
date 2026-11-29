/**
 * @file Handles the `messageCreate` event for two features: AFK status (clearing it
 * when the author writes, and warning when someone mentions an AFK user) and prefix
 * commands (`<prefix><command> [args]`). Ignores bot messages. This file is separate
 * from events/auditored/messageCreate.js, which also binds to MessageCreate and stores
 * messages for the audit log.
 */

const { Events, EmbedBuilder } = require('discord.js');
const afkService = require('../services/afkService');
const prefixService = require('../services/prefixService');

/**
 * Whole minutes elapsed between a timestamp and now, never negative.
 *
 * @param {string|number|Date} timestamp - Anything accepted by the Date constructor.
 * @returns {number} Minutes since the timestamp, rounded down, minimum 0.
 */
function minutesSince(timestamp) {
    return Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 60000));
}

/**
 * Handles AFK state for one message: if the author is AFK, clears it and replies
 * with a confirmation; then replies once for each mentioned user (not a bot, not the
 * author) who is currently AFK.
 *
 * @param {import('discord.js').Message} message - The incoming message.
 * @returns {Promise<void>} Resolves after the replies are sent. Reply failures are swallowed.
 */
async function handleAfk(message) {
    /* The AFK state is removed on any message from the user, including prefix commands. */
    if (afkService.isAfk(message.author.id)) {
        const data = afkService.get(message.author.id);
        await afkService.clear(message.author.id).catch(() => {});
        const embed = new EmbedBuilder()
            .setColor('Green')
            .setTitle('👋 Estado AFK eliminado')
            .setDescription(`${message.author} volviste. Razón registrada: **${data.reason}**`)
            .setTimestamp();
        await message.reply({ embeds: [embed] }).catch(() => {});
    }

    if (!message.mentions?.users?.size) return;

    for (const [, mentionedUser] of message.mentions.users) {
        /* Bots and self-mentions never trigger the AFK notice. */
        if (mentionedUser.bot || mentionedUser.id === message.author.id) continue;
        if (!afkService.isAfk(mentionedUser.id)) continue;

        const data = afkService.get(mentionedUser.id);
        const embed = new EmbedBuilder()
            .setColor('Yellow')
            .setTitle('⚠️ Usuario AFK')
            .setDescription(`${mentionedUser} está AFK desde hace **${minutesSince(data.timestamp)} minutos**.\n**Razón:** ${data.reason || 'Sin razón'}`)
            .setTimestamp();
        await message.reply({ embeds: [embed] }).catch(() => {});
    }
}

/**
 * Finds which configured prefix a message starts with. Longer prefixes are tried
 * first, so a prefix that is a prefix of another one does not win by accident.
 *
 * @param {string} content - The message text.
 * @param {string|undefined} guildId - Guild ID, or undefined in DMs.
 * @returns {string|null} The matching prefix, or null if none matches.
 */
function findPrefix(content, guildId) {
    /* A guild-specific prefix replaces the defaults: while a guild has its own
       prefix, the default prefixes do not work there. DMs always use the defaults. */
    const prefixes = prefixService.getPrefixes(guildId).sort((a, b) => b.length - a.length);
    return prefixes.find(prefix => content.startsWith(prefix)) || null;
}

/**
 * Event module for `messageCreate`. The loader calls `execute(message, client)`.
 */
module.exports = {
    name: Events.MessageCreate,

    /**
     * Runs AFK handling for every human message, then dispatches prefix commands.
     *
     * Command lookup: the command name is the first whitespace-separated token after
     * the prefix, lowercased. It is matched against `client.commands` keys, then against
     * each command's `aliases` array. The remaining tokens are the arguments.
     *
     * Command call: `executeMessage(message, tokens, client)` is preferred. Otherwise
     * `execute(message, tokens, client)` is used. In practice index.js always sets
     * `executeMessage` (a wrapper is generated for slash-only commands), so the
     * fallback is only reached if that wiring changes.
     *
     * @param {import('discord.js').Message} message - The incoming message.
     * @param {import('discord.js').Client} client - The bot client; `client.commands` is used for lookup.
     * @returns {Promise<void>} Resolves after the command has finished or the message was ignored.
     */
    async execute(message, client) {
        /* Skip bot messages, and messages without text (attachments only). */
        if (!message || !message.author || message.author.bot) return;
        if (!message.content) return;

        try {
            await handleAfk(message);
        } catch (err) {
            /* AFK failures must not stop command processing below. */
            console.error('Error manejando AFK:', err);
        }

        const usedPrefix = findPrefix(message.content, message.guild?.id);
        if (!usedPrefix) return;

        /* Tokens after the prefix, split on whitespace. The first token is the command name. */
        const tokens = message.content.slice(usedPrefix.length).trim().split(/\s+/).filter(Boolean);
        const commandName = (tokens.shift() || '').toLowerCase();
        if (!commandName) return;

        const commands = client?.commands;
        if (!commands) return;

        /* Lookup by name first, then by alias. The alias comparison is case-sensitive
           against the already-lowercased name. */
        const command = commands.get(commandName)
            || commands.find(item => Array.isArray(item.aliases) && item.aliases.includes(commandName));
        if (!command) return;

        try {
            if (typeof command.executeMessage === 'function') {
                await command.executeMessage(message, tokens, client);
            } else if (typeof command.execute === 'function') {
                await command.execute(message, tokens, client);
            } else {
                await message.reply('❌ El comando no está implementado correctamente.').catch(() => {});
            }
        } catch (err) {
            console.error(`❌ Error ejecutando "${commandName}" por prefijo:`, err);
            await message.reply('❌ Ocurrió un error al ejecutar el comando.').catch(() => {});
        }
    }
};
