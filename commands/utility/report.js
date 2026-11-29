/**
 * @file /report command. Lets any member send a report to a staff channel.
 *
 * Usage:
 *   /report razon:<text>          (slash; option required)
 *   <prefix>report razon:<text>   (prefix; the trailing text is taken as the reason)
 *
 * Permissions: none. Any member can file a report. The confirmation is a public reply
 * (the ephemeral flag is not set).
 *
 * Behavior: builds an embed with the reporter's tag, the reporter's user ID and the reason,
 * sends it to a hardcoded report channel with a mention of a hardcoded staff user, then
 * confirms to the reporter.
 *
 * Database: none. REPORT_CHANNEL_ID in config.json is not read by this file.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { EmbedBuilder } = require('discord.js');

module.exports = {
    /* Slash definition: one required string option "razon". */
    data: new SlashCommandBuilder()
        .setName('report')
        .setDescription('Reporta un problema o usuario.')
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón del reporte')
                .setRequired(true)),
    /**
     * Runs /report: sends the report embed to the report channel and confirms to the reporter.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The invoking interaction (or the compatibility object in prefix mode).
     * @returns {Promise<void>} Resolves after the confirmation reply is sent.
     * @throws {TypeError} If used outside a guild, because interaction.guild is null (no guard is present).
     */
    async execute(interaction) {
        const reason = interaction.options.getString('razon');
        /* Channel is looked up in the cache only. If it is not cached, the command replies that the channel was not found. */
        const reportChannel = interaction.guild.channels.cache.get('1347852565542469694');

        if (!reportChannel) return interaction.reply({ content: 'Canal de reportes no encontrado.', ephemeral: true });

        const embed = new EmbedBuilder()
            .setTitle('📢 Nuevo Reporte')
            .addFields(
                { name: 'Usuario:', value: interaction.user.tag, inline: true },
                { name: 'ID:', value: interaction.user.id, inline: true },
                { name: 'Razón:', value: reason }
            )
            .setColor('Red')
            .setTimestamp();

        /* The channel ID and the mentioned user ID are hardcoded. The channel ID differs from REPORT_CHANNEL_ID in config.json, which this file never reads.
           Awaited before the confirmation, so a failed send is not reported as success. The error reaches events/interactionCreate.js. */
        await reportChannel.send({ content: `<@848838967620403200>`, embeds: [embed] });
        await interaction.reply({ content: '✅ Reporte enviado correctamente.'});
    }
};
