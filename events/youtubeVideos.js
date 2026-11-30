/**
 * @file YouTube upload notifier. Bound to the `ready` event with `once: true`, so it
 * starts once after login. It polls the YouTube Data API every 5 minutes for the
 * newest video of the configured channel and posts a link to the configured videos
 * channel when the newest video ID changes.
 *
 * Config: `youtubeChannelId` and `videosChannel` in config.json, and `YOUTUBE_API_KEY`
 * in the environment (.env). The key is read from the environment, not config.json.
 */

const { EmbedBuilder } = require('discord.js');
const axios = require('axios');
const config = require('../config.json');

/* ID of the most recent video that was announced. It is kept only in memory, so it is
   lost on every restart and nothing is persisted. */
let lastVideoId = null;

/**
 * Calls YouTube search.list for the newest video (order=date, type=video, one result).
 * Each call costs search quota on the YouTube API key.
 *
 * @returns {Promise<object|undefined>} The first search result item, or undefined if the channel has no videos.
 * @throws {import('axios').AxiosError} On network errors, timeouts (10 s) or non-2xx responses.
 */
async function fetchLatestVideo() {
  // La key vive en el entorno, no en config.json: antes se leia de ahi y
  // terminaba enviando "key=undefined", que YouTube responde con HTTP 400.
  const response = await axios.get('https://www.googleapis.com/youtube/v3/search', {
    params: {
      part: 'snippet',
      channelId: config.youtubeChannelId,
      maxResults: 1,
      order: 'date',
      type: 'video',
      key: process.env.YOUTUBE_API_KEY
    },
    timeout: 10000
  });

  return response.data.items?.[0];
}

/**
 * Event module for the `ready` event (`once: true`). The loader calls
 * `execute(client)` once.
 * 'ready' is the deprecated name of Events.ClientReady ('clientReady') in discord.js 14.27. It still
 * fires (one-time DeprecationWarning) but will not in v15.
 */
module.exports = {
  name: 'ready',
  once: true,
  /**
   * Checks the videos channel and the API key, runs one poll right away, then
   * schedules a poll every 5 minutes with setInterval. The interval is never cleared.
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

    /* One poll cycle. Errors are logged and swallowed so the interval keeps running. */
    const avisar = async () => {
      try {
        const videosChannel = client.channels.cache.get(config.videosChannel);
        /* Without a YouTube channel ID the search would not be filtered by channel, so nothing is queried. */
        if (!videosChannel || !config.youtubeChannelId) return;
        const latestVideo = await fetchLatestVideo();
        if (!latestVideo) return;

        const videoId = latestVideo.id?.videoId;
        /* Deduplication: announce only when the newest video ID differs from the last
           one announced. lastVideoId starts as null, so the first poll after every
           restart announces the current newest video again. */
        if (!videoId || videoId === lastVideoId) return;
        /* Set before sending: if the send fails, this video is not retried on the next poll. */
        lastVideoId = videoId;

        const embed = new EmbedBuilder()
          .setTitle('📺 ¡Calzoski subió un nuevo video!')
          .setDescription('[Haz clic aquí para verlo](https://www.youtube.com/watch?v=' + videoId + ')')
          .setColor('Red')
          .setTimestamp();

        await videosChannel.send({ embeds: [embed] });
      } catch (error) {
        // Solo el mensaje de la API: volcar el AxiosError entero llena el log
        // de ruido cada 5 minutos y esconde la causa real.
        const apiError = error.response?.data?.error;
        if (apiError) {
          console.error(`Error de la API de YouTube (${error.response.status}): ${apiError.message}`);
        } else {
          console.error('No se pudo consultar YouTube:', error.message);
        }
      }
    };

    /* Poll now, then every 5 minutes (about 288 polls per day). The default YouTube
       quota is 10,000 units per day and search.list costs 100 units per call, so
       this schedule uses about 28,800 units per day (see docs/events.md). */
    await avisar();
    setInterval(avisar, 5 * 60 * 1000);
  },
};
