/**
 * @file /seewarns - Lists all warnings stored for a user in this guild as an embed.
 *
 * Usage: /seewarns usuario:<user>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 * Reply: the list is public (not ephemeral); the "no warnings" reply is ephemeral.
 *
 * Read-only. The numbers shown (1, 2, ...) are positions in the unsorted query result; /removewarn uses
 * the same numbering.
 *
 * Embed limits: Discord allows 25 fields and 6000 characters in total per embed, and 256 / 1024 characters
 * for a field name / value. Reasons saved before setMaxLength(500) may be longer, so each name is truncated,
 * and the list stops early (with an "…y N más" field) when the field count or the character budget is reached.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Warn = require('../../models/warnSchema');
const { isStaff } = require('../../utils/permissions');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');
const { truncate } = require('../../utils/format');

/* Discord's per-embed field limit. */
const MAX_FIELDS = 25;

/* Keeps the whole embed under Discord's 6000-character limit. The title, description and footer take about 150 characters. */
const MAX_EMBED_CHARS = 5500;

/* Room kept for the "…y N más" summary field (its text is short, so 60 characters is generous). */
const SUMMARY_RESERVE = 60;

module.exports = {
    /**
     * Slash command definition: a single required "usuario" user option.
     */
    data: new SlashCommandBuilder()
        .setName('seewarns')
        .setDescription('Muestra las advertencias de un usuario.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario del que deseas ver las advertencias.')
                .setRequired(true)),

    /**
     * Executes /seewarns.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying.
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

        // Buscar warns en la base de datos
        /* Unsorted query. Order is whatever MongoDB returns (normally insertion order). */
        const warns = await Warn.find({ userId: user.id, guildId: interaction.guild.id });

        if (!warns.length) {
            return interaction.reply({ content: `✅ ${user} no tiene advertencias.`, ephemeral: true });
        }

        // Construcción del embed
        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setTitle('📌 Warns de ' + user.username)
            .setDescription(`Lista de advertencias para ${user}:`)
            .setThumbnail(user.displayAvatarURL())
            .setFooter({ text: 'Sistema de advertencias', iconURL: interaction.client.user.displayAvatarURL() });

        /*
         * The "Desconocido" fallback would produce an invalid mention, since moderatorId is required in the schema.
         * Each field is added while it fits in the field count and character budget; the rest are summarized.
         */
        let usedChars = 150;
        let shown = 0;
        for (const [index, warn] of warns.entries()) {
            if (shown + 1 >= MAX_FIELDS) break;

            const name = truncate(`🔹 ${index + 1}. ${warn.reason}`, 256);
            const value = `👮 **Moderador:** <@${warn.moderatorId || 'Desconocido'}>  
                        📅 **Fecha:** <t:${Math.floor((warn.timestamp || Date.now()) / 1000)}:F>`;
            const size = name.length + value.length;
            if (usedChars + size + SUMMARY_RESERVE > MAX_EMBED_CHARS) break;

            embed.addFields({ name, value, inline: false });
            usedChars += size;
            shown++;
        }

        if (shown < warns.length) {
            embed.addFields({ name: '…', value: `y ${warns.length - shown} más` });
        }

        await interaction.reply({ embeds: [embed] });
    }
};
