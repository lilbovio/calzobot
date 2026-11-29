/**
 * @file /balance command: shows a member's coin balance.
 *
 * Usage: /balance [usuario], or the prefix form c!balance [@member]. The reply is ephemeral (only
 * the caller sees it). When the caller checks their own balance, it also shows when /work and
 * /steal are available again. Other members' cooldowns are not shown.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const economyService = require('../../services/economyService');
const { coin, relativeTimestamp } = require('../../utils/format');
const { describeError } = require('../../utils/economyErrors');

/**
 * Formats the end of a cooldown for display.
 * @param {Date|string|null|undefined} target - Cooldown end time, or null if never used.
 * @returns {string} A Discord relative timestamp if the cooldown is still running, otherwise "Ahora".
 */
function cooldownValue(target) {
    if (!target) return 'Ahora';
    return new Date(target).getTime() > Date.now() ? relativeTimestamp(target) : 'Ahora';
}

/**
 * Slash command definition (data) and handler (execute) for /balance.
 */
module.exports = {
    data: new SlashCommandBuilder()
        .setName('balance')
        .setDescription('Muestra tu saldo de monedas o el de otro miembro.')
        .addUserOption(option => option
            .setName('usuario')
            .setDescription('Miembro cuyo saldo querés ver.')
            .setRequired(false)),

    /**
     * Replies privately with the target's balance.
     * Side effect: reading a wallet creates it with balance 0 if it does not exist. This happens
     * even for users who never used the bot and for any user ID passed in, bots included.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - Command interaction.
     * @returns {Promise<import('discord.js').InteractionResponse>} The ephemeral reply.
     */
    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: '❌ Este comando solo se puede usar en un servidor.', flags: [64] });
        }

        const target = interaction.options.getUser('usuario') || interaction.user;
        const self = target.id === interaction.user.id;

        try {
            const wallet = await economyService.getCooldowns(interaction.guildId, target.id);

            const embed = new EmbedBuilder()
                .setColor(0x2f3136)
                .setTitle('Balance')
                .setDescription(self ? 'Este es tu saldo actual.' : `Saldo de <@${target.id}>.`)
                .addFields(
                    { name: 'Usuario', value: `${target} (\`${target.id}\`)`, inline: true },
                    { name: 'Saldo', value: `${coin(wallet.balance)}`, inline: true }
                )
                .setFooter({ text: 'Las monedas no tienen valor real ni se pueden comprar.' });

            if (self) {
                embed.addFields(
                    { name: 'Próximo /work', value: cooldownValue(wallet.workAvailableAt), inline: true },
                    { name: 'Próximo /steal', value: cooldownValue(wallet.stealAvailableAt), inline: true }
                );
            }

            return interaction.reply({ embeds: [embed], flags: [64] });
        } catch (err) {
            return interaction.reply({ content: `❌ ${describeError(err)}`, flags: [64] });
        }
    }
};
