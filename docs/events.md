# Events

This document covers the Discord event listeners in `events/` and `events/auditored/`:
how they are loaded, what each one does, and how interactions, prefix commands,
welcome messages, tickets and the YouTube notifier flow through them.

Audit logging is documented separately in [audit-logs.md](audit-logs.md).

## How events are loaded

`index.js` calls `loadEvents(client)` from `handlers/eventHandler.js` after the client
is created and before it logs in. The loader:

1. Reads every `.js` file in `events/` and then in `events/auditored/` (directory order).
2. Requires each file. Files that throw are logged and skipped.
3. Skips modules without a `name` or without an `execute` function.
4. Registers each module with `client.once` when `once: true`, otherwise `client.on`,
   using `event.name` as the Discord event name.
5. Calls `event.execute(...discordArgs, client)`. The bot client is always the last argument.

Because `execute` receives the client last, a handler's signature is either
`execute(interaction, client)` or, when it does not need the client, `execute(interaction)`.

Several files can bind to the same Discord event. For example, `interactionCreate` has
three listeners, and `messageCreate` has two. Each listener runs independently, in the
order the files were read.

The two `messageCreate` listeners are intentional and do not conflict (verified):
`events/messageCreate.js` handles AFK and prefix commands, and
`events/auditored/messageCreate.js` only stores a copy of the message in MongoDB. They
share no state, neither replies on behalf of the other, and both skip bot authors.
Prefix-command messages are stored by the audit listener like any other message.

### What happens to errors in listeners

discord.js creates the client with `captureRejections: true` (`BaseClient`). When a
listener's returned promise rejects (an error thrown in, or awaited by, `execute`),
Node re-emits it as the client's `error` event, which `events/errorCreate.js` handles
(console log plus an embed). So a missing try/catch around **awaited** code is logged,
not fatal.

Promises that are **not awaited** (for example `channel.delete()`, `logChannel.send()`,
`interaction.reply()` without `await`) and code inside `setTimeout`/`setInterval`
callbacks are outside that mechanism. Their rejections are unhandled rejections, and
on Node 15+ the default mode (`--unhandled-rejections=throw`) terminates the process.
The bot runs on Node 24 and registers no `process.on('unhandledRejection')` handler, so
any such failure (a closed DM, a missing permission, a deleted channel) takes the whole
bot down, together with every in-memory timer (jail releases, temporary bans).

Event listeners that are not in `events/` are in `index.js`: a `ready` listener that
logs the startup message and registers slash commands with the REST API, and the
Mongo and login sequence (`connectMongo()`).

**`ready` versus `clientReady`** (verified in `node_modules/discord.js` 14.27.0): the
client event was renamed to `clientReady` (`Events.ClientReady === 'clientReady'`).
`WebSocketManager.triggerClientReady()` still emits `'ready'` first and then
`'clientReady'`; when a `'ready'` listener exists it prints a one-time
`DeprecationWarning` ("will only emit under that name in v15"). Both `index.js` and
`events/youtubeVideos.js` use the string `'ready'`, so they work on 14.27 but will stop
firing on discord.js v15. Switching both to `Events.ClientReady` is a safe change on
14.27.

## Summary

| File | Discord event | Loader | Purpose |
| --- | --- | --- | --- |
| `events/interactionCreate.js` | `interactionCreate` | `on` | Slash-command autocomplete and execution, with timing logs and error replies |
| `events/buttonInteraction.js` | `interactionCreate` | `on` | Ticket buttons: close, confirm close, cancel close, claim |
| `events/selectMenuInteraction.js` | `interactionCreate` | `on` | Ticket-type select menu: creates a private ticket channel |
| `events/messageCreate.js` | `messageCreate` | `on` | AFK handling and prefix command dispatch |
| `events/guildMemberAdd.js` | `guildMemberAdd` | `on` | Welcome embed for new members, from the database |
| `events/youtubeVideos.js` | `ready` | `once` | Polls YouTube every 5 minutes and announces new uploads |
| `events/errorCreate.js` | `error` | `on` | Logs client errors to the console and to a log channel |
| `events/auditored/channelCreate.js` | `channelCreate` | `on` | Audit embed for new channels |
| `events/auditored/channelDelete.js` | `channelDelete` | `on` | Audit embed for deleted channels |
| `events/auditored/channelUpdate.js` | `channelUpdate` | `on` | Audit embed for name, category, NSFW, slowmode, bitrate and user-limit changes |
| `events/auditored/messageCreate.js` | `messageCreate` | `on` | Stores guild messages in the database for later audit (no output) |
| `events/auditored/messageDelete.js` | `messageDelete` | `on` | Audit embed for deleted messages, using the stored copy |
| `events/auditored/messageUpdate.js` | `messageUpdate` | `on` | Audit embed for edits (before and after) |
| `events/auditored/messageBulkDelete.js` | `messageBulkDelete` | `on` | Audit summary for bulk deletes (count only) |

## Interaction routing

Discord sends every button, select menu, slash command and autocomplete request as one
`interactionCreate` event. Three listeners receive it. Each one checks the interaction
type and returns early if it is not its own, so each interaction is handled once.

```mermaid
flowchart TD
    D[Discord: interactionCreate] --> A[interactionCreate.js]
    D --> B[buttonInteraction.js]
    D --> S[selectMenuInteraction.js]
    A -->|isAutocomplete| AC[command.autocomplete]
    A -->|isChatInputCommand| CMD[command.execute]
    A -->|other types| X1[ignored]
    B -->|isButton, customId ticket_*| BT{action}
    B -->|other| X2[ignored]
    BT -->|close| BC[ask confirmation]
    BT -->|closeConfirm| BD[delete channel]
    BT -->|closeCancel| BX[delete confirm message]
    BT -->|claim| BCL[claim: permission overwrites]
    S -->|isStringSelectMenu, value ticket_*| ST[create ticket channel]
    S -->|other| X3[ignored]
```

Notes:

- There is no double handling. `interactionCreate.js` only acts on autocomplete and
  chat-input commands. `buttonInteraction.js` only acts on buttons, and
  `selectMenuInteraction.js` only acts on string select menus.
- Modals and context menus are not handled by any listener.
- Slash commands are registered with Discord in `index.js` (guild-scoped). The command
  objects live in `client.commands`, keyed by name.

## `interactionCreate.js` (slash commands)

1. Autocomplete: looks up `client.commands` by `commandName`, calls its `autocomplete()`
   if it exists, and logs errors without replying.
2. Chat input: looks up the command. If it is missing, logs an error and returns
   without a reply, so the user sees Discord's "application did not respond".
3. Runs `command.execute(interaction, client)` and measures the time it takes.
   - Above 1.8 s: logs a warning. Discord's limit is 3 s.
   - Otherwise: logs the response time.
   - The subcommand name, if any, is included in the log line.
4. On error, replies with a generic error message, or follows up if the command
   already replied or deferred.

## `buttonInteraction.js` (ticket buttons)

Button `customId`s have the form `ticket_<action>`. Actions:

| customId | Effect |
| --- | --- |
| `ticket_close` | Replies with a confirm and cancel pair. Refuses if the bot cannot delete the channel. |
| `ticket_closeConfirm` | Replies "Cerrando ticket..." and deletes the channel. No transcript is saved. |
| `ticket_closeCancel` | Replies "Continua con el ticket!" and deletes the confirm message. |
| `ticket_claim` | Staff only (role in `config.MOD_ROLES`). Gives the claimer write access, denies write access to the staff roles, and replaces the buttons with a disabled "claimed by" label and a close button. |

The claim flow relies on Discord's precedence rules. The claimer's user-level overwrite
(`SendMessages: true`) wins over the role overwrites that deny `SendMessages`.
`permissionOverwrites.edit()` merges into each existing role overwrite, so the staff
roles keep `ViewChannel`, `ReadMessageHistory`, `AddReactions` and the other bits from
ticket creation: other staff can still read the ticket, but not write. Members with
`Administrator`, and the ticket opener (own member overwrite), are unaffected. There is
no unclaim.

No try/catch wraps these handlers. Awaited failures go to the client `error` event; the
un-awaited `reply`, `delete` and `update` calls produce unhandled rejections (see "What
happens to errors in listeners").

## `selectMenuInteraction.js` (ticket creation)

1. The select menu (`ticket_types`, created by `commands/utility/setTicketsConfig.js`)
   sends `ticket_<type>`, where the types are `doubt`, `report`, `bug` and `appeal`.
2. Duplicate check: if a cached channel name contains `<type>-<username>`, replies with
   a link to that channel and stops. The comparison lowercases both sides, and current
   Discord usernames are lowercase, so a user's own ticket is normally found. Because it
   is a substring match over all channels, a short username is also "found" inside a
   longer one (`ana` in `ticket-doubt-anabel`), and that user is refused. Needs runtime
   check: whether Discord's channel-name normalization alters `.` or legacy usernames,
   which would hide the user's own ticket and allow duplicates.
3. Creates a text channel named `ticket-<type>-<username>` under
   `config.TICKETS_CATEGORY_ID`. Permission overwrites:
   - Each `config.MOD_ROLES` role that exists in the guild: view, send, attach, embed,
     history, reactions and similar.
   - The opener: the same permissions.
   - `@everyone`: denied `ViewChannel`.
4. Replies to the user with the channel mention (ephemeral), then posts an embed with
   Claim and Close buttons in the new channel.

The channel is created before the reply, and the interaction is not deferred. See the
known issues below.

## `messageCreate.js` (AFK and prefix commands)

Runs for every message from a non-bot author that has text content.

### AFK

- If the author is AFK, clears the AFK state and replies with a confirmation embed.
  This happens for any message, including prefix commands.
- For each mentioned user who is not a bot, not the author, and AFK, replies with an
  embed showing the minutes since the AFK timestamp and the reason.

AFK state is held in `services/afkService.js`, which loads the `AFK` collection at
startup and keeps it in memory.

### Prefix parsing

1. `findPrefix()` gets the prefixes for the guild from `services/prefixService.js`.
   - If the guild has its own prefix (stored in the `Prefix` collection and cached),
     that prefix is the only one that works there.
   - Otherwise (or in DMs), `config.PREFIX` is used. It can be a string or an array.
   - Prefixes are sorted longest first, and the first one the content starts with wins.
2. The text after the prefix is trimmed and split on whitespace. The first token,
   lowercased, is the command name. The rest are the arguments.
3. The command is looked up in `client.commands` by name, then by `aliases`.
4. Calls `command.executeMessage(message, args, client)`. If it is missing, falls back
   to `command.execute(message, args, client)`. Errors are logged, and the user gets a
   generic error reply.

`index.js` attaches an `executeMessage` to every command. For slash-only commands it
uses `utils/interactionCompat.js` to build a fake interaction from the message. The
`command.execute(message, ...)` fallback is **unreachable** (verified): every loaded
command that has `execute` also gets `executeMessage` in `index.js`, and a command with
neither falls through to the "no está implementado" reply instead.

## `guildMemberAdd.js` (welcome)

1. Reads the `Welcome` document for the guild (`guildId`, `channelId`, `message`, `image`).
   Without a document, nothing happens.
2. Looks up the channel in the cache. If it is not cached, nothing happens.
3. Replaces the first `{usuario}` in the message with a mention of the member.
4. Sends an embed (title "Bienvenido", green) with the text. If `image` is true, the
   member's avatar is used as the thumbnail. The content is also a mention, so the
   member is pinged.

## `youtubeVideos.js` (YouTube notifier)

- Event: `ready`, registered once. Runs after login. No other listener depends on it.
- Config: `config.youtubeChannelId` (channel to watch) and `config.videosChannel`
  (channel to announce in), both in `config.json`. The API key is read from
  `process.env.YOUTUBE_API_KEY`, which comes from `.env`. It is not read from `config.json`.
- Startup checks: if the videos channel is not cached, or the key is missing, logs an
  error and does not poll.
- Polling: calls `search.list` (part `snippet`, order `date`, type `video`,
  `maxResults` 1) on the YouTube Data API v3. The first poll runs immediately, then
  `setInterval` runs every 5 minutes. The interval is never cleared.
- Deduplication: the video ID is compared with `lastVideoId`, which is kept in memory.
  An embed is posted only when the ID changes.
- Persistence: none. `lastVideoId` starts as `null`, so the first poll after every
  restart announces the current latest video again.
- Errors: the API's error message is logged (status and message). Network errors are
  logged with the error message. The interval continues.
- Quota: each poll calls `search.list`, which Google documents as 100 quota units per
  call. At 5-minute intervals that is about 288 calls per day, or about 28,800 units.
  The default daily quota for a project is 10,000 units, so the default quota runs out
  after about 100 polls (roughly 8 hours) and later polls fail with HTTP 403
  `quotaExceeded` until the daily reset. Needs runtime check: the project's actual quota
  in the Google Cloud console (it may have been raised). `playlistItems.list` on the
  channel's uploads playlist costs 1 unit per call and would fit easily.

## `errorCreate.js` (client errors)

Handles discord.js's `error` event. Logs the error with `console.error`, then posts an
embed with `error.message` to a log channel. The channel ID is hardcoded in the file
(`<ERROR_CHANNEL_ID>` placeholder here), not read from `config.json`, and it is a
different channel from `LOG_CHANNEL_ID` (verified). It should become a config key
(`LOG_CHANNEL_ID` or a new `ERROR_CHANNEL_ID`). Nothing is posted if the channel is not
cached.

## Known issues

These are also listed in the code comments where relevant. They are not fixed here.

- `youtubeVideos.js`: the 5-minute interval may exceed the default daily YouTube quota,
  and the first poll after every restart re-announces the latest video.
- `youtubeVideos.js`: `lastVideoId` is set before the send, so a failed send is not
  retried.
- `selectMenuInteraction.js`: the ticket channel is created before the interaction is
  answered, without `deferReply()`, and without a `.catch()`. If creation is slow or
  fails, the user gets no reply.
- `buttonInteraction.js`: channel and message deletes and the `update()` call are not
  awaited, and there is no try/catch. An error becomes an unhandled promise rejection,
  which terminates the process.
- `guildMemberAdd.js`: the database read is not wrapped in try/catch (goes to the client
  `error` event); the send is not awaited (unhandled rejection, terminates the process).
- `interactionCreate.js`: an unknown command gets no reply. The error branch's reply is
  not wrapped, so an expired interaction rejects inside the catch.
- `errorCreate.js`: hardcoded channel ID. The send is not awaited.
- `messageCreate.js`: the AFK and prefix handling run on the same event. A guild-specific
  prefix replaces the defaults in that guild.
- Unhandled rejections: `index.js` has no `unhandledRejection` handler. Verified on the
  installed Node.js 24: an unhandled rejection prints the error and exits the process
  with code 1. Every un-awaited, uncaught Discord call listed above is therefore a
  potential crash. A supervisor (pm2, systemd, the host's restart policy) is the only
  thing that brings the bot back, and in-memory timers are lost.
