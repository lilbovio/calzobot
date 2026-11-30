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
 * sends it to REPORT_CHANNEL_ID from config.json, pinging every role listed in MOD_ROLES, then
 * confirms to the reporter. If the channel is not configured or cannot be fetched, the reporter
 * gets an ephemeral error and nothing is sent.
 * Only the MOD_ROLES roles can be pinged: allowedMentions lists only those roles, so mentions in
 * the reason text do not ping anyone.
 *
 * Database: none.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { EmbedBuilder } = require('discord.js');
const config = require('../../config.json');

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
     * Runs /report: sends the report embed to REPORT_CHANNEL_ID and confirms to the reporter.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The invoking interaction (or the compatibility object in prefix mode).
     * @returns {Promise<void>} Resolves after the confirmation reply is sent, or after the ephemeral error reply when the channel is unavailable.
     * Rejections (a failed send to the report channel) are not caught here; events/interactionCreate.js sends a generic error reply.
     */
    async execute(interaction) {
        const reason = interaction.options.getString('razon');

        /* The channel comes from config.json (REPORT_CHANNEL_ID). It is fetched, so an uncached channel still works.
           A missing ID or a failed fetch gives an ephemeral error instead of a crash. */
        const reportChannel = config.REPORT_CHANNEL_ID
            ? await interaction.client.channels.fetch(config.REPORT_CHANNEL_ID).catch(() => null)
            : null;

        if (!reportChannel || typeof reportChannel.send !== 'function') {
            return interaction.reply({ content: 'Canal de reportes no configurado o no encontrado. Avisa a un administrador.', ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setTitle('📢 Nuevo Reporte')
            .addFields(
                { name: 'Usuario:', value: interaction.user.tag, inline: true },
                { name: 'ID:', value: interaction.user.id, inline: true },
                /* An embed field value is limited to 1024 characters; longer text would make the send fail. */
                { name: 'Razón:', value: reason.length > 1024 ? reason.slice(0, 1021) + '...' : reason }
            )
            .setColor('Red')
            .setTimestamp();

        /* Pings every MOD_ROLES role. allowedMentions limits pings to those roles, so nothing else in the message (including
           the reason text) can ping users, roles or everyone. With no MOD_ROLES configured, the embed is sent without a ping.
           Awaited before the confirmation, so a failed send is not reported as success. The error reaches events/interactionCreate.js. */
        const modRoles = Array.isArray(config.MOD_ROLES) ? config.MOD_ROLES : [];
        const roleMentions = modRoles.map(roleId => `<@&${roleId}>`).join(' ');
        await reportChannel.send({
            content: roleMentions || undefined,
            embeds: [embed],
            allowedMentions: { parse: [], roles: modRoles }
        });
        await interaction.reply({ content: '✅ Reporte enviado correctamente.'});
    }
};
