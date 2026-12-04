/**
 * @file /unlock - Clears the SendMessages overwrite in the current channel for the configured lock role (or @everyone).
 *
 * Usage: /unlock (no options)
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff). Default member
 *             permission is Discord "Manage Channels".
 *
 * Behavior: sets SendMessages = null on the overwrite of config.LOCK_ROLE_ID (falling back to @everyone, whose ID
 *           equals the guild ID, when unset) so the channel inherits its SendMessages permission from the category or
 *           server defaults instead of forcing an explicit allow. Nothing is stored in the database and nothing is
 *           logged.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { isStaff } = require('../../utils/permissions');
const config = require('../../config.json');

module.exports = {
    /**
     * Slash command definition: no options; default member permission is Manage Channels.
     */
    data: new SlashCommandBuilder()
        .setName('unlock')
        .setDescription('🔓 Desbloquea el canal actual.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    /**
     * Executes /unlock.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after the overwrite is applied and the reply is sent.
     * @throws {Error} Not caught: fails on threads or missing bot permissions.
     */
    async execute(interaction) {
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /* Clears SendMessages so the target role inherits from the category/server instead of forcing an allow. */
        const targetId = config.LOCK_ROLE_ID || interaction.guild.id;
        await interaction.channel.permissionOverwrites.edit(targetId, { SendMessages: null });
        await interaction.reply('🔓 Canal desbloqueado.');
    }
};

