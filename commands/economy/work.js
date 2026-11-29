/**
 * @file /work command: claims the hourly coin reward.
 *
 * Usage: /work, or the prefix form c!work. No options. The reply is public (not ephemeral).
 * Rewards and the cooldown are defined in ECONOMY.work in services/economyService.js.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const economyService = require('../../services/economyService');
const { coin, relativeTimestamp } = require('../../utils/format');
const { describeError } = require('../../utils/economyErrors');

/**
 * Slash command definition (data) and handler (execute) for /work.
 * Also reused by the prefix router through execute (see utils/interactionCompat.js).
 */
module.exports = {
    data: new SlashCommandBuilder()
        .setName('work')
        .setDescription('Trabajás para ganar monedas.'),

    /**
     * Claims the /work reward for the caller. The reference is the interaction id, so a retried
     * interaction cannot pay twice. Errors are not rethrown: they are answered with describeError.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - Command interaction.
     * @returns {Promise<import('discord.js').InteractionResponse|void>} The reply. Cooldown or other
     *   failures are shown as a message, not thrown.
     */
    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: '❌ Este comando solo se puede usar en un servidor.', flags: [64] });
        }

        try {
            const result = await economyService.work({
                guildId: interaction.guildId,
                userId: interaction.user.id,
                reference: interaction.id
            });

            const embed = new EmbedBuilder()
                .setColor(0x57f287)
                .setTitle('💼 Trabajo completado')
                .setDescription(`<@${interaction.user.id}>, ganaste **${coin(result.reward)}**.`)
                .addFields(
                    { name: 'Tu saldo', value: `${coin(result.balance)}`, inline: true },
                    { name: 'Próximo cobro', value: relativeTimestamp(result.availableAt), inline: true }
                );

            return interaction.reply({ embeds: [embed] });
        } catch (err) {
            return interaction.reply({ content: `❌ ${describeError(err)}`, flags: [64] });
        }
    }
};
