/**
 * @file /help command. Shows a fixed, hand-written list of commands grouped by category.
 *
 * Usage: /help (slash) or <prefix>help (prefix). No options.
 *
 * Permissions: none. In slash mode the reply is ephemeral, so only the invoker sees it.
 * In prefix mode the compatibility layer drops the ephemeral flag, so the reply is public.
 *
 * The list is hardcoded in this file. It is not generated from the loaded commands, so it
 * must be edited by hand when commands are added or removed.
 *
 * The prefix in the footer is the guild-specific prefix from services/prefixService.js, or
 * the default prefix when the guild has none.
 *
 * Database: none.
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const prefixService = require('../../services/prefixService');

module.exports = {
    /* Slash definition: no options. */
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Muestra la lista de comandos disponibles.'),

    /**
     * Runs /help: builds the command list embed and replies with it.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The invoking interaction (or the compatibility object in prefix mode).
     * @returns {Promise<import('discord.js').InteractionResponse|import('discord.js').Message>} The reply that was sent.
     * @throws {Error} If the reply fails. Not caught here.
     */
    async execute(interaction) {
        /* getPrefixes() returns one custom prefix for the guild, or all default prefixes. Only the first one is shown. */
        const prefix = prefixService.getPrefixes(interaction.guildId)[0];

        const embed = new EmbedBuilder()
            .setTitle('📜 Lista de Comandos')
            .setColor('#0099ff')
            .setDescription('Todos los comandos funcionan como slash command y con prefijo.')
            /* Hardcoded list. Commands not listed here include /help, /say, /setwelcome, /set_tickets_config, /set_auditory_channel, and the moderation commands ban, kick, unlock, removewarn, seejail, jailhistory. See the docs. */
            .addFields(
                { name: '⚔️ Moderación', value: '`/jail`, `/warn`, `/seewarns`, `/free`, `/lock`, `/setprefix`' },
                { name: '🔧 Utilidad', value: '`/ping`, `/afk`, `/report`, `/botinfo`, `/bugreport`' },
                { name: '💰 Economía', value: '`/balance [usuario]`, `/work`, `/steal [usuario]`, `/transfer [usuario] [monto]`' },
                { name: '🎲 Apuestas', value: '`/bet create`, `/bet list`, `/bet view`, `/bet wager`, staff: `/bet close`, `/bet resolve`, `/bet cancel`' }
            )
            .setFooter({ text: `Con prefijo: ${prefix}help   •   Ejemplos: ${prefix}work, ${prefix}bet wager A1B2C3 o1 500` });

        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
};
