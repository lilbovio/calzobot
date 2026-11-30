/**
 * @file /seejail - Shows the current jail status of a user (remaining time, reason, times jailed).
 *
 * Usage: /seejail usuario:<user>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 * Reply: ephemeral (visible only to the moderator).
 *
 * Read-only: no database writes and no logging.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Jail = require('../../models/jailSchema');
const { isStaff } = require('../../utils/permissions');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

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
         * The check runs BEFORE deferReply. A denied member gets a normal ephemeral reply; calling reply() after a
         * deferral throws InteractionAlreadyReplied in discord.js 14.27.
         */
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /* Checked before deferReply, so a database outage gets a plain ephemeral reply. */
        if (!isDbReady()) {
            return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
        }

        /*
         * In prefix mode, editReply() below still edits the user's own message (see utils/interactionCompat.js),
         * which Discord refuses, so authorized prefix use still fails (H7, not fixed).
         */
        await interaction.deferReply({ ephemeral: true }); // 🔹 Defer para evitar timeout

        const user = interaction.options.getUser('usuario');
        const jailData = await Jail.findOne({ userId: user.id, guildId: interaction.guild.id });

        if (!jailData) {
            return interaction.editReply({ content: '✅ Este usuario no está en Jail.' });
        }

        // 🔹 Calcular tiempo restante
        /*
         * If the time is up but the record still exists, the scheduler has not run yet (it checks once a minute) or the release failed and is being retried.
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
