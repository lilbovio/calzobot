/**
 * @file /set_auditory_channel command. Chooses the text channel where audit logs are posted.
 *
 * Usage: /set_auditory_channel canal:<text channel>.
 * The prefix form also works through the compatibility layer, but only for channels in the bot's cache.
 *
 * Permissions: Manage Server (canManageGuild). Default member permissions are set to Manage Server, and execute()
 * checks it again because server admins can change default member permissions in Discord's integration settings. The bot needs ViewChannel and SendMessages
 * in the chosen channel.
 *
 * Behavior: checks the channel type (text only, set in the option), checks the bot's permissions
 * there, then saves AUDITORY_CHANNEL_ID with updateConfig() (utils/configStore.js). That writes the
 * GuildSettings document in MongoDB and applies the value to the cached config object, so the audit code
 * (utils/auditHelper.js and events/auditored/*) uses the new channel at once, without a restart.
 *
 * Database: GuildSettings (through services/settingsService.js), with an activity-log entry in SettingsChange.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { canManageGuild } = require('../../utils/permissions');
const { updateConfig } = require('../../utils/configStore');

module.exports = {
    /* Slash definition: one required channel option "canal", limited to text channels. */
    data: new SlashCommandBuilder()
        .setName('set_auditory_channel')
        .setDescription('Establece el canal en el que se enviaran los registros de auditoria.')
        .addChannelOption(option =>
            option.setName("canal")
                .setDescription("Canal donde se enviaran los registros de auditoria")
                .addChannelTypes(ChannelType.GuildText)
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    /**
     * Runs /set_auditory_channel: validates the channel and the bot's permissions, then saves the channel ID in MongoDB (GuildSettings).
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object in prefix mode.
     * @returns {Promise<void>} Resolves after the reply is sent.
     * @throws none. Write errors are logged and answered with an ephemeral message.
     */
    async execute(interaction) {
        /* Server configuration needs Manage Server (or the owner). Checked here as well as by Discord (and by the prefix guard in utils/interactionCompat.js), because server admins can change default member permissions. */
        if (!canManageGuild(interaction)) {
            return interaction.reply({ content: '❌ No tienes permisos para usar este comando.', flags: [64] });
        }

        /* Guard: the permission check below needs a guild. */
        if (!interaction.inGuild()) {
            return interaction.reply({ content: '❌ Este comando solo se puede usar en un servidor.', flags: [64] });
        }

        const channel = interaction.options.getChannel("canal");
        /* addChannelTypes only restricts the slash picker. In prefix mode the option can be a role, a voice channel or an
           uncached placeholder without a type or permissionsFor(), so it is checked here before anything is saved. */
        if (!channel || channel.type !== ChannelType.GuildText || typeof channel.permissionsFor !== 'function') {
            return interaction.reply({ content: '❌ Tenés que indicar un canal de texto de este servidor.', flags: [64] });
        }
        /* Checks the bot's own permissions in the target channel. The caller's permissions are not checked. */
        const permisos = channel.permissionsFor(interaction.guild.members.me);
        if (!permisos?.has(['ViewChannel', 'SendMessages'])) {
            return interaction.reply({ content: '❌ No puedo enviar mensajes a ese canal. Revisá mis permisos ahí.', flags: [64] });
        }

        try {
            /* Saves to MongoDB and to the cached config object, so the change applies immediately. Fails at once while the database is down. */
            await updateConfig({ AUDITORY_CHANNEL_ID: channel.id }, { actorId: interaction.user.id, actorTag: interaction.user.tag, source: 'command' });
        } catch (err) {
            console.error('No se pudo guardar AUDITORY_CHANNEL_ID en MongoDB:', err);
            return interaction.reply({ content: '❌ No se pudo cambiar el canal para los logs. Revisá la conexión con la base de datos e intentá de nuevo.', flags: [64] });
        }

        return interaction.reply({ content: `🏓 Configuración actualizada. Los registros de auditoría van a ir a ${channel}.`, flags: [64] });
    }
};
