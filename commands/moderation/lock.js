/**
 * @file /lock - Blocks sending messages in the current channel for the configured lock role (or @everyone).
 *
 * Usage: /lock (no options)
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff). Default member
 *             permission is Discord "Manage Channels".
 *
 * Behavior: sets a permission overwrite on this channel for config.LOCK_ROLE_ID (falling back to @everyone, whose ID
 *           equals the guild ID, when unset) with SendMessages = false. Nothing is stored in the database and nothing
 *           is logged. Roles with an explicit SendMessages allow overwrite on this channel (moderator roles included)
 *           still talk: Discord applies role overwrites after the @everyone overwrite. Administrators too.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { isStaff } = require('../../utils/permissions');
const config = require('../../config.json');

module.exports = {
    /**
     * Slash command definition: no options; default member permission is Manage Channels.
     */
    data: new SlashCommandBuilder()
        .setName('lock')
        .setDescription('🔒 Bloquea el canal actual.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    /**
     * Executes /lock.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after the overwrite is applied and the reply is sent.
     * @throws {Error} Not caught: fails on threads (no permissionOverwrites) or missing bot permissions.
     */
    async execute(interaction) {
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /*
         * Overwrite is per channel and persists until /unlock. edit() merges into the target role's overwrite:
         * only the previous SendMessages state is lost (not saved); the other bits are kept.
         */
        const targetId = config.LOCK_ROLE_ID || interaction.guild.id;
        await interaction.channel.permissionOverwrites.edit(targetId, { SendMessages: false });
        await interaction.reply('🔒 Canal bloqueado.');
    }
};
