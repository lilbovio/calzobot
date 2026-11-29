/**
 * @file /free - Releases a jailed user before their jail timer expires.
 *
 * Usage: /free usuario:<user>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 *
 * Behavior:
 *  - Deletes the user's Jail record (findOneAndDelete) and restores the roles saved in rolesPrevios.
 *  - Sends a DM to the user (failures are ignored) and posts an embed to LOG_CHANNEL_ID.
 *  - Does not touch the in-memory setTimeout created by /jail; that timer later finds no record
 *    and does nothing, unless the user was jailed again in the meantime: then it deletes the new
 *    record and releases the user early.
 *
 * Note: imports SlashCommandBuilder from "@discordjs/builders" (other commands use "discord.js").
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const JailSchema = require('../../models/jailSchema');
const config = require('../../config.json');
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
     * @returns {Promise<void>} Resolves after replying. Errors are not caught here and propagate.
     */
    async execute(interaction) {
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        const user = interaction.options.getUser('usuario');
        const member = interaction.guild.members.cache.get(user.id);
        /*
         * Deletes the Jail record. This happens BEFORE roles are restored, so if the role update fails the
         * record is already gone and the user stays with the jail role. No error handling here.
         */
        const jailData = await JailSchema.findOneAndDelete({ userId: user.id, guildId: interaction.guild.id });

        if (!jailData) {
            return interaction.reply({ content: '❌ Este usuario no está en Jail.', ephemeral: true });
        }

        /*
         * Roles are restored only if the member is in the cache. If not, the record is deleted but the roles
         * are not restored (the user keeps only the jail role). See the docs "Missing / issues" section.
         */
        if (member) {
            /* Replaces the current roles with the snapshot taken by /jail (may include @everyone). */
            await member.roles.set(jailData.rolesPrevios);
            await user.send('🔔 Has sido liberado de Jail antes de tiempo.')
                .catch(() => console.log('No se pudo enviar DM al usuario.'));
        }

        // Embed de liberación
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('✅ Usuario liberado de Jail')
            .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Liberado antes de tiempo.**`)
            .setFooter({ text: 'Acción manual realizada por un moderador.' });

        interaction.reply({ embeds: [embed] });

        const logChannel = interaction.guild.channels.cache.get(config.LOG_CHANNEL_ID);
        if (logChannel) logChannel.send({ embeds: [embed] });
    }
};
