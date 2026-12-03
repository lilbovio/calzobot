/**
 * @file YouTube upload notifier logic. createPoller(client) returns a poll function that finds the newest uploads of
 * config.youtubeChannelId and posts an embed to config.videosChannel for each video that was not announced yet.
 *
 * Quota: the poll uses playlistItems.list (1 unit) per run. channels.list (1 unit) runs once per YouTube channel
 * per process, because the uploads playlist ID is cached. The old search.list call cost 100 units per run.
 *
 * Announced state: the newest announced video is stored in MongoDB (models/youtubeStateSchema.js, one document per
 * YouTube channel) and also kept in memory. The effective mark is the one with the later lastPublishedAt, so a
 * failed DB write does not cause a repeat in the same process. The send happens before the mark is saved, so a
 * failed send is retried on the next poll.
 *
 * Config: `youtubeChannelId` and `videosChannel` in config.json (read on every poll), and `YOUTUBE_API_KEY` in the
 * environment (.env). The key is read from the environment, not config.json.
 */

const { EmbedBuilder } = require('discord.js');
const axios = require('axios');
const config = require('../config.json');
const YoutubeState = require('../models/youtubeStateSchema');
const { isDbReady } = require('../utils/dbReady');

/* Endpoints of the YouTube Data API v3 used by the poll. */
const CHANNELS_URL = 'https://www.googleapis.com/youtube/v3/channels';
const PLAYLIST_ITEMS_URL = 'https://www.googleapis.com/youtube/v3/playlistItems';

/* Number of videos fetched from the uploads playlist per poll. */
const PLAYLIST_MAX_RESULTS = 10;

/* Upper limit of announcements in one poll, so a backlog does not flood the channel. */
const MAX_ANNOUNCEMENTS_PER_POLL = 3;

/**
 * Logs an error from a YouTube or Discord call. For YouTube API errors only the status and the API message are
 * printed: the key, the request config and the whole error object are never logged.
 *
 * @param {Error} error - The error caught by the poll.
 * @returns {void}
 */
function logPollError(error) {
  const apiError = error.response?.data?.error;
  if (apiError) {
    console.error(`Error de la API de YouTube (${error.response.status}): ${apiError.message}`);
  } else {
    console.error('No se pudo avisar el video nuevo de YouTube:', error.message);
  }
}

/**
 * Builds the announcement embed for one video.
 *
 * @param {string} videoId - YouTube video ID.
 * @returns {EmbedBuilder} The embed to send.
 */
function buildVideoEmbed(videoId) {
  return new EmbedBuilder()
    .setTitle('📺 ¡Calzoski subió un nuevo video!')
    .setDescription('[Haz clic aquí para verlo](https://www.youtube.com/watch?v=' + videoId + ')')
    .setColor('Red')
    .setTimestamp();
}

/**
 * Returns the effective announced mark of a channel: the memory mark or the DB document, whichever has the later
 * lastPublishedAt. Either one may be missing.
 *
 * @param {{lastVideoId: string, lastPublishedAt: Date}|undefined} memoryMark - Mark kept in memory by this process.
 * @param {{lastVideoId?: string, lastPublishedAt?: Date}|null} dbDoc - YoutubeState document, or null if none exists.
 * @returns {{lastVideoId: string, lastPublishedAt: Date}|null} The later mark, or null when nothing was announced yet.
 */
function effectiveMark(memoryMark, dbDoc) {
  const dbMark = dbDoc?.lastPublishedAt ? { lastVideoId: dbDoc.lastVideoId, lastPublishedAt: dbDoc.lastPublishedAt } : null;
  if (!memoryMark) return dbMark;
  if (!dbMark) return memoryMark;
  return dbMark.lastPublishedAt.getTime() > memoryMark.lastPublishedAt.getTime() ? dbMark : memoryMark;
}

/**
 * Creates the poll function used by the `ready` event. The uploads playlist cache, the in-memory marks and the
 * running flag live in the closure, so each call to createPoller has its own state.
 *
 * @param {import('discord.js').Client} client - The logged-in client; used to find the videos channel in the cache.
 * @returns {() => Promise<void>} The poll function. It never throws; errors are logged.
 */
function createPoller(client) {
  /* channelId -> uploads playlist ID. Only found IDs are cached. */
  const uploadsCache = new Map();
  /* channelId -> {lastVideoId, lastPublishedAt} of the last announcement or first-run mark in this process. */
  const memoryMarks = new Map();
  /* True while a poll is running; a new poll started meanwhile is skipped. */
  let running = false;

  /**
   * Returns the uploads playlist ID of a YouTube channel, using the cache when possible.
   * Costs 1 quota unit on the first call per channel only.
   *
   * @param {string} channelId - YouTube channel ID.
   * @returns {Promise<string|null>} The uploads playlist ID, or null if the API did not return one.
   * @throws {import('axios').AxiosError} On network errors, timeouts (10 s) or non-2xx responses.
   */
  async function getUploadsPlaylistId(channelId) {
    if (uploadsCache.has(channelId)) return uploadsCache.get(channelId);

    const response = await axios.get(CHANNELS_URL, {
      params: {
        part: 'contentDetails',
        id: channelId,
        key: process.env.YOUTUBE_API_KEY
      },
      timeout: 10000
    });

    const playlistId = response.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) {
      console.error('No se encontró la lista de subidas del canal de YouTube configurado (youtubeChannelId).');
      return null;
    }

    uploadsCache.set(channelId, playlistId);
    return playlistId;
  }

  /**
   * Fetches the newest uploads of a playlist and returns them oldest first. Items without a video ID or with an
   * invalid publish date are dropped. Costs 1 quota unit per call.
   *
   * @param {string} playlistId - Uploads playlist ID.
   * @returns {Promise<Array<{id: string, publishedAt: Date}>>} Videos sorted by publishedAt ascending (may be empty).
   * @throws {import('axios').AxiosError} On network errors, timeouts (10 s) or non-2xx responses.
   */
  async function fetchRecentVideos(playlistId) {
    const response = await axios.get(PLAYLIST_ITEMS_URL, {
      params: {
        part: 'contentDetails',
        playlistId,
        maxResults: PLAYLIST_MAX_RESULTS,
        key: process.env.YOUTUBE_API_KEY
      },
      timeout: 10000
    });

    const videos = [];
    for (const item of response.data.items ?? []) {
      const videoId = item.contentDetails?.videoId;
      const rawDate = item.contentDetails?.videoPublishedAt;
      const publishedAt = rawDate ? new Date(rawDate) : null;
      if (!videoId || !publishedAt || Number.isNaN(publishedAt.getTime())) continue;
      videos.push({ id: videoId, publishedAt });
    }

    videos.sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
    return videos;
  }

  /**
   * Saves a mark for a channel: first in memory, then in MongoDB. The memory mark is set first, so a failed DB
   * write does not cause a repeat in this process.
   *
   * @param {string} channelId - YouTube channel ID (the YoutubeState _id).
   * @param {{id: string, publishedAt: Date}} video - The video that becomes the new mark.
   * @returns {Promise<void>} Resolves when the document is saved.
   * @throws {Error} When the MongoDB write fails.
   */
  async function saveMark(channelId, video) {
    const mark = { lastVideoId: video.id, lastPublishedAt: video.publishedAt };
    memoryMarks.set(channelId, mark);
    await YoutubeState.findByIdAndUpdate(
      channelId,
      { $set: { lastVideoId: mark.lastVideoId, lastPublishedAt: mark.lastPublishedAt, updatedAt: new Date() } },
      { upsert: true }
    );
  }

  /**
   * One poll cycle. Skips the run when a previous poll is still running, when the videos channel is not cached,
   * when no YouTube channel ID is set, or when the database is not ready. In those cases no API call is made.
   * On the first run for a channel the newest video becomes the mark without an announcement. Otherwise each
   * newer video (at most MAX_ANNOUNCEMENTS_PER_POLL) is sent and then saved as the mark.
   *
   * @returns {Promise<void>} Resolves when the poll ends. Never rejects.
   */
  return async function poll() {
    if (running) return;
    running = true;

    try {
      /* Read once per poll: these keys can change at runtime through services/settingsService.js. */
      const channelId = config.youtubeChannelId;
      const videosChannel = client.channels.cache.get(config.videosChannel);
      if (!videosChannel || !channelId || !isDbReady()) return;

      const playlistId = await getUploadsPlaylistId(channelId);
      if (!playlistId) return;

      const videos = await fetchRecentVideos(playlistId);
      if (videos.length === 0) return;

      const dbDoc = await YoutubeState.findById(channelId).lean();
      const mark = effectiveMark(memoryMarks.get(channelId), dbDoc);

      /* First time for this channel: record the newest video as the mark, without announcing it. */
      if (!mark) {
        await saveMark(channelId, videos[videos.length - 1]);
        console.log(`YouTube: primera consulta del canal ${channelId}. Se guardó el último video sin avisarlo.`);
        return;
      }

      const pending = videos
        .filter(video => video.publishedAt.getTime() > mark.lastPublishedAt.getTime() && video.id !== mark.lastVideoId)
        .slice(-MAX_ANNOUNCEMENTS_PER_POLL);

      for (const video of pending) {
        /* If the send fails the error propagates: the mark is not moved, so the video is retried on the next poll. */
        await videosChannel.send({ embeds: [buildVideoEmbed(video.id)], allowedMentions: { parse: [] } });
        await saveMark(channelId, video);
      }
    } catch (error) {
      logPollError(error);
    } finally {
      running = false;
    }
  };
}

module.exports = { createPoller };
