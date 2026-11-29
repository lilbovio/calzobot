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
 * there, then writes AUDITORY_CHANNEL_ID into config.json on disk. The audit code reads the value
 * from its own in-memory copy of config.json (utils/auditHelper.js and events/auditored/*), which
 * this command does not refresh: it edits a separate JSON.parse copy, not the cached require() object.
 * The new channel takes effect only after a restart (verified).
 *
 * Database: none. Only config.json is modified.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { canManageGuild } = require('../../utils/permissions');

/* Absolute path built from __dirname, so the file is found regardless of the working directory. */
const CONFIG_PATH = path.join(__dirname, '..', '..', 'config.json');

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
     * Runs /set_auditory_channel: validates the channel and the bot's permissions, then saves the channel ID to config.json.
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
        /* Checks the bot's own permissions in the target channel. The caller's permissions are not checked. */
        const permisos = channel.permissionsFor(interaction.guild.members.me);
        if (!permisos?.has(['ViewChannel', 'SendMessages'])) {
            return interaction.reply({ content: '❌ No puedo enviar mensajes a ese canal. Revisá mis permisos ahí.', flags: [64] });
        }

        try {
            // Antes usaba '../../config.json', que se resuelve contra el cwd del
            // proceso y no contra este archivo: por eso nunca se guardaba.
            const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
            /* Rewrites the whole config.json with 4-space indentation. The running process keeps its cached copy until restart. */
            config.AUDITORY_CHANNEL_ID = channel.id;
            fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 4), 'utf8');
        } catch (err) {
            console.error('No se pudo actualizar config.json:', err);
            return interaction.reply({ content: '❌ No se pudo cambiar el canal para los logs. Revisá permisos de escritura en el archivo config.json.', flags: [64] });
        }

        return interaction.reply({ content: `🏓 Configuración actualizada. Los registros de auditoría van a ir a ${channel}.`, flags: [64] });
    }
};
