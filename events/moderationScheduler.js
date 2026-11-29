/**
 * @file Starts the moderation scheduler (services/moderationScheduler.js) once the bot is ready.
 * It runs a pass right away and then every minute, releasing expired jails and lifting expired
 * temporary bans. Loaded automatically by handlers/eventHandler.js; start() is idempotent, so a
 * second ready event does not create a second timer.
 */
const { Events } = require('discord.js');
const scheduler = require('../services/moderationScheduler');

module.exports = {
    name: Events.ClientReady,
    once: true,

    /**
     * Starts the scheduler. The eventHandler passes the ready client first, then the client again.
     * @param {import('discord.js').Client} client Logged-in client.
     * @returns {void}
     */
    execute(client) {
        scheduler.start(client);
    }
};
