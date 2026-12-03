/**
 * @file YouTube upload notifier. Bound to the `ready` event with `once: true`, so it starts once after login. It runs
 * one poll right away and then every 5 minutes. The poll logic lives in services/youtubeNotifier.js.
 *
 * Quota: about 1 unit per poll (about 288 polls per day, roughly 288 units per day), plus 1 unit for the channel
 * lookup once per start. The old search.list call cost 100 units per poll.
 *
 * Config: `youtubeChannelId` and `videosChannel` in config.json, and `YOUTUBE_API_KEY` in the environment (.env).
 * The key is read from the environment, not config.json.
 */

const config = require('../config.json');
const { createPoller } = require('../services/youtubeNotifier');

/* Interval between polls: 5 minutes. */
const POLL_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Event module for the `ready` event (`once: true`). The loader calls `execute(client)` once.
 * 'ready' is the deprecated name of Events.ClientReady ('clientReady') in discord.js 14.27. It still
 * fires (one-time DeprecationWarning) but will not in v15.
 */
module.exports = {
  name: 'ready',
  once: true,
  /**
   * Checks the videos channel and the API key, runs one poll right away, then schedules a poll every 5 minutes
   * with setInterval. The interval is never cleared.
   *
   * @param {import('discord.js').Client} client - The logged-in client; used to find the videos channel in the cache.
   * @returns {Promise<void>} Resolves after the first poll. The interval keeps running in the background.
   */
  async execute(client) {
    /* videosChannel and youtubeChannelId are editable at runtime (services/settingsService.js), so they are read on
       every poll. A missing value only skips the poll (no API quota used); it no longer stops the notifier. */
    if (!client.channels.cache.get(config.videosChannel)) {
      console.error('❌ Canal de videos no encontrado. Se reintenta en cada consulta.');
    }

    /* Without the key no poll is scheduled at all. */
    if (!process.env.YOUTUBE_API_KEY) {
      console.error('❌ Falta YOUTUBE_API_KEY en el .env. No se van a avisar los videos nuevos.');
      return;
    }

    const poll = createPoller(client);
    await poll();
    setInterval(poll, POLL_INTERVAL_MS);
  },
};
