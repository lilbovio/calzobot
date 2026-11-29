/**
 * @file /steal command: attempts to take coins from another member.
 *
 * Usage: /steal usuario:<member>, or the prefix form c!steal @member. The reply is ephemeral.
 * The odds, amount limits, cooldown and fine are in ECONOMY.steal in services/economyService.js.
 * The rules are enforced in the service; this file only validates input and formats the reply.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('@discordjs/builders');
const economyService = require('../../services/economyService');
const { ECONOMY } = economyService;
const { coin, formatPercent, relativeTimestamp } = require('../../utils/format');
const { describeError } = require('../../utils/economyErrors');

/**
 * Slash command definition (data) and handler (execute) for /steal.
 */
module.exports = {
    data: new SlashCommandBuilder()
        .setName('steal')
        .setDescription('Intentás robarle monedas a otro miembro.')
        .addUserOption(option => option
            .setName('usuario')
            .setDescription('Miembro al que querés robarle.')
            .setRequired(true)),

    /**
     * Runs one steal attempt and replies privately with the outcome: success (coins stolen) or
     * failure (fine applied, possibly zero). The cooldown is spent either way.
     *
     * Checks done here, before the service: the target must not be a bot, and must be in the guild
     * member cache. The service then checks self-steal, empty target and cooldown.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - Command interaction.
     * @returns {Promise<import('discord.js').InteractionResponse>} The ephemeral reply.
     */
    async execute(interaction) {
        if (!interaction.inGuild()) {
            return interaction.reply({ content: '❌ Este comando solo se puede usar en un servidor.', flags: [64] });
        }

        const target = interaction.options.getUser('usuario');

        if (target.bot) {
            return interaction.reply({ content: '❌ No podés robarle monedas a un bot.', flags: [64] });
        }

        /* Membership is checked against the gateway cache, not the API. A member missing from the cache is refused even if they are in the server. */
        if (!interaction.guild.members.cache.has(target.id)) {
            return interaction.reply({ content: '❌ Ese usuario no es miembro del servidor.', flags: [64] });
        }

        try {
            const result = await economyService.steal({
                guildId: interaction.guildId,
                userId: interaction.user.id,
                targetId: target.id,
                reference: interaction.id
            });

            let embed;
            if (result.success) {
                embed = new EmbedBuilder()
                    .setColor(0x57f287)
                    .setTitle('🥷 Robo exitoso')
                    .setDescription(`Le robaste **${coin(result.amount)}** a <@${target.id}>.`)
                    .addFields(
                        { name: 'Tu saldo', value: `${coin(result.balance)}`, inline: true },
                        { name: 'Próximo intento', value: relativeTimestamp(result.availableAt), inline: true }
                    );
            } else {
                embed = new EmbedBuilder()
                    .setColor(0xed4245)
                    .setTitle('🚫 Robo fallido')
                    .setDescription(`No le pudiste robar monedas a <@${target.id}>.`)
                    .addFields(
                        { name: 'Multa', value: result.fine > 0 ? `-${coin(result.fine)}` : 'Sin multa', inline: true },
                        { name: 'Tu saldo', value: `${coin(result.balance)}`, inline: true },
                        { name: 'Próximo intento', value: relativeTimestamp(result.availableAt), inline: true }
                    );
            }

            embed.setFooter({ text: `Probabilidad de éxito: ${formatPercent(ECONOMY.steal.successRate)}` });

            return interaction.reply({ embeds: [embed], flags: [64] });
        } catch (err) {
            return interaction.reply({ content: `❌ ${describeError(err)}`, flags: [64] });
        }
    }
};
