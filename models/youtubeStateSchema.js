/**
 * @file Mongoose model "YoutubeState" (collection "youtubestates"). One document per watched YouTube channel,
 * written by services/youtubeNotifier.js after a video is announced. It stores the newest announced video so
 * that a restart does not announce the same video again, and a failed send is retried on the next poll.
 *
 * Fields:
 *   _id             {String}  the YouTube channel ID (config.youtubeChannelId when it was written).
 *   lastVideoId     {String}  ID of the newest video that was announced.
 *   lastPublishedAt {Date}    publish time of that video, used to decide which videos are newer.
 *   updatedAt       {Date}    when this document was last written.
 */
const mongoose = require('mongoose');

/* Schema definition; the fields are described in the file header. */
const youtubeStateSchema = new mongoose.Schema({
    _id: { type: String },
    lastVideoId: { type: String },
    lastPublishedAt: { type: Date },
    updatedAt: { type: Date }
});

/* Explicit collection name, so the model does not depend on mongoose pluralization. */
module.exports = mongoose.model('YoutubeState', youtubeStateSchema, 'youtubestates');
