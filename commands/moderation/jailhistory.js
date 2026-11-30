/**
 * @file /jailhistory - Lists the Jail records stored for a user in this guild.
 *
 * Usage: /jailhistory usuario:<user>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 *
 * Important: /free and the moderation scheduler DELETE the Jail record, so this command only ever shows
 * the current (not yet released) jail, at most one entry. There is no persisted history beyond that;
 * the only cumulative counter is timesJailed, shown by /seejail.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Jail = require('../../models/jailSchema');
const { isStaff } = require('../../utils/permissions');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

module.exports = {
    /**
     * Slash command definition: a single required "usuario" user option.
     */
    data: new SlashCommandBuilder()
        .setName('jailhistory')
        .setDescription('Muestra el historial de Jail de un usuario.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario del que deseas ver el historial.')
                .setRequired(true)),

    /**
     * Executes /jailhistory.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying with the embed or a "no history" message.
     */
    async execute(interaction) {
        const user = interaction.options.getUser('usuario');
        
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /* Checked before any database read. */
        if (!isDbReady()) {
            return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
        }

        /* Reads every Jail document for this user and guild (normally zero or one, see the header). */
        const jails = await Jail.find({ userId: user.id, guildId: interaction.guild.id });

        if (!jails.length) {
            return interaction.reply({ content: `✅ ${user} no tiene historial de Jail.`, ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setColor(0x9900ff)
            .setTitle('📚 Historial de Jail de ' + user.username)
            .setDescription(`Lista de castigos para ${user}:`)
            .setThumbnail(user.displayAvatarURL())
            .setFooter({ text: 'Sistema de Jail', iconURL: interaction.client.user.displayAvatarURL() });

        /*
         * Discord allows at most 25 fields per embed. More records would make the API call fail (not caught).
         */
        jails.forEach((entry, index) => {
            embed.addFields({
                name: `🔹 ${index + 1}. ${entry.razon}`,
                value: `📅 **Liberación programada:** <t:${Math.floor(entry.liberacion / 1000)}:F>`,
                inline: false
            });
        });

        await interaction.reply({ embeds: [embed] });
    }
};