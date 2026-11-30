# Settings service

`services/settingsService.js` keeps the editable bot settings in MongoDB, so the slash commands and the web dashboard can change them and the bot applies the change without a restart. The collections are shared with the dashboard; their names and fields are fixed in `dashboard/CONTRACT.md`.

## Keys

`SETTINGS_KEYS` in `models/guildSettingsSchema.js` is the only list of editable keys: `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId` (strings or `null`) and `MOD_ROLES` (array of role IDs). They keep the names they have in `config.json`.

## Collections

| Collection | Model | Content |
| --- | --- | --- |
| `guildsettings` | `models/guildSettingsSchema.js` | One document per guild (`guildId`, unique) with the keys above plus `updatedAt` and `updatedBy`. |
| `settingschanges` | `models/settingsChangeSchema.js` | Activity log: one document per changed key (`key`, `oldValue`, `newValue`, `actorId`, `actorTag`, `source`: `command`, `dashboard` or `import`, `createdAt`). TTL of 180 days. |
| `botstatuses` | `models/botStatusSchema.js` | One document, `_id: 'bot'`: `startedAt`, `lastSeen`, `ping`, `guildCount`, `memberCount`, `version`. |

## How the bot uses the values

Every module reads these keys at call time from the cached object returned by `require('../config.json')`. The service copies the MongoDB values onto that object (`Object.assign`), so no reader had to change. `index.js` also keeps its own startup snapshot of `config.json`; editable keys must never be read from that snapshot (the online embed uses the live object).

Fallback rule (`apply()`):

- a field with a value is used as is;
- a field set to `null` means "cleared": the key becomes `undefined` (`[]` for `MOD_ROLES`); readers treat a missing value as "not configured";
- only a field that is **absent** from the document falls back to the value `config.json` had when the process started.

`MOD_ROLES` is always an array on the config object.

## Exports

| Function | Behavior |
| --- | --- |
| `load(guildId)` | Reads the guild document and applies it. If there is none, imports the values from `config.json` (one `settingschanges` entry per imported key, source `import`); a duplicate-key error from a concurrent import reads the existing document instead. Throws on database errors. Called by `index.js` after `connectMongo` and before `client.login()`; a failure is logged and the `config.json` values stay in use. |
| `watch(guildId)` | Starts the live reload: a change stream on `guildsettings` (filtered to the guild) and one on `prefixes` that calls `prefixService.invalidate()`. A stream counts as up only after the server sends its first event; then a catch-up `load()` runs. On `error` or `close` the stream is dropped once (no duplicate listeners or streams) and reopened after 5 s, doubling up to 5 min. Polling of the guild document every 30 s runs from the start and is stopped while the guild stream is up. Never throws. |
| `update(guildId, changes, meta)` | Write path for the commands (`utils/configStore.updateConfig`). Validates the keys and types, throws at once if MongoDB is disconnected, saves with `$set` (plus `updatedAt`, `updatedBy`), writes one `settingschanges` entry per key whose value really changed (best effort) and applies the result locally right away. If the document does not exist yet, the upsert fills the other keys from `config.json`, like the import. |
| `startHeartbeat(client)` | Writes `botstatuses` (`_id: 'bot'`) at once and every 30 s. Skipped while MongoDB is disconnected; errors are logged. Started by `events/settingsHeartbeat.js` on `clientReady`. |

All timers are `unref()`'d, so they never keep the process alive on their own. Requiring the module opens no connection (the CI smoke test loads it).

## Replica set

Change streams need a replica set or sharded cluster (Atlas always is). On a standalone server the streams fail, a warning is logged once, and the bot reads the settings every 30 s instead. Prefix changes made by another process (the dashboard) then apply only after a restart (N15 in [known-issues.md](./known-issues.md)).
