/**
 * @file Handles the `interactionCreate` Discord event for slash commands and
 * autocomplete. Buttons and select menus also arrive on this event, but they are
 * ignored here and handled by events/buttonInteraction.js and
 * events/selectMenuInteraction.js. Registered by handlers/eventHandler.js.
 */

const config = require('../config.json');
/* originalError logs without reporting; reportError sends the owner a DM with the command, user, guild and channel. */
const { originalError, reportError } = require('../services/errorReporter.js');

// Discord corta la interaccion a los 3 s. Sin este registro no hay forma de
// saber si un comando no respondio porque se paso de tiempo o porque ni entro.
const SLOW_INTERACTION_MS = 1800;

/**
 * Event module for `interactionCreate`. Exports the event name and the
 * `execute` handler; the loader calls `execute(interaction, client)`.
 */
module.exports = {
    name: 'interactionCreate',
    /**
     * Routes slash-command autocomplete and slash-command execution to the
     * matching command in `client.commands`. Any other interaction type is ignored.
     *
     * @param {import('discord.js').Interaction} interaction - The interaction received from Discord.
     * @param {import('discord.js').Client} client - The bot client; `client.commands` holds the loaded commands.
     * @returns {Promise<void>} Resolves when the command (or autocomplete) has finished or been skipped.
     */
    async execute(interaction, client) {
        /* Autocomplete is delegated to the command's autocomplete() method. Errors
           are only logged; Discord will simply show no suggestions. */
        if (interaction.isAutocomplete()) {
            const autocompleteCommand = client.commands.get(interaction.commandName);
            if (autocompleteCommand && typeof autocompleteCommand.autocomplete === 'function') {
                try {
                    await autocompleteCommand.autocomplete(interaction, client);
                } catch (error) {
                    console.error('Error ejecutando autocomplete:', error);
                }
            }
            return;
        }

        // Solo slash commands
        /* Buttons, select menus, modals and context menus stop here. They are
           handled by their own listeners on the same event. */
        if (!interaction.isChatInputCommand()) return;

        /* Start time for the response-time log below. */
        const startedAt = Date.now();
        const command = client.commands.get(interaction.commandName);
        /* The command is registered in Discord but not loaded in this process
           (for example after a rename). The user gets no reply in this branch. */
        if (!command) {
            console.error(`[interaccion] /${interaction.commandName} llego pero el comando no esta cargado.`);
            return;
        }

        try {
            /* The command is responsible for replying or deferring. Commands
               without execute() get a generic ephemeral "not implemented" reply. */
            if (typeof command.execute === 'function') {
                await command.execute(interaction, client);
            } else {
                await interaction.reply({ content: '\u2754 Comando no implementado correctamente.', ephemeral: true });
            }
            const elapsed = Date.now() - startedAt;
            // getSubcommand() lanza excepcion si el comando no tiene subcomandos.
            let sub = '';
            try {
                sub = ` ${interaction.options.getSubcommand()}`;
            } catch {
                sub = '';
            }
            /* Warn at 1.8 s, before Discord's 3 s limit. The warning text still
               says "limite 3000ms", which is the real limit. */
            if (elapsed > SLOW_INTERACTION_MS) {
                console.warn(`[interaccion] /${interaction.commandName}${sub} tardo ${elapsed}ms (limite 3000ms)`);
            } else {
                console.log(`[interaccion] /${interaction.commandName}${sub} respondio en ${elapsed}ms`);
            }
        } catch (error) {
            const elapsed = Date.now() - startedAt;
            originalError(`[interaccion] /${interaction.commandName} fallo tras ${elapsed}ms:`, error);
            reportError(error, {
                command: `/${interaction.commandName}`,
                user: interaction.user,
                guild: interaction.guild,
                channel: interaction.channel
            });
            /* Fallback error message. If the command already replied or deferred,
               a follow-up is used; otherwise a direct reply. The interaction may
               have expired, so each call is caught: this handler must never throw. */
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({ content: '\u274C Ocurri\u00F3 un error al ejecutar el comando.', ephemeral: true }).catch(console.error);
            } else {
                await interaction.reply({ content: '\u274C Ocurri\u00F3 un error al ejecutar el comando.', ephemeral: true }).catch(console.error);
            }
        }
    }
};
