/**
 * @file /say command. Staff only: makes the bot post a plain text message in a chosen channel.
 *
 * Usage:
 *   /say canal:<channel> mensaje:<text>
 *   <prefix>say canal:<channel> mensaje:<text>
 *
 * Permissions: staff, meaning the owner or a role listed in MOD_ROLES in config.json (isStaff).
 * This is checked in code only: the command has no default member permissions, so Discord
 * shows it to every member.
 * The bot also needs permission to send messages in the target channel.
 *
 * Behavior: checks the caller's roles, checks that the bot can send in the channel, sends the
 * text exactly as typed, and replies ephemerally. Nothing is stored and no audit entry is written.
 * Mentions are limited by the caller's permissions: only a caller with Mention Everyone can ping
 * @everyone, @here and roles through the bot (see allowedMentions in execute).
 *
 * Database: none.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const { isStaff } = require('../../utils/permissions');

module.exports = {
    /* Slash definition: required channel option "canal" and required string option "mensaje". */
    data: new SlashCommandBuilder()
        .setName('say')
        .setDescription('Envia un mensaje en un canal especifico.')
        .addChannelOption(option =>
            option.setName("canal")
                .setDescription("Canal donde se enviara el mensaje.")
                .setRequired(true)
        )
        .addStringOption(option =>
            option.setName("mensaje")
                .setDescription("Mensaje o texto que se enviara en el canal especifico.")
                .setRequired(true)
        ),

    /**
     * Runs /say: validates the caller and the target channel, then sends the message.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object in prefix mode.
     * @returns {Promise<void>} Resolves after the confirmation reply. Rejections (for example a failed send) are not caught here; events/interactionCreate.js sends a generic error reply.
     * @throws {TypeError} In prefix mode, if the channel is not in the cache: the placeholder object has no isSendable method.
     */
    /**
    * @param {import('discord.js').CommandInteraction} interaction
    */
    async execute(interaction) {
        const mensaje = interaction.options.getString("mensaje");
        const targetChannel = interaction.options.getChannel("canal");
        /* interaction.member is null in DMs. isStaff() returns false for a missing member, so the denial reply is sent there. */
        const member = interaction.member;

        if (!isStaff(interaction)) {
            return interaction.reply({
                content: "Solo un miembro del staff puede usar este botón!\n||Si eres parte del staff y no puedes usarlo, alerta a un administrador!||",
                flags: MessageFlags.Ephemeral
            });
        }

        /* Also rejects channels where the bot cannot send. In prefix mode a channel that is not cached is a plain object without isSendable, so this line throws. */
        if (!targetChannel.isSendable()) {
            return interaction.reply({
                content: "No puedo enviar mensajes en ese canal",
                flags: MessageFlags.Ephemeral
            });
        }

        /* Only a caller with Mention Everyone may ping @everyone, @here and roles through the bot. Everyone else gets users only,
           so a staff member without that permission cannot ping the whole server with this command. */
        const canMentionEveryone = typeof member.permissions?.has === 'function'
            && member.permissions.has(PermissionFlagsBits.MentionEveryone);
        const allowedMentions = canMentionEveryone
            ? { parse: ['users', 'roles', 'everyone'] }
            : { parse: ['users'] };

        /* Awaited before the confirmation, so a failed send is not reported as success. The error reaches events/interactionCreate.js. */
        await targetChannel.send({ content: mensaje, allowedMentions });

        await interaction.reply({ content: "Mensaje enviado en " + targetChannel.toString(), flags: MessageFlags.Ephemeral });
    }
};
