/**
 * @file Client error reporter. Handles the discord.js `error` event (Events.Error),
 * which the client emits for errors it reports itself (for example, WebSocket or
 * gateway problems). Logs the error to the console and posts an embed to a log channel.
 */

const { Events, EmbedBuilder } = require("discord.js");
/* The client error is reported to the owner by services/errorReporter.js (client 'error' listener), so this file only logs it. */
const { originalError } = require("../services/errorReporter.js");

/**
 * Event module for the client `error` event. The loader calls `execute(error, client)`.
 */
module.exports = {
    name: Events.Error,
    /**
     * Logs the error and posts an embed with its message to a log channel.
     *
     * @param {Error} error - The error emitted by the client.
     * @param {import('discord.js').Client} client - The bot client; used to read the log channel from the cache.
     * @returns {Promise<void>} Resolves after the embed send is started. Nothing is posted if the channel is not cached.
     */
    async execute(error, client) {
        originalError(error);

        /* The channel ID is hardcoded in this file. It is not read from config.json and differs from
           LOG_CHANNEL_ID. It should be a config key (LOG_CHANNEL_ID or a new ERROR_CHANNEL_ID); which one is an owner decision. */
        const logChannel = client.channels.cache.get("1350367520766296115");
        if (!logChannel) return;

        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setTitle("❌ Error Detectado")
            .setDescription(`\`\`\`${error.message}\`\`\``)
            .setTimestamp();

        /* Not awaited. The catch only logs: rethrowing would send the rejection back to this same 'error' event. The stack trace is not included, only error.message. */
        logChannel.send({ embeds: [embed] }).catch(console.error);
    },
};
