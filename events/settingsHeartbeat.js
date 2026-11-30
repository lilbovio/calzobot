/**
 * @file Starts the BotStatus heartbeat (services/settingsService.js startHeartbeat) once the bot is ready. The
 * heartbeat writes the BotStatus document right away and then every 30 s, so the web dashboard can show that the
 * bot is online. Loaded automatically by handlers/eventHandler.js.
 */
const { Events } = require('discord.js');
const settingsService = require('../services/settingsService');

module.exports = {
    name: Events.ClientReady,
    once: true,

    /**
     * Starts the heartbeat. The eventHandler passes the ready client first, then the client again.
     * @param {import('discord.js').Client} client Logged-in client.
     * @returns {void}
     */
    execute(client) {
        settingsService.startHeartbeat(client);
    }
};
