/**
 * @file /seejail - Shows the current jail status of a user (remaining time, reason, times jailed).
 *
 * Usage: /seejail usuario:<user>
 * Permission: any member holding a role listed in config.MOD_ROLES (checked in code).
 * Reply: ephemeral (visible only to the moderator).
 *
 * Read-only: no database writes and no logging.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Jail = require('../../models/jailSchema');
const config = require('../../config.json');

module.exports = {
    /**
     * Slash command definition: a single required "usuario" user option.
     */
    data: new SlashCommandBuilder()
        .setName('seejail')
        .setDescription('Muestra la información de un usuario en Jail.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario que quieres consultar.')
                .setRequired(true)),

    /**
     * Executes /seejail.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after editing the deferred reply.
     */
    async execute(interaction) {
        /*
         * The deferral happens BEFORE the permission check. The denial branch below calls reply() on a
         * deferred interaction. discord.js 14.27 throws InteractionAlreadyReplied locally (nothing is sent);
         * events/interactionCreate.js catches it and sends a generic ephemeral error via followUp, so
         * non-moderators never see the permission message. In prefix mode, editReply() below edits the
         * user's own message (see utils/interactionCompat.js), which Discord refuses, so it fails there too.
         */
        await interaction.deferReply({ ephemeral: true }); // 🔹 Defer para evitar timeout
        if (!interaction.member.roles.cache.some(role => config.MOD_ROLES.includes(role.id))) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        const user = interaction.options.getUser('usuario');
        const jailData = await Jail.findOne({ userId: user.id, guildId: interaction.guild.id });

        if (!jailData) {
            return interaction.editReply({ content: '✅ Este usuario no está en Jail.' });
        }

        // 🔹 Calcular tiempo restante
        /*
         * If the time is up but the record still exists, the release timer has not run yet (or was lost on restart).
         */
        const msRestantes = jailData.liberacion - Date.now();
        let tiempoFormateado = '';

        if (msRestantes <= 0) {
            tiempoFormateado = 'Ya debería estar libre';
        } else {
            const minutos = Math.floor((msRestantes / (1000 * 60)) % 60);
            const horas = Math.floor((msRestantes / (1000 * 60 * 60)) % 24);
            const dias = Math.floor(msRestantes / (1000 * 60 * 60 * 24));
            tiempoFormateado = `${dias > 0 ? `${dias}d ` : ''}${horas > 0 ? `${horas}h ` : ''}${minutos}m`;
        }

        const embed = new EmbedBuilder()
            .setColor(0xffcc00)
            .setTitle('⛓ Estado de Jail')
            .setDescription(`🔹 **Usuario:** <@${user.id}>
🔹 **Razón:** ${jailData.razon}
⏳ **Tiempo restante:** ${tiempoFormateado}
🔁 **Veces en Jail:** ${jailData.timesJailed}`);

        await interaction.editReply({ embeds: [embed] });
    }
};
