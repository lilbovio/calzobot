/**
 * @file /ping command. Replies with the bot's WebSocket heartbeat latency.
 *
 * Usage: /ping (slash), <prefix>ping, or <prefix>p (prefix; "p" is an alias, see the aliases field).
 * Permissions: none.
 * Database: none.
 *
 * The number shown is client.ws.ping (gateway heartbeat), not the round-trip time of the message.
 */
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    /* Slash definition: no options. */
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Muestra el ping del bot'),
    /**
     * Runs /ping in slash mode: sends a placeholder reply, then edits it with the latency.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction.
     * @param {import('discord.js').Client} client The bot client, passed in by events/interactionCreate.js. Used for client.ws.ping.
     * @returns {Promise<void>} Resolves after the reply has been edited.
     * @throws {Error} If the initial reply or the edit fails.
     */
    async execute(interaction, client) {
        /* "sent" is not used afterwards. fetchReply only makes the call return the message. */
        const sent = await interaction.reply({ content: 'Pinging...', fetchReply: true });
        await interaction.editReply(`Pong! 🏓 ${client.ws.ping}ms`);
    },
    /**
     * Runs /ping in prefix mode. This module defines its own executeMessage, so it does not go
     * through the compatibility layer used by the other commands.
     *
     * @param {import('discord.js').Message} message The triggering message.
     * @param {string[]} args Tokens after the command name. Not used.
     * @param {import('discord.js').Client} client The bot client.
     * @returns {Promise<void>} Resolves after the message has been edited.
     * @throws {Error} If sending or editing the message fails.
     */
    async executeMessage(message, args, client) {
        const m = await message.channel.send('Pinging...');
        await m.edit(`Pong! 🏓 ${client.ws.ping}ms`);
    },
    /* Extra prefix trigger matched by events/messageCreate.js. Has no effect on the slash command. */
    aliases: ['p']
};
