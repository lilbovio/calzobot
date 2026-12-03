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
callbacks are outside that mechanism. Their rejections are unhandled rejections. On
Node 15+ the default would terminate the process, so `services/errorReporter.js`
(installed by `index.js`) registers a `process.on('unhandledRejection')` handler that
prints `[unhandledRejection]` and the error, DMs it to the owner and keeps the bot
running. It is a safety net: the listeners in this folder await or `.catch()` their
Discord calls. Its `uncaughtException` handler reports the error and then exits with
code 1, as Node would. A failed `client.login()` at startup is not left to the logger:
`index.js` catches it and exits with code 1. See [error-reporting.md](error-reporting.md).

`events/moderationScheduler.js` listens to `Events.ClientReady` once and starts
`services/moderationScheduler.js`, which releases expired jails and lifts expired
temporary bans every minute (see [moderation.md](moderation.md), section 4.3).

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
| `events/jailRejoin.js` | `guildMemberAdd` | `on` | Re-applies the jail roles to a member who rejoins during an active jail, and logs it |
| `events/jailRoleGuard.js` | `guildMemberUpdate` | `on` | Removes roles added to a jailed member in the first 10 minutes after they join (auto-roles, onboarding) |
| `events/youtubeVideos.js` | `ready` | `once` | Polls YouTube every 5 minutes and announces new uploads (`services/youtubeNotifier.js`) |
| `events/errorCreate.js` | `error` | `on` | Logs client errors to the console and to a log channel |
| `events/moderationScheduler.js` | `clientReady` | `once` | Starts the moderation scheduler (jail releases, temporary-ban expiries) |
| `events/auditored/channelCreate.js` | `channelCreate` | `on` | Audit embed for new channels |
| `events/auditored/channelDelete.js` | `channelDelete` | `on` | Audit embed for deleted channels |
| `events/auditored/channelUpdate.js` | `channelUpdate` | `on` | Audit embed for name, category, NSFW, slowmode, bitrate and user-limit changes |
| `events/auditored/messageCreate.js` | `messageCreate` | `on` | Stores guild messages in the database for later audit (no output; copies expire after 14 days) |
| `events/auditored/messageDelete.js` | `messageDelete` | `on` | Audit embed for deleted messages, using the stored copy (also for uncached messages, through `Partials.Message`) |
| `events/auditored/messageUpdate.js` | `messageUpdate` | `on` | Audit embed for edits (before and after; uncached messages use the stored copy) |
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
   already replied or deferred. Both calls have a `.catch`, so an expired interaction
   does not throw out of the handler.

## `buttonInteraction.js` (ticket buttons)

Button `customId`s have the form `ticket_<action>`. Actions:

| customId | Effect |
| --- | --- |
| `ticket_close` | Staff or the ticket opener only. Replies with a confirm and cancel pair. Refuses if the bot cannot delete the channel. |
| `ticket_closeConfirm` | Staff or the ticket opener only (checked again). Replies "Cerrando ticket..." and deletes the channel. No transcript is saved. |
| `ticket_closeCancel` | Replies "Continua con el ticket!" and deletes the confirm message. |
| `ticket_claim` | Staff only (`isStaff`: `OWNER_ID` or a role in `config.MOD_ROLES`). Gives the claimer write access, denies write access to the staff roles, and replaces the buttons with a disabled "claimed by" label and a close button. |

The claim flow relies on Discord's precedence rules. The claimer's user-level overwrite
(`SendMessages: true`) wins over the role overwrites that deny `SendMessages`.
`permissionOverwrites.edit()` merges into each existing role overwrite, so the staff
roles keep `ViewChannel`, `ReadMessageHistory`, `AddReactions` and the other bits from
ticket creation: other staff can still read the ticket, but not write. Members with
`Administrator`, and the ticket opener (own member overwrite), are unaffected. There is
no unclaim.

The opener is read from the channel topic, which must start with `ticket-owner:<userId>`
(written by `selectMenuInteraction.js`). Anyone else gets the ephemeral "Solo el staff o
quien abrió el ticket puede cerrarlo." Tickets created before the marker existed have no
opener in the topic, so only staff can close them. Only members with Manage Channels can
edit the topic; if the marker is removed, the ticket becomes staff-only to close.

The handlers run inside one try/catch and await their Discord calls. On error the
failure is logged and the user gets an ephemeral "Ocurrió un error al procesar este
botón" (a follow-up if the button was already answered). The one fire-and-forget call,
deleting the confirmation message on cancel, has its own `.catch`.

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
   `config.TICKETS_CATEGORY_ID`, with the topic `ticket-owner:<userId>` (the opener's
   ID, read by `buttonInteraction.js` for the close check). Permission overwrites:
   - Each `config.MOD_ROLES` role that exists in the guild: view, send, attach, embed,
     history, reactions and similar.
   - The opener: the same permissions.
   - `@everyone`: denied `ViewChannel`.
4. Edits the reply with the channel mention, then posts an embed with Claim and Close
   buttons in the new channel (a failed post is only logged).

The interaction is deferred (ephemeral) before step 2, so channel creation can take
longer than Discord's 3-second limit, and every answer is an `editReply`. A failure
after the deferral is logged and the user gets "Ocurrió un error al crear tu ticket".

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
     DMs do not reach the bot in practice: the `DirectMessages` intent is not requested
     (`Partials.Channel` in `index.js` does not change that).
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

## `jailRejoin.js` (re-jail on rejoin)

A second, independent `guildMemberAdd` listener; the welcome message still runs. It closes the leave-and-rejoin jail evasion (known issue N3). Needs the `GuildMembers` intent, which `index.js` already requests.

1. Reads the `Jail` record for the member in that guild. No record, or `liberacion` already passed (the scheduler releases it): nothing happens.
2. Calls `applyJailState()` from `services/moderationScheduler.js`, which sets the roles to the same list `/jail` uses (`jailRoleIds()`). `rolesPrevios` is never changed.
3. Posts an embed to `LOG_CHANNEL_ID` if the channel is cached: "Usuario re-jaileado al volver a entrar" when the roles were set, or a warning asking to check the bot's permissions when `roles.set` failed.
4. When the roles were set, one more check 15 s later (`recheckJailState`): it re-reads the record (skipped if the member was freed or the sentence ended), and if roles other than the jail roles appeared meanwhile (another bot's auto-role), sets the jail roles again and logs a console warning. The timer is `unref()`ed.

Every error (database, Discord) is caught and logged, so nothing reaches the client `error` event. See [moderation.md](./moderation.md) section 4.5.

## `jailRoleGuard.js` (roles added after a rejoin)

A `guildMemberUpdate` listener for roles added later than the 15 s recheck above (known issue N6 b: auto-role bots that wait for membership screening, Discord onboarding). Needs the `GuildMembers` intent, which `index.js` requests; members who joined are in the cache, so no partials are needed. Checks, cheapest first:

1. Bots are ignored. Only members who joined in the last 10 minutes (`joinedTimestamp`) are checked, so staff changes on long-standing members are never touched.
2. Only roles added by this update count, minus `@everyone`, the jail role, the persistent role and managed roles (the bot cannot remove those). The update made by `applyJailState()` adds only jail roles, so the guard does not loop.
3. Skipped while `releaseJail()` is restoring that member's roles (`isReleasing()`), so `/free` is not undone. Skipped while MongoDB is down (`isDbReady()`).
4. Same lookup as `jailRejoin.js`: a `Jail` record whose `liberacion` is still in the future. Then `applyJailState()` sets the jail roles again and a console line lists the removed roles. Nothing is posted to `LOG_CHANNEL_ID`.

Every error is caught and logged.

## `youtubeVideos.js` (YouTube notifier)

- Event: `ready`, registered once. Runs after login. No other listener depends on it. The poll logic is in
  `services/youtubeNotifier.js`.
- Config: `config.youtubeChannelId` (channel to watch) and `config.videosChannel`
  (channel to announce in), read on every poll. The API key is read from
  `process.env.YOUTUBE_API_KEY`, which comes from `.env`. It is not read from `config.json`.
- Startup checks: if the videos channel is not cached, logs an error and keeps polling. If the key is
  missing, logs an error and does not poll.
- Polling: the first poll runs immediately, then `setInterval` runs every 5 minutes. A poll is skipped
  without an API call while the videos channel or `youtubeChannelId` is missing, MongoDB is
  disconnected, or the previous poll is still running.
- API calls: `channels.list` (part `contentDetails`) gives the channel's uploads playlist, once per
  channel per start. Each poll then calls `playlistItems.list` on that playlist (10 items), and the
  results are sorted by `videoPublishedAt`.
- Quota: both calls cost 1 unit, so about 288 units per day, against a default daily quota of 10,000.
  The old `search.list` call cost 100 units per poll.
- State: the last announced video and its publish time are stored in the `youtubestates` collection
  (`models/youtubeStateSchema.js`, `_id` = YouTube channel ID) and kept in memory.
- First poll of a channel (nothing stored): the newest video is recorded and **not** announced. This
  also applies after `youtubeChannelId` changes to a channel never watched before.
- Announcing: videos published after the stored one are posted oldest first, at most the 3 newest per
  poll; older ones in a backlog are skipped.
- A video is recorded only after its message was sent, so a failed send is retried on the next poll.
  If the send works but the database write fails, the memory copy prevents a repeat until a restart.
- Errors: the API's error message is logged (status and message). Other errors are logged with the
  error message. The interval continues.

## `errorCreate.js` (client errors)

Handles discord.js's `error` event. Logs the error with the original `console.error`
(the owner DM comes from the reporter's own `error` listener, see
[error-reporting.md](error-reporting.md), so it is not sent twice), then posts an
embed with `error.message` to a log channel. The channel ID is hardcoded in the file
(`<ERROR_CHANNEL_ID>` placeholder here), not read from `config.json`, and it is a
different channel from `LOG_CHANNEL_ID` (verified). It should become a config key
(`LOG_CHANNEL_ID` or a new `ERROR_CHANNEL_ID`). Nothing is posted if the channel is not
cached.

## Known issues

These are also listed in the code comments where relevant. The last item records what was fixed.

- `guildMemberAdd.js`: the database read is not wrapped in try/catch (goes to the client
  `error` event). The send is not awaited but has a `.catch`.
- `interactionCreate.js`: an unknown command gets no reply.
- `errorCreate.js`: hardcoded channel ID. The send is not awaited but has a `.catch`.
- `messageCreate.js`: the AFK and prefix handling run on the same event. A guild-specific
  prefix replaces the defaults in that guild.
- Unhandled rejections are logged by `index.js` and no longer stop the bot (fixed in
  `fix/moderation-reliability`, H1). The ticket events, `guildMemberAdd.js`,
  `errorCreate.js` and `interactionCreate.js` were fixed in the same branch.
