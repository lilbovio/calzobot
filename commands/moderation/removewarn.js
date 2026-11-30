/**
 * @file /removewarn - Deletes one warning (by its position) from a user's warn list.
 *
 * Usage: /removewarn usuario:<user> numero:<integer>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff).
 *             No Discord default member permission is set.
 *
 * Behavior: fetches all Warns documents for the user in this guild, picks the one at position
 *           "numero" (1-based), deletes it by _id and confirms in the channel. Nothing is logged to
 *           LOG_CHANNEL_ID.
 *
 * Note: the position is based on the order returned by MongoDB (no sort), the same order that /seewarns
 *       displays. The number is not a stable identifier: it changes after a deletion.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const WarnSchema = require('../../models/warnSchema');
const { isStaff } = require('../../utils/permissions');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

module.exports = {
    /**
     * Slash command definition: usuario (required user) and numero (required integer, the warn position).
     */
    data: new SlashCommandBuilder()
        .setName('removewarn')
        .setDescription('Elimina un warn de un usuario.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario cuyo warn será eliminado')
                .setRequired(true))
        .addIntegerOption(option =>
            option.setName('numero')
                .setDescription('Número del warn a eliminar')
                .setRequired(true)),
    /**
     * Executes /removewarn.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying. Only the delete step is wrapped in try/catch.
     */
    async execute(interaction) {
        const user = interaction.options.getUser('usuario');
        /* Converts the 1-based position shown to moderators into a 0-based array index. */
        const warnIndex = interaction.options.getInteger('numero') - 1;

        // Permisos
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }

        /* Checked before any database read or write. */
        if (!isDbReady()) {
            return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
        }

        /* Unsorted query; array order defines the warn numbers. Full documents are logged to the console. */
        const warns = await WarnSchema.find({ userId: user.id, guildId: interaction.guild.id });
        console.log(`📋 Warns encontrados para ${user.tag} en este servidor:`, warns);

        if (!warns[warnIndex]) {
            return interaction.reply({ content: '⚠️ Número de warn inválido.' });
        }

        const warnToDelete = warns[warnIndex];
        console.log(`🗑️ Eliminando warn con ID: ${warnToDelete._id}`);

        /* Only the delete is protected by try/catch. The lookup above is not. */
        try {
            const result = await WarnSchema.findByIdAndDelete(warnToDelete._id);
            console.log(`✅ Resultado de eliminación:`, result);

            if (!result) {
                return interaction.reply({ content: `⚠️ No se encontró el warn en la base de datos. Puede que ya haya sido eliminado.` });
            }

            interaction.reply(`✅ Se eliminó el warn **#${warnIndex + 1}** de ${user}.`);
        } catch (error) {
            console.error('❌ Error al eliminar warn:', error);
            interaction.reply({ content: '❌ Ocurrió un error al intentar eliminar el warn.' });
        }
    }
};