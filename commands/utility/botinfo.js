/**
 * @file /botinfo command. Shows the bot's WebSocket ping, the command prefix, the owner
 * mention and a link button to the hosting provider's Discord server.
 *
 * Usage: /botinfo (slash). The prefix form <prefix>botinfo also works through the compatibility layer.
 *
 * Permissions: none.
 * Database: none. config.json (PREFIX, OWNER_ID) is read when the module loads.
 */
const { SlashCommandBuilder, EmbedBuilder, ButtonBuilder, ActionRowBuilder } = require('discord.js');
const config = require('../../config.json');

module.exports = {
    /* Slash definition: no options. */
    data: new SlashCommandBuilder()
        .setName('botinfo')
        .setDescription('Muestra información sobre el bot.'),

    /**
     * Runs /botinfo: builds the info embed and sends it with a link button.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The invoking interaction (or the compatibility object in prefix mode).
     * @returns {Promise<void>} Resolves after the reply is sent.
     * @throws {Error} If the reply fails. Not caught here.
     */
    async execute(interaction) {
        /* Gateway heartbeat latency reported by discord.js, in milliseconds. */
        const ping = interaction.client.ws.ping;
        /* Global prefix from config.json only. Per-guild prefixes set with the moderation setprefix command are not shown. */
        const prefix = config.PREFIX || '/';
        /* If OWNER_ID is missing, the fallback text is wrapped in a user mention, which Discord renders as an invalid mention. */
        const creator = config.OWNER_ID || 'Desconocido';

        const embed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle('🤖 Información del Bot')
            .addFields(
                { name: '📶 Ping', value: `${ping}ms`, inline: true },
                { name: '📌 Prefijo', value: prefix, inline: true },
                { name: '👤 Creador', value: `<@${creator}>`, inline: true }
            )
            .setFooter({ text: 'Hosteado con AerioHost!🛡' });

        const button = new ButtonBuilder()
            .setLabel('Ir al Host')
            /* 5 is ButtonStyle.Link: opens the URL and does not send an interaction back to the bot. */
            .setStyle(5)
            .setURL('https://discord.gg/aeriohost');

        const row = new ActionRowBuilder().addComponents(button);

        await interaction.reply({ embeds: [embed], components: [row] });
    }
};
