# Audit logs

The audit system posts a log of channel and message activity to one configured text
channel. It is built from the listeners in `events/auditored/`, the helper in
`utils/auditHelper.js`, and the `messageSchema` collection.

## What is logged

| Discord event | File | Embed content | Executor source |
| --- | --- | --- | --- |
| `channelCreate` | `events/auditored/channelCreate.js` | "creó el canal" with a link to the channel | Guild audit log (`ChannelCreate`) |
| `channelDelete` | `events/auditored/channelDelete.js` | "eliminó el canal" with the channel name and ID | Guild audit log (`ChannelDelete`) |
| `channelUpdate` | `events/auditored/channelUpdate.js` | "editó" with the changed fields (before to after) | Guild audit log (`ChannelUpdate`) |
| `messageDelete` | `events/auditored/messageDelete.js` | "eliminó un mensaje" with the message text | Message author (stored copy), not the person who deleted it |
| `messageUpdate` | `events/auditored/messageUpdate.js` | "editó un mensaje" with before and after text | Message author (stored copy) |
| `messageBulkDelete` | `events/auditored/messageBulkDelete.js` | "se borraron N mensajes de golpe" in a channel | None (no author in the embed) |

`channelUpdate` compares only: name, category (`parentId`), NSFW, slowmode
(`rateLimitPerUser`), bitrate and user limit. Permission overwrites, topic and
position are not compared, so those changes are not logged. The audit log is queried
only when one of the compared fields changed.

`messageUpdate` ignores edits where the text did not change. This covers embed
resolution, pins and reactions.

Bot authors are not logged for messages. Messages in the audit channel are not logged.

### Not audited

Only the events above have listeners. The following Discord events are not handled
anywhere in the repository (checked against the `events/` file list and the
`client.on` / `client.once` calls):

- Members: ban and unban (`guildBanAdd`, `guildBanRemove`), kick and leave
  (`guildMemberRemove`), role changes and nickname changes (`guildMemberUpdate`).
- Roles: create, update and delete (`roleCreate`, `roleUpdate`, `roleDelete`).
- Guild settings (`guildUpdate`), emojis and stickers, webhooks, invites, and
  scheduled events.
- Voice state changes.
- Thread events and forum post events.
- Timeouts (`guildMemberUpdate` with `communicationDisabledUntil`).

This is the "missing" list. It can be extended by adding a file to
`events/auditored/` that uses `findExecutor` and `sendAudit` as the existing ones do.

## Where the audit channel comes from

The audit channel is a single ID stored in `config.json` under `AUDITORY_CHANNEL_ID`.
It is not stored per guild in the database.

- It is read by `getAuditoryChannel()` in `utils/auditHelper.js` and by the message
  listeners (to skip their own channel).
- It is changed by the `/set_auditory_channel` command
  (`commands/utility/setAuditoryChannel.js`). That command writes `config.json` to disk.
- The running process keeps its own copy of the config object in `auditHelper.js`,
  which is not updated by the command. A changed channel is used only after a
  restart. Verified from the code: `auditHelper.js` and the listeners share the cached
  `require('../config.json')` object, and the command edits a separate
  `JSON.parse(fs.readFileSync(...))` copy and writes it to disk without touching the
  cached object.
- If the channel ID is not found in the guild cache, an error is logged that tells
  the admin to run `/set_auditory_channel`, and nothing is sent.

## Embed format

`buildEmbed()` in `utils/auditHelper.js` creates every audit embed:

- Color: `0x1f99e3` for all audit embeds.
- Description: `<@executor>` followed by the action text. Without an executor, only
  the action text.
- Author: the executor's username and avatar, when an executor exists.
- Footer: `ID de Autor: <executor ID> | ID del canal: <channel ID>` for channel events,
  or `ID de Autor: <author ID> | ID de mensaje: <message ID>` for message events.
  Bulk deletes use `Mensajes afectados: <count>`.
- Timestamp: the time the embed was built.

Example footer (placeholder values):

```
ID de Autor: <USER_ID> | ID del canal: <CHANNEL_ID>
```

## The `auditHelper` utility

`utils/auditHelper.js` exports:

- `AuditLogEvent`: re-export of discord.js's `AuditLogEvent` enum.
- `getAuditoryChannel(guild)`: returns the configured channel from the cache, or `null`.
- `findExecutor(guild, { type, targetId })`: finds the audit log entry for one target.
  - Fetches the guild's audit log for `type`, with `limit: 6`.
  - Returns the first entry whose `targetId` (or `target.id`) matches.
  - Rejects entries older than 10 seconds and entries made by this bot (executor is a
    bot whose ID is `CLIENT_ID`).
  - It also has the check `entry.executorId === entry.target?.botId`. In discord.js
    14.27 no audit-log target type that this code requests (channels, users) has a
    `botId` property, and `executorId` is a string or `null`, never `undefined`, so
    this comparison is always false: it is dead code. The comment above it ("the bot
    itself does not generate audit entries") is also wrong; the bot does generate
    entries (for example when it creates ticket channels), and those are filtered by
    the `CLIENT_ID` check on the next line, which is the one that does the work.
  - Returns `null` if the audit log cannot be read, which is logged.
- `sendAudit(guild, embed)`: sends the embed to the audit channel. Returns `true` or
  `false` and logs errors. It does not throw.
- `buildEmbed({ executor, color, description, footer })`: builds the embed object.

### Caching and rate limits

Discord allows 5 `fetchAuditLogs` requests every 5 seconds per guild. To stay under
that, `findExecutor` caches the last result per guild for 1.2 seconds.

The cache is keyed by guild only. It does not include the audit log type, and
`pickEntry` does not compare `entry.action` with the requested type. The fetch is
filtered by type, so a cached page holds entries of one type only. If a second lookup
for a different type happens within 1.2 seconds in the same guild, it reuses that page:

- if the page has no entry for the target, the lookup returns `null` and the event is
  **not logged at all**;
- if the same channel appears in it (for example a channel created and then renamed or
  deleted within 1.2 s), the entry of the **wrong action** is returned and its executor
  is shown.

This happens deterministically whenever two channel events of different types hit the
same guild within 1.2 s (bulk channel setup, cloning a channel, a create followed by a
move into a category). Needs runtime check: how often that occurs on the live server.

## Message storage

`events/auditored/messageCreate.js` saves every non-bot guild message to the
`Message` collection (`models/messageSchema.js`). Each document has the message ID,
content, author ID, author tag, channel ID, channel name and guild ID.

The stored copy was meant to let `messageDelete` and `messageUpdate` show the text
and author for messages that are not in the Discord cache. **It cannot do that with
the current client options.** `index.js` does not enable `Partials.Message` (the line
is commented out), and in discord.js 14.27 the `MessageDelete`, `MessageUpdate` and
`MessageDeleteBulk` actions emit their events only for messages found in the cache.
Deletes and edits of uncached messages (anything from before the last restart, or
evicted from the default 200-message-per-channel cache) produce no event, so the
stored copy is never consulted for them. For cached messages the stored text equals
the cached text. In practice the collection adds privacy cost without adding audit
coverage, until `Partials.Message` is enabled.

- Size cap: `MAX_DOCS = 50000`. About 2% of messages trigger a count. If the count is
  over the cap, the oldest documents (by `_id`) are deleted.
- Duplicates: the schema has no unique index on `messageID`, and no other code
  creates one. A repeated event can insert a second document. The code checks for
  error 11000, but MongoDB will not raise it without the index, so that branch is dead.
  Needs runtime check: whether an index was created by hand in the live database
  (`db.messages.getIndexes()`).
- Stored records are removed when the message is deleted (`messageDelete`) or bulk
  deleted (cached messages only).

## Limitations

- Uncached messages: deletes and edits of messages that are not in the discord.js
  cache are not reported at all (no event is emitted without `Partials.Message`). The
  "(contenido no disponible)" fallback in the code is effectively unreachable.
- Attachments and embeds are not stored. Only the text content is saved, so
  attachments in deleted messages are not shown.
- Message deletes by moderators are shown with the message author as the executor.
  `messageDelete` does not query the audit log, so the person who deleted the message
  is not shown.
- Bulk deletes: the count and the deletion of stored copies use only the messages
  discord.js has cached. Verified in discord.js 14.27 (`MessageDeleteBulkAction`):
  uncached IDs are absent from the collection, and when none of the deleted messages is
  cached the event is not emitted at all. Stored copies of uncached messages stay in
  the collection until the size cap removes them.
- Audit log timing: an entry must be less than 10 seconds old. If Discord writes the
  entry late, it is not matched and nothing is posted. The event is then not logged.
- Rate limits: each channel event can make one audit log request (see caching above).
- Retention: stored message content has no expiry. Only the size cap removes it.
  Plain text is stored in MongoDB. Review this against the community's privacy
  expectations.
- The audit channel ID is global, not per guild. For any other guild, the channel
  lookup fails and a logged error is written, so nothing is posted there.

## Missing / suggested

- Add listeners for the events listed under "Not audited", most importantly
  `guildBanAdd`, `guildMemberRemove` (kick detection through the audit log),
  `guildMemberUpdate` (role, nickname and timeout changes) and `roleCreate` /
  `roleUpdate` / `roleDelete`.
- Use the audit log `executor` for `messageDelete` (`AuditLogEvent.MessageDelete`),
  so moderator deletes show the moderator.
- Add a unique index on `messageID` in `models/messageSchema.js`, so duplicates cannot
  be stored.
- Enable `Partials.Message` (and handle partial messages in the listeners), or drop the
  message store; today it cannot serve its purpose.
- Key the `findExecutor` cache by guild and type.
- Read the audit channel from the database per guild, or reload `config.json` after
  `/set_auditory_channel`, so a change takes effect without a restart.
- Add a retention policy (TTL index or periodic cleanup) for stored messages.
- Include permission overwrite and topic changes in `channelUpdate`.
- Wrap the database and send calls in listeners with error handling that does not
  produce unhandled promise rejections.
