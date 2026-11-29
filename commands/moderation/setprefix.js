/**
 * @file /setprefix - Changes the text-command prefix used in this guild.
 *
 * Usage: /setprefix prefijo:<1-5 characters>
 * Permission: staff, meaning OWNER_ID or a role listed in config.MOD_ROLES (checked with isStaff from
 *             utils/permissions.js). Works only in a guild (not in DMs).
 * Reply: ephemeral (flags: 64).
 *
 * Behavior: validates the new prefix (services/prefixService.js), saves it to the "Prefix" collection
 *           (upsert keyed by guildId) and updates the in-memory cache. The prefix then applies to
 *           text commands in this guild only. Nothing is logged to LOG_CHANNEL_ID.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const prefixService = require('../../services/prefixService');
const { isStaff } = require('../../utils/permissions');

module.exports = {
    /**
     * Slash command definition: one required string option "prefijo" (1-5 characters).
     */
    data: new SlashCommandBuilder()
        .setName('setprefix')
        .setDescription('Cambia el prefijo del bot en este servidor.')
        .addStringOption(option => option
            .setName('prefijo')
            .setDescription('Nuevo prefijo, de 1 a 5 caracteres.')
            .setMinLength(1)
            .setMaxLength(5)
            .setRequired(true)),

    /**
     * Executes /setprefix.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying.
     * @throws {Error} Database errors from setPrefix are not caught here.
     */
    async execute(interaction) {
        /* Prefixes are per guild; in DMs there is nothing to change. */
        if (!interaction.inGuild()) {
            return interaction.reply({ content: '❌ Este comando solo se puede usar en un servidor.', ephemeral: true });
        }

        /* isStaff() returns true for OWNER_ID and for members with a MOD_ROLES role. */
        if (!isStaff(interaction)) {
            return interaction.reply({ content: '❌ Necesitás tener un rol de staff para cambiar el prefijo.', flags: [64] });
        }

        const requested = interaction.options.getString('prefijo');
        /* Returns { value } when valid or { error } with a Spanish message otherwise. */
        const { value, error } = prefixService.validatePrefix(requested);
        if (error) {
            return interaction.reply({ content: `❌ ${error}`, flags: [64] });
        }

        /* Writes to MongoDB first, then updates the cache. */
        await prefixService.setPrefix(interaction.guildId, value);

        const embed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('✅ Prefijo actualizado')
            .setDescription(`A partir de ahora los comandos por texto usan \`${value}\`.\nEjemplo: \`${value}help\``);

        return interaction.reply({ embeds: [embed], flags: [64] });
    }
};
