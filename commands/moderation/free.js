/**
 * @file /free - Releases a jailed user before their jail time expires.
 *
 * Usage: /free usuario:<user>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 *
 * Behavior:
 *  - Reads the user's Jail record and releases them through services/moderationScheduler.js releaseJail(),
 *    the same routine the scheduler uses. That routine restores the roles, deletes the record only after the
 *    restore succeeds, DMs the user and posts to LOG_CHANNEL_ID.
 *  - If the member has left the guild, the record is removed and nothing is restored.
 *  - If the roles cannot be restored, the record is kept and the moderator is told to check the bot's role position.
 *
 * Note: imports SlashCommandBuilder from "@discordjs/builders" (other commands use "discord.js").
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const JailSchema = require('../../models/jailSchema');
const scheduler = require('../../services/moderationScheduler');
const { isStaff } = require('../../utils/permissions');

module.exports = {
    /**
     * Slash command definition: name, description and a required "usuario" user option.
     */
    data: new SlashCommandBuilder()
        .setName('free')
        .setDescription('Libera a un usuario antes de tiempo.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario a liberar')
                .setRequired(true)),

    /**
     * Executes /free.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying. Errors from the database or Discord propagate.
     */
    async execute(interaction) {
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        const user = interaction.options.getUser('usuario');
        const record = await JailSchema.findOne({ userId: user.id, guildId: interaction.guild.id });

        if (!record) {
            return interaction.reply({ content: '❌ Este usuario no está en Jail.', ephemeral: true });
        }

        const result = await scheduler.releaseJail(interaction.guild, record, { reason: 'manual' });

        if (result === 'failed') {
            return interaction.reply({
                content: '❌ No pude restaurar los roles del usuario. Revisa que el rol del bot esté por encima de los roles del usuario. El usuario sigue en Jail.',
                ephemeral: true
            });
        }

        if (result === 'left') {
            return interaction.reply({
                content: '⚠️ El usuario ya no está en el servidor. Se eliminó su registro de Jail.',
                ephemeral: true
            });
        }

        // Embed de liberación
        /* Same wording as the log embed that releaseJail() posts to LOG_CHANNEL_ID. */
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('✅ Usuario liberado de Jail')
            .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Liberado antes de tiempo.**`)
            .setFooter({ text: 'Acción manual realizada por un moderador.' });

        interaction.reply({ embeds: [embed] }).catch(console.error);
    }
};
