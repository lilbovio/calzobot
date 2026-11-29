/**
 * @file /afk command. Marks the invoking user as AFK with an optional reason.
 *
 * Usage:
 *   /afk [razon]           (slash; option "razon" is optional, max 300 characters)
 *   <prefix>afk [reason]   (prefix; the trailing text is taken as the reason)
 *
 * Permissions: none. Any member can use it.
 *
 * Behavior: saves the AFK state through services/afkService.js (reason and current time)
 * and replies with an embed. events/messageCreate.js removes the state the next time the
 * same user sends a message. While the state exists, mentions of the user get a warning
 * with the elapsed minutes and the reason.
 *
 * Database: upserts one document in the AFK collection (see models/afkSchema.js).
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const afkService = require('../../services/afkService');

module.exports = {
    /* Slash definition: one optional string option "razon", max 300 characters. */
    data: new SlashCommandBuilder()
        .setName('afk')
        .setDescription('Ponerse en estado AFK.')
        .addStringOption(option => option
            .setName('razon')
            .setDescription('Razón de por qué estás AFK.')
            .setMaxLength(300)
            .setRequired(false)),

    /**
     * Runs /afk: stores the AFK state and replies with a confirmation embed.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object built by utils/interactionCompat.js for prefix use.
     * @returns {Promise<import('discord.js').InteractionResponse|import('discord.js').Message>} The reply that was sent.
     * @throws {Error} If the database write fails. The caller (events/interactionCreate.js or the prefix handler) sends a generic error reply.
     */
    async execute(interaction) {
        /* An empty value falls back to the default reason. The slice is a safeguard for prefix use: the compatibility layer does not enforce setMaxLength. */
        const reason = (interaction.options.getString('razon') || 'Sin razón').slice(0, 300);
        await afkService.set(interaction.user.id, reason);

        const embed = new EmbedBuilder()
            .setColor('Blue')
            .setTitle('🛌 Modo AFK activado')
            .setDescription(`Tu estado AFK ha sido activado.\n**Razón:** ${reason}`)
            .setTimestamp();

        return interaction.reply({ embeds: [embed] });
    }
};
