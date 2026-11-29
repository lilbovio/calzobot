/**
 * @file /seewarns - Lists all warnings stored for a user in this guild as an embed.
 *
 * Usage: /seewarns usuario:<user>
 * Permission: any member holding a role listed in config.MOD_ROLES (checked in code).
 * Reply: the list is public (not ephemeral); the "no warnings" reply is ephemeral.
 *
 * Read-only. The numbers shown (1, 2, ...) are positions in the unsorted query result; /removewarn uses
 * the same numbering.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Warn = require('../../models/warnSchema');
const config = require('../../config.json');

module.exports = {
    /**
     * Slash command definition: a single required "usuario" user option.
     */
    data: new SlashCommandBuilder()
        .setName('seewarns')
        .setDescription('Muestra las advertencias de un usuario.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario del que deseas ver las advertencias.')
                .setRequired(true)),

    /**
     * Executes /seewarns.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying.
     */
    async execute(interaction) {
        const user = interaction.options.getUser('usuario');
        if (!interaction.member.roles.cache.some(role => config.MOD_ROLES.includes(role.id))) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
            }

        // Buscar warns en la base de datos
        /* Unsorted query. Order is whatever MongoDB returns (normally insertion order). */
        const warns = await Warn.find({ userId: user.id, guildId: interaction.guild.id });

        if (!warns.length) {
            return interaction.reply({ content: `✅ ${user} no tiene advertencias.`, ephemeral: true });
        }

        // Construcción del embed
        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setTitle('📌 Warns de ' + user.username)
            .setDescription(`Lista de advertencias para ${user}:`)
            .setThumbnail(user.displayAvatarURL())
            .setFooter({ text: 'Sistema de advertencias', iconURL: interaction.client.user.displayAvatarURL() });

        /*
         * Discord allows at most 25 fields per embed; more warns would make the API call fail (not caught).
         * The "Desconocido" fallback would produce an invalid mention, since moderatorId is required in the schema.
         */
        warns.forEach((warn, index) => {
            embed.addFields({
                name: `🔹 ${index + 1}. ${warn.reason}`,
                value: `👮 **Moderador:** <@${warn.moderatorId || 'Desconocido'}>  
                        📅 **Fecha:** <t:${Math.floor((warn.timestamp || Date.now()) / 1000)}:F>`,
                inline: false
            });
        });

        await interaction.reply({ embeds: [embed] });
    }
};