/**
 * @file Mongoose model "Prefix" (MongoDB collection, default pluralization: "prefixes").
 * One document per guild that has a custom text-command prefix set with /setprefix.
 *
 * Fields:
 * | Field   | Type   | Required | Unique | Default | Meaning                                       |
 * |---------|--------|----------|--------|---------|-----------------------------------------------|
 * | guildId | String | yes      | yes    | -       | Discord guild ID. Unique index: one prefix per guild. |
 * | prefix  | String | yes      | no     | -       | Custom prefix (1-5 characters, validated by prefixService). |
 *
 * Guilds without a document use the defaults from config.json "PREFIX".
 */
const mongoose = require('mongoose');

/* Schema definition; fields are documented in the file header above. */
const prefixSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    prefix: { type: String, required: true }
});

module.exports = mongoose.model('Prefix', prefixSchema);
