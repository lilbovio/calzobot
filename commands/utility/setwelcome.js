/**
 * @file /setwelcome command. Creates or replaces the welcome configuration for the current guild.
 *
 * Usage:
 *   /setwelcome canal:<channel ID> mensaje:<text> [imagen:<true|false>]
 *   <prefix>setwelcome canal:<channel ID> mensaje:<text> imagen:true
 *
 * Options:
 *   canal    (required) Channel ID typed as text. Not a channel picker. Not validated.
 *   mensaje  (required) Welcome text. {usuario} is replaced with a mention of the new member.
 *   imagen   (optional) If true, the new member's avatar is used as the embed thumbnail.
 *
 * Permissions: Manage Server (canManageGuild). Default member permissions are set to Manage Server, and execute()
 * checks it again because server admins can change default member permissions in Discord's integration settings.
 *
 * Database: upserts one document per guild in the Welcome collection (models/welcomeSchema.js).
 * Consumer: events/guildMemberAdd.js reads that document when a member joins and posts the embed.
 *
 * There is no command to disable or delete the welcome message.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const Welcome = require('../../models/welcomeSchema');
const { canManageGuild } = require('../../utils/permissions');

module.exports = {
    /* Slash definition: required string options "canal" and "mensaje", optional boolean "imagen". */
    data: new SlashCommandBuilder()
        .setName('setwelcome')
        .setDescription('📢 Configura el mensaje de bienvenida.')
        .addStringOption(option =>
            option.setName('canal')
                .setDescription('ID del canal donde se enviará la bienvenida.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('mensaje')
                .setDescription('Texto del mensaje de bienvenida. Usa {usuario} para mencionar al nuevo miembro.')
                .setRequired(true))
        .addBooleanOption(option =>
            option.setName('imagen')
                .setDescription('¿Incluir una imagen en la bienvenida?'))
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

    /**
     * Runs /setwelcome: saves the welcome configuration for the guild and confirms.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The invoking interaction (or the compatibility object in prefix mode).
     * @returns {Promise<void>} Resolves after the confirmation reply is sent.
     * @throws {Error} If the database write fails. The caller sends a generic error reply.
     */
    async execute(interaction) {
        /* Server configuration needs Manage Server (or the owner). Checked here as well as by Discord (and by the prefix guard in utils/interactionCompat.js), because server admins can change default member permissions. */
        if (!canManageGuild(interaction)) {
            return interaction.reply({ content: '❌ No tienes permisos para usar este comando.', flags: [64] });
        }

        /* Stored as typed. Nothing checks that the ID is a real text channel or that the bot can post there. */
        const channelID = interaction.options.getString('canal');
        const messageText = interaction.options.getString('mensaje');
        const includeImage = interaction.options.getBoolean('imagen');

        /* Upsert keyed by guildId, so each guild has one document. channelId and message are always overwritten.
           When imagen is omitted, getBoolean() returns null (not undefined), both in discord.js and in the prefix layer. Mongoose 8 keeps null in the update ($set: { image: null }), so the stored flag is reset and the thumbnail is turned off. Verified with mongoose 8.24.4. */
        await Welcome.findOneAndUpdate(
            { guildId: interaction.guild.id },
            { channelId: channelID, message: messageText, image: includeImage },
            { upsert: true, new: true }
        );

        await interaction.reply(`✅ Mensaje de bienvenida configurado correctamente.`);
    }
};

