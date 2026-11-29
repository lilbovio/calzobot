/**
 * @file /unlock - Re-allows sending messages in the current channel for @everyone.
 *
 * Usage: /unlock (no options)
 * Permission: any member holding a role listed in config.MOD_ROLES (checked in code). Default member
 *             permission is Discord "Manage Channels".
 *
 * Behavior: sets SendMessages = true on the @everyone overwrite of this channel. This is an explicit
 *           allow, not a removal of the overwrite, so it can differ from the channel's original state
 *           (for example it overrides a category-level deny in a read-only channel).
 *           Nothing is stored in the database and nothing is logged.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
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
        if (!interaction.member.roles.cache.some(role => config.MOD_ROLES.includes(role.id))) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /* Sets an explicit allow instead of clearing the overwrite. See the header. */
        await interaction.channel.permissionOverwrites.edit(interaction.guild.id, { SendMessages: true });
        await interaction.reply('🔓 Canal desbloqueado.');
    }
};

