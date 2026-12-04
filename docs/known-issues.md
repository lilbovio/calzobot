# Known issues

Prioritized list of bugs, security holes and missing features found during the documentation pass. Entries with a **Status** line were fixed (or partly fixed) in the branch named there. The others are unchanged.

- **Verified** means the claim was checked against the code and, where relevant, against the installed packages (discord.js 14.27.0, mongoose 8.24.4, discord-api-types 0.38.55, Node.js 24) with read-only checks.
- Line numbers refer to the files **as they are now**, with the documentation comments added. They move when code changes; search for the quoted code if they no longer match.
- Placeholders such as `<CHANNEL_ID>` stand for real values. No real ID, token or key is reproduced here.

Severity:

| Level | Meaning |
|---|---|
| Critical | Security hole or data loss |
| High | Feature broken, or the whole bot can go down |
| Medium | Wrong behavior in specific cases, or a privacy/robustness risk |
| Low | Cleanup, consistency, cosmetic |

---

## Critical

### C1. Any member can change the bot's configuration (Verified)

**Status: fixed in `fix/permissions`** (with Manage Server, `canManageGuild()`, instead of the `isStaff()` check suggested below: these are server settings, not moderation actions.)

- **Where:** `commands/utility/setAuditoryChannel.js:45`, `commands/utility/setTicketsConfig.js:52`, `commands/utility/setwelcome.js:47`.
- **What goes wrong:** none of the three commands calls `setDefaultMemberPermissions` or checks the caller. Any member can move the audit log to a channel they control (after a restart), redirect ticket creation and post the ticket panel anywhere, or replace the welcome message (with arbitrary text that pings every new member).
- **Fix:** add `.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)` **and** an in-code `isStaff()` check (the in-code check is needed because of C2).

### C2. Prefix mode ignores default member permissions; `/jail` is open to everyone (Verified)

**Status: fixed in `fix/permissions`**

- **Where:** `utils/interactionCompat.js` (whole file; no permission logic), `commands/moderation/jail.js:54` (`execute`, no check).
- **What goes wrong:** `setDefaultMemberPermissions` is enforced by Discord for slash commands only. The prefix path (`events/messageCreate.js` -> `createMessageHandler` -> `execute`) never checks it. `/jail` has no other check, so any member can run `<prefix>jail usuario:@someone tiempo:30d`, stripping the target's roles (up to the bot's role position). `/ban`, `/kick` (in-code `permissions.has`) and `/lock`, `/unlock` (in-code `MOD_ROLES`) are not affected.
- **Fix:** add an in-code `isStaff()` or `member.permissions.has(ModerateMembers)` check to `jail.js`; as a rule, every privileged command must check in `execute`, never rely on the builder alone.

### C3. Re-jailing destroys the saved roles, and the old timer releases early (Verified)

**Status: fixed in `fix/moderation-reliability`** (an existing record keeps `rolesPrevios`; only `liberacion`, `razon` and `timesJailed` change, and there are no timers to cancel. Line numbers below refer to the old code.)

- **Where:** `commands/moderation/jail.js:95` (snapshot), `:119-125` (update of the existing record), `:159` (timer).
- **What goes wrong:** jailing someone who is already jailed snapshots their current roles (the jail role, plus the persistent role) and overwrites `rolesPrevios`. The original roles are lost for good. The first timer is not cancelled: when it fires it deletes the new record and "restores" the jail-state roles, so the user ends up with the jail role, no record, and no further release.
- **Fix:** if a record exists, keep its `rolesPrevios` and only extend `liberacion`; keep timer handles in a `Map` keyed by guild+user and `clearTimeout` the old one (or see C4).

### C4. Jail releases and temporary-ban expiries live only in memory (Verified)

**Status: fixed in `fix/moderation-reliability`** (`services/moderationScheduler.js` polls the `Jail` and new `TempBan` collections once a minute, starting on ready. Temporary bans made before the deploy have no record and must be lifted by hand.)

- **Where:** `commands/moderation/jail.js:159`, `commands/moderation/ban.js:113`.
- **What goes wrong:** both use `setTimeout`. A restart (or a crash, see H1) loses every pending timer: jailed users stay jailed until someone runs `/free`, and temp-banned users stay banned forever. The jail record still exists, so the information is there, but nothing reads it at startup. Temp bans are not stored anywhere.
- **Fix:** store the expiry (jail already does; add a collection for temp bans) and, at startup and every minute, process every record whose time has passed.

### C5. Durations above about 24.8 days end immediately (Verified)

**Status: fixed in `fix/moderation-reliability`** (no `setTimeout`; `/jail` and `/ban` cap durations at 365 days and reject zero or negative ones.)

- **Where:** `commands/moderation/jail.js:159` (regex accepts any `Nd`), `commands/moderation/ban.js:113` (`ms()` accepts any value).
- **What goes wrong:** `setTimeout` takes a signed 32-bit delay. Node prints `TimeoutOverflowWarning` and sets the delay to 1 ms (checked on the installed Node 24). `/jail tiempo:30d` releases the user almost at once; `/ban tiempo:30d` unbans almost at once. `ms()` also accepts negative values (`-1h`), which fire at once too.
- **Fix:** cap the input (for example 28 days) or, better, use the persisted scheduler from C4.

### C6. Release deletes the jail record before restoring roles (Verified)

**Status: fixed in `fix/moderation-reliability`** (`releaseJail()` fetches the member, restores roles, then deletes the record. Saved roles that were deleted or that the bot cannot assign are skipped. If the restore still fails, for example because the bot cannot remove the jail role, the record is kept and retried every minute with an error in the console; nothing alerts the staff.)

- **Where:** `commands/moderation/jail.js:160-169`, `commands/moderation/free.js:47-59`.
- **What goes wrong:** `findOneAndDelete` runs first. If the member is not in the cache (left and rejoined, or never cached), or `roles.set` fails (role hierarchy, missing Manage Roles), the record is already gone and the saved roles can never be restored.
- **Fix:** fetch the member (`guild.members.fetch`), restore roles, and delete the record only after the restore succeeds.

### C7. Every guild message is stored in full, forever (Verified)

**Status: fixed in `fix/privacy-tickets-say`** (14-day TTL index on `createdAt` in `models/messageSchema.js`; the 50,000-document cap is removed. Documents stored before the change get `createdAt` from their `_id` timestamp at startup (`backfillMessageCreatedAt()` in `index.js`), so the TTL removes them too. Partials are enabled (M10), so the copies are now used. A privacy note to members is still an owner task.)

- **Where:** `events/auditored/messageCreate.js:37`, `models/messageSchema.js`.
- **What goes wrong:** the text, author ID/tag and channel of every non-bot message are written to the `messages` collection. There is no TTL; only an approximate 50,000-document cap (checked on about 2% of messages). For a 10k-member community this is a large store of personal data. It also does not deliver its purpose: without `Partials.Message` the delete/edit listeners never fire for uncached messages, so the stored copies are never needed (see M10).
- **Fix:** either enable partials and add a TTL index (for example 7-30 days) plus a privacy note to members, or stop storing message content.

### C8. Untracked 15 MB `index.zip` in the repository root (Verified as present; content not inspected)

- **Where:** `index.zip` (untracked, not covered by `.gitignore`).
- **What goes wrong:** its content is unknown. The repository has already had to clean up a backup archive and a tokens file in its history. A `git add .` would commit it, possibly with secrets.
- **Fix:** the owner should inspect it outside the repo, delete or move it, and add `*.zip` to `.gitignore`.

---

## High

### H1. Any failed un-awaited Discord call crashes the bot (Verified)

**Status: fixed in `fix/moderation-reliability`** (every listed call is awaited or caught, and `index.js` has an `unhandledRejection` logger. Still un-awaited and uncaught: `commands/moderation/removewarn.js` (two `interaction.reply` calls); with the logger they are only logged.)

- **Where:** `index.js:192`, `events/errorCreate.js:36`, `commands/utility/report.js:55-56`, `commands/utility/say.js:75`, `commands/moderation/jail.js:151,177,183`, `commands/moderation/ban.js:105,126`, `commands/moderation/kick.js:85`, `commands/moderation/free.js:71,75`, `events/buttonInteraction.js:64,73,78,82,142`, `events/guildMemberAdd.js:49`, `events/selectMenuInteraction.js:107-143`, `commands/utility/setTicketsConfig.js:151`; and the bodies of the `setTimeout` callbacks in `jail.js` and `ban.js`.
- **What goes wrong:** these promises are neither awaited nor caught, and there is no `process.on('unhandledRejection')`. On Node 15+ an unhandled rejection terminates the process (verified on the installed Node 24: exit code 1). A member with closed DMs at jail release, a deleted log channel, a missing permission or a failed ticket-channel creation stops the bot and, through C4, loses all timers. (Rejections from **awaited** code inside listeners are fine: discord.js uses `captureRejections`, so they reach `events/errorCreate.js`.)
- **Fix:** await and catch each call (`.catch(console.error)` for fire-and-forget sends), wrap timer bodies in try/catch, and add a `process.on('unhandledRejection', ...)` logger as a safety net.

### H2. `/ban` never posts the unban notice (Verified)

**Status: fixed in `fix/moderation-reliability`** (the scheduler posts the notice to `LOG_CHANNEL_ID`.)

- **Where:** `commands/moderation/ban.js:125`.
- **What goes wrong:** reads `config.logChannelId`; the key in `config.json` is `LOG_CHANNEL_ID`. The lookup is `undefined`, so the notice is skipped silently.
- **Fix:** use `config.LOG_CHANNEL_ID`.

### H3. `/ban borrar_mensajes` deletes minutes of history, not messages (Verified)

**Status: fixed in `fix/moderation-reliability`** (integer choices: none, 1 hour, 24 hours, 7 days.)

- **Where:** `commands/moderation/ban.js:97`.
- **What goes wrong:** the option says "cantidad de mensajes" (1-50), but the value is multiplied by 60 and sent as `deleteMessageSeconds`. `borrar_mensajes:5` deletes the last 5 minutes of the user's messages.
- **Fix:** offer a duration choice (1 h, 1 d, 7 d, max 604800 s), or rename the option to "minutes".

### H4. `/set_tickets_config` writes the config outside the repository (Verified)

**Status: fixed in `fix/config-writes-prefix-validation`** (`updateConfig()` in the new `utils/configStore.js`: path from `__dirname`, re-reads the file and changes only the given key, temp file + rename, and updates the cached config object. Line numbers below refer to the old code. A stray copy left by the old code must still be deleted by hand; see M12. Per-guild storage in MongoDB is still open, see N13.)

- **Where:** `commands/utility/setTicketsConfig.js:74`.
- **What goes wrong:** `'../../config.json'` resolves against `process.cwd()`. With `node index.js` run from the repo root it writes `<repo>/../../config.json`, a folder that exists, so the write **succeeds**: a full copy of the config (all IDs) is left outside the repo, and the project file is never updated. `TICKETS_CATEGORY_ID` is not in the project `config.json`, so after every restart tickets are created with no category until the command is run again. The write serializes the cached config object, so once the path is fixed it would also undo any `/set_auditory_channel` change made since startup.
- **Fix:** write to `path.join(__dirname, '..', '..', 'config.json')` after re-reading the file from disk (merge only the changed key). Better: store per-guild settings in MongoDB.

### H5. `/set_auditory_channel` needs a restart to take effect (Verified)

**Status: fixed in `fix/config-writes-prefix-validation`** (saved with `updateConfig()`, which also updates the cached `require('config.json')` object read by `utils/auditHelper.js` and the listeners. `index.js` keeps its own startup snapshot, which does not use `AUDITORY_CHANNEL_ID`.)

- **Where:** `commands/utility/setAuditoryChannel.js:61-64`, `utils/auditHelper.js:7,24-25`.
- **What goes wrong:** the command edits a fresh `JSON.parse` copy and writes it to disk. `auditHelper.js` and the listeners hold the cached `require('../config.json')` object, which is not touched. Audit embeds keep going to the old channel until restart, while the user is told the change is done.
- **Fix:** also assign `require('../../config.json').AUDITORY_CHANNEL_ID = channel.id`, or move the setting to the database.

### H6. Ephemeral replies become public in prefix mode (Verified)

- **Where:** `utils/interactionCompat.js:238-244` (`normalizePayload`).
- **What goes wrong:** `flags` and `ephemeral` are stripped because channel messages cannot be ephemeral. Staff-only and private replies (`/setprefix`, `/say` confirmations, `/help`, `/bet list`/`view`/`wager` with balances, permission denials) are posted publicly.
- **Fix:** in prefix mode, send private replies by DM, or reply and auto-delete after a few seconds; at minimum document it for staff.

### H7. `/seejail` is broken for non-moderators (slash) and for moderators (prefix) (Verified)

**Status: partially fixed in `fix/permissions`** (slash part only: the check now runs before `deferReply`. The prefix `editReply` problem is still open.)

- **Where:** `commands/moderation/seejail.js:39-41`, `utils/interactionCompat.js:370`.
- **What goes wrong:** slash: `deferReply` runs before the permission check, and `reply()` on a deferred interaction throws `InteractionAlreadyReplied` in discord.js 14.27; the user gets the generic error instead of "no tienes permisos". Prefix: the compatibility layer implements `editReply` as `message.edit()` on the user's own message, which Discord refuses, so every authorized use ends in the generic error.
- **Fix:** check permissions before deferring, use `editReply` for the denial; in `interactionCompat.js`, make `editReply` edit the bot's first reply (keep the message returned by `message.reply`).

### H8. YouTube polling exceeds the default API quota (Verified math)

**Status: fixed in `fix/youtube-notifier`** (the notifier reads the uploads playlist with `playlistItems.list`, 1 unit per poll. Line numbers below refer to the old code.)

- **Where:** `events/youtubeVideos.js:29` (`search.list`), `:110` (every 5 minutes).
- **What goes wrong:** `search.list` costs 100 units. 288 polls per day = 28,800 units against the default 10,000 units/day. With the default quota the API starts answering 403 after about 100 polls (~8 h), and new videos are missed for the rest of the day. Needs runtime check: the project's actual quota in Google Cloud.
- **Fix:** read the channel's uploads playlist with `playlistItems.list` (1 unit per call), or poll less often.

### H9. YouTube announcements repeat on restart and are lost on send failure (Verified)

**Status: fixed in `fix/youtube-notifier`** (the last announced video is stored in `youtubestates` after a successful send. Line numbers below refer to the old code.)

- **Where:** `events/youtubeVideos.js:17`, `:85`.
- **What goes wrong:** `lastVideoId` is in memory and starts as `null`, so the first poll after every restart re-announces the latest video. It is set before `send`, so a failed send is never retried.
- **Fix:** persist the last announced ID (a small collection or a config document) and set it after a successful send.

### H10. Displayed 1-coin odds are wrong (Verified)

- **Where:** `commands/economy/bet.js:132`, `services/betService.js:259-265`.
- **What goes wrong:** `estimatePayout(1, ...)` floors the share. With pools 400 vs 100, the 400 side shows `1.00x` (true 1.24x) and the 100 side `4.00x` (true 4.80x). Personal projections with real stakes are correct.
- **Fix:** compute the display multiplier unfloored: `1 + (losingPool - floor(losingPool * feeRate)) / winningPool`.

### H11. Long reasons break moderation after the action is done (Verified)

**Status: partially fixed in `fix/moderation-reliability`** (`setMaxLength(500)` on `/jail`, `/ban`, `/kick` and `/warn` reasons, `truncate()` in their embeds, and `/seewarns` stays within the field and size limits. Still open: the prefix versions do not enforce `max_length` (see N1), so prefix reasons can still be longer than 500 characters; the embeds cope, but `/ban` and `/kick` pass the reason to Discord's audit log, which accepts at most 512 characters.) The prefix part is fixed in `fix/config-writes-prefix-validation` (N1): prefix reasons are limited to 500 characters too.

- **Where:** `commands/moderation/jail.js:143` (reason as embed field value, before the timer at `:159`), `commands/moderation/warn.js:72` (after `Warn.create`), `commands/moderation/seewarns.js:60` (reason as field **name**, max 256).
- **What goes wrong:** the string options have no `setMaxLength`, so Discord allows up to 6000 characters. `EmbedBuilder.addFields` throws for a field value over 1024 or a name over 256 (checked on the installed discord.js). `/jail` with a reason over 1024 characters has already replaced the roles and saved the record, then throws before `setTimeout`: **the user is never released automatically.** `/warn` saves the warning and then reports an error. `/seewarns` fails for any user with a warning reason over ~250 characters.
- **Fix:** `setMaxLength(500)` on reason options and `truncate()` when building embeds; in `jail.js`, schedule the release before building the reply.

### H12. Startup continues without a database (Verified)

**Status: fixed in `fix/jail-evasion-hierarchy-db`** (`connectMongoWithRetry()` in `index.js` tries 5 times with waits of 5/10/20/40 s, then throws and the process exits with code 1 before `client.login()`. `disconnected` / `reconnected` are logged after startup, and the scheduler pauses while the database is down. Earlier, `fix/moderation-reliability` made a `client.login()` failure exit with code 1. Needs a process manager on the host; see `docs/architecture.md`.)

- **Where:** `index.js:227-250`, `:253`.
- **What goes wrong:** a failed `mongoose.connect` is logged and the bot logs in anyway. Prefix and AFK caches load empty after a 10 s buffering timeout, and every economy, betting, warn and jail command fails (economy commands fail fast: `asPromise()` rejects with the initial connection error). `connectMongo()` is not awaited or caught, so a `client.login` failure is an unhandled rejection.
- **Fix:** exit with a clear message when the first connection fails (or retry with backoff), and add `.catch()` to `connectMongo()`.

---

## Medium

### M1. Audit executor lookup can pick the wrong action or nothing (Verified)

- **Where:** `utils/auditHelper.js:47-63`, `:74-80`.
- **What goes wrong:** the 1.2 s cache is keyed by guild only and `pickEntry` ignores `entry.action`. A second channel event of a different type in the same guild within 1.2 s reuses a page fetched for the first type: the event is not logged, or (same channel) the wrong action's executor is shown.
- **Fix:** key the cache by `guild.id + ':' + type`, and compare `entry.action === type` in `pickEntry`.

### M2. Deleted messages are attributed to their author (Verified)

- **Where:** `events/auditored/messageDelete.js:57`.
- **What goes wrong:** the embed reads "<@author> eliminó un mensaje" even when a moderator deleted it. The audit log is not queried.
- **Fix:** query `AuditLogEvent.MessageDelete` for the channel and author, and show the executor when a recent entry matches; otherwise say "author or unknown".

### M3. Ticket handling robustness (Verified)

- **Where:** `events/selectMenuInteraction.js:43-45,58,107-143`, `events/buttonInteraction.js:44-82,121`.
- **What goes wrong:** the duplicate check is a substring match over every cached channel (`ana` matches `ticket-doubt-anabel`, so `ana` is refused); channel creation is not deferred and has no `.catch()` (see H1); with no category configured the ticket is created at the top level; anyone who can see the ticket (the opener as well as staff) can close it; channels are deleted with no transcript; `console.warn` runs on every claim even with an empty list. Needs runtime check: whether Discord's channel-name normalization changes `.` or legacy usernames, which would also hide a user's own ticket.
- **Fix:** store open tickets (guild, user, type, channel ID) in MongoDB and check by ID; `deferReply` before creating; restrict close to staff or the opener explicitly; save a transcript before delete.

### M4. `/setwelcome` without `imagen` turns the thumbnail off (Verified)

- **Where:** `commands/utility/setwelcome.js:51,55-59`.
- **What goes wrong:** `getBoolean()` returns `null` for a missing option, and mongoose 8 keeps `null` in the update (`$set: { image: null }`). Editing only the text silently disables the avatar.
- **Fix:** only set `image` when the option is not `null`.

### M5. `/say` posts unfiltered mentions (Verified)

**Status: fixed in `fix/permissions`** (mention filtering by caller permission. Logging to `LOG_CHANNEL_ID` was added in `fix/privacy-tickets-say`, see P2.)

- **Where:** `commands/utility/say.js:75`.
- **What goes wrong:** the text is sent with default `allowedMentions`, so a staff member who lacks Mention Everyone can still ping `@everyone`/`@here` and any role through the bot (if the bot has the permission). Nothing records who used the command. Only `MOD_ROLES` members can run it, which limits the risk.
- **Fix:** send with `allowedMentions: { parse: [] }` (or only `users`), and log the use to `LOG_CHANNEL_ID`.

### M6. Bet settlement and cancel never defer (Verified)

- **Where:** `commands/economy/bet.js` (no `deferReply` anywhere), `services/betService.js:433-583,596-628`.
- **What goes wrong:** resolve/cancel do one wallet update and one ledger insert per member inside one transaction. A large market can exceed Discord's 3 s window ("application did not respond", although the settlement committed) and, in the extreme, MongoDB's 60 s transaction lifetime (needs runtime check on the deployment).
- **Fix:** `deferReply` in resolve and cancel; batch writes with `bulkWrite`/`insertMany`.

### M7. `bet_fee` ledger row double-counts the fee (Verified)

- **Where:** `services/betService.js:537-547`.
- **What goes wrong:** stakes are already fully debited by `bet_stake`. Market 400 (winner) vs 100: rows -400, -100, +495, `bet_fee` -5 sum to -10, while wallets changed by -5. Per-member sums are fine (`userId: null`); guild-wide reconciliation is off by the fee.
- **Fix:** treat `bet_fee` as a memo row (exclude from sums) or record the fee with `amount: 0` and a separate `fee` field.

### M8. Warn numbering depends on unsorted queries (Verified)

- **Where:** `commands/moderation/seewarns.js:40`, `commands/moderation/removewarn.js:53`.
- **What goes wrong:** `find()` without `sort()` has no guaranteed order. `/seewarns` and `/removewarn` run separate queries, so "warn #2" in one is not guaranteed to be #2 in the other (in practice usually insertion order on a small collection). `/seewarns` also fails with more than 25 warnings (embed field limit, verified).
- **Fix:** `sort({ timestamp: 1, _id: 1 })` in both, and paginate or truncate the list.

### M9. `/unlock` opens channels that were never open (Verified)

**Status: fixed in `fix/unlock-inherit`** (`/unlock` now sets `SendMessages: null` so the target role inherits from the category/server instead of forcing an explicit allow, and both `/lock` and `/unlock` target `config.LOCK_ROLE_ID` with `@everyone` fallback. `/lock` still only targets that single role; roles with their own explicit `SendMessages: true` channel overwrite can still talk. Future dashboard proposal: expose `LOCK_ROLE_ID` in `guildsettings` and the web dashboard.)

- **Where:** `commands/moderation/unlock.js:37`.
- **What goes wrong:** sets an explicit `SendMessages: true` on `@everyone`, which overrides category-level denies (for example in a read-only announcements channel). `/lock` does not save the previous state. Also, `/lock` does not silence roles that have their own `SendMessages` allow overwrite.
- **Fix:** on unlock, set `SendMessages: null` (inherit) or restore a state saved by `/lock`.

### M10. Message audit store cannot do its job without partials (Verified)

**Status: fixed in `fix/privacy-tickets-say`** (`Partials.Message` and `Partials.Channel` in `index.js`. Delete and edit of uncached messages are logged from the stored copy; bulk deletes now include every deleted ID. With no stored copy (bot messages, messages older than 14 days, messages sent while the bot was offline) nothing is logged, by design.)

- **Where:** `index.js:52` (`partials` commented out), `events/auditored/messageDelete.js`, `messageUpdate.js`, `messageBulkDelete.js`.
- **What goes wrong:** in discord.js 14.27 the delete, update and bulk-delete actions emit only for cached messages. Edits and deletes of messages from before the last restart are never reported, so the stored copies (C7) are never used for them.
- **Fix:** enable `Partials.Message` (and `Partials.Channel` if needed) and handle partial messages in the listeners; or drop the store.

### M11. `/report` is hardcoded and unthrottled (Verified)

**Status: partially fixed in `fix/privacy-tickets-say`** (channel from `REPORT_CHANNEL_ID`, pings the `MOD_ROLES` roles, the send is awaited; see P4. Still open: the confirmation is public and there is no cooldown.)

- **Where:** `commands/utility/report.js:39,55-56`.
- **What goes wrong:** the channel ID and the pinged staff user are hardcoded; `REPORT_CHANNEL_ID` in `config.json` holds a different channel and is read by nothing. Which channel is right is an owner decision. The confirmation is public, the send is not awaited (H1), and there is no cooldown, so one member can flood the staff channel with pings.
- **Fix:** read the channel from config, ping a role instead of a user, reply ephemerally, add a per-user cooldown.

### M12. `/set_tickets_config` writes a copy of the config outside the repo

**Status: cause fixed in `fix/config-writes-prefix-validation`** (H4). A copy written before the fix stays on the host until it is deleted by hand.

- Covered by H4. Listed here as a privacy note: the stray file contains all server IDs; check for and delete it after any use of the command.

### M13. Cache-only member lookups in prefix mode (Verified)

**Status: partially fixed in `fix/jail-evasion-hierarchy-db`** (`/jail`, `/ban` and `/kick` use `fetchTargetMember()` from `utils/permissions.js`. `free.js`, `steal.js` and `transfer.js` still read the cache only.)

- **Where:** `commands/moderation/ban.js:66`, `kick.js:53`, `jail.js:59`, `free.js:43`, `commands/economy/steal.js:47`, `transfer.js:49`.
- **What goes wrong:** the guild has more than 50 members, so discord.js does not cache offline members at startup. Slash mode is fine (the option's member is cached before `execute`). In prefix mode a mention is cached too, but a raw user ID of a member the bot has not seen gives "Usuario no encontrado".
- **Fix:** `await guild.members.fetch(id).catch(() => null)` instead of `cache.get`.

### M14. Prefix and AFK caches are loaded once (Verified)

- **Where:** `services/prefixService.js:35-46`, `services/afkService.js:24-34`.
- **What goes wrong:** if MongoDB is unavailable at startup, the failure is logged and the caches stay empty until restart: custom prefixes stop working (only the default prefix answers) and stored AFK states are ignored. Nothing retries.
- **Fix:** retry `load()` when the connection opens (`mongoose.connection.on('connected', ...)`).

### N1. Prefix commands skip `max_length` and integer choices (Verified)

Found while reviewing `fix/moderation-reliability`.

**Status: fixed in `fix/config-writes-prefix-validation`** (`coerce()` applies choices to integer and number options, by value or by name, with a value match taking precedence; enforces `min_length` / `max_length` on strings, counted in code points, including the last option that takes the rest of the message; accepts only plain decimal numbers; an empty numeric value counts as missing. Channel types are still not checked; see N14.)

- **Where:** `utils/interactionCompat.js`, `coerce()`.
- **What goes wrong:** the prefix layer checks choices only for string options, and never checks `max_length`. A prefix `/ban` could pass any `borrar_mensajes` value (`ban.js` now rejects values outside the four choices itself), and prefix reasons are not limited to 500 characters.
- **Fix:** apply `choices` to integer and number options too, and enforce `min_length` / `max_length` for strings.

### N2. A failed role restore is retried forever, silently (Verified)

**Status: fixed in `fix/jail-release-retry`** (`releaseAttempts` and `releaseFailed` on `Jail`: after 3 automatic release attempts rejected by Discord (HTTP 4xx other than 429; since `fix/jail-release-outage` outages and network errors do not count), `releaseFailed` is set to `true`, automatic retries stop, and a one-time warning embed is posted to `LOG_CHANNEL_ID` so staff can fix permissions or run `/free`. Re-jailing resets both fields.)

Found while reviewing `fix/moderation-reliability`.

- **Where:** `services/moderationScheduler.js`, `releaseJail()`.
- **What goes wrong:** when `roles.set` fails on release (bot below the jail role, Manage Roles removed), the record is kept and the scheduler retries every minute, logging an error each time. Staff only find out if they read the console or run `/seejail` ("Ya debería estar libre").
- **Fix:** post a one-time notice to `LOG_CHANNEL_ID`, or count attempts on the record.

### N3. Leaving the server ends a jail

Found while reviewing `fix/moderation-reliability`.

**Status: fixed in `fix/jail-evasion-hierarchy-db`** (`events/jailRejoin.js` re-applies the jail roles on `guildMemberAdd` while the record's `liberacion` is in the future, and posts a notice to `LOG_CHANNEL_ID`. Limits: see N6.)

- **Where:** `services/moderationScheduler.js`, `events/guildMemberAdd.js`.
- **What goes wrong:** if a jailed member is not in the server when the release is due, the record is deleted. A member who leaves and rejoins before then has no jail role (nothing re-applies it on join), and gets their saved roles back when the release runs.
- **Fix:** re-apply the jail role in `guildMemberAdd` when a record exists.

### N4. Two bot processes would release and unban twice

Found while reviewing `fix/moderation-reliability`.

- **Where:** `services/moderationScheduler.js`.
- **What goes wrong:** nothing stops two processes (for example during a deploy overlap) from running the scheduler at once. Both can pick up the same due record: `roles.set` and the delete by `_id` are idempotent, so the result is correct, but the member gets two DMs and `LOG_CHANNEL_ID` gets two release or unban embeds (the second unban gets Unknown Ban and is ignored).
- **Fix:** claim each record atomically before processing it (`findOneAndUpdate` with a lease field), or make sure only one process runs.

### N5. A ban made outside `/ban` can be lifted by an old `TempBan`

Found while reviewing `fix/moderation-reliability`.

- **Where:** `services/moderationScheduler.js`, `commands/moderation/ban.js`.
- **What goes wrong:** only `/ban` clears a `TempBan`. If a temporarily banned user is unbanned and banned again from Discord's own UI (or another bot), the old record is still there and the scheduler unbans the user when it expires.
- **Fix:** listen to `guildBanRemove` and delete the matching `TempBan`.

### N6. Rejoin re-jail limits

Found while reviewing `fix/jail-evasion-hierarchy-db`.

**Status: (b) mitigated in `fix/mod-hierarchy-db-outage`** (`events/jailRoleGuard.js` re-applies the jail state on `guildMemberUpdate` when roles are added to a member with an active jail in the first 10 minutes after they join. Roles added after 10 minutes, and managed roles, are still not removed. (a), (c) and (d) are still open.)

- **Where:** `events/jailRejoin.js`, `services/moderationScheduler.js` `applyJailState()`.
- **What goes wrong:** (a) a member who rejoins has no roles yet, so the persistent role is not kept while jailed (it comes back on release from `rolesPrevios`). (b) Roles added after the join by another bot (auto-roles) or by Discord onboarding: `events/jailRejoin.js` checks once more 15 s after the re-jail and sets the jail roles again if other roles appeared (the record is re-read first, so a member freed meanwhile is left alone). Roles added later than that (for example an auto-role bot that waits for membership screening) are not removed. (c) If the member rejoins within milliseconds of `liberacion`, the re-jail can land after the scheduler's release and leave the jail role without a record; staff would remove it by hand. (d) If `roles.set` fails, the notice is posted but nothing retries.
- **Fix:** (b) check the auto-role setup on the server (exclude the jail role holders, or make the auto-role fire on join, not after screening); a `guildMemberUpdate` guard would cover the rest. (c)/(d) acceptable for now.

### N7. `/free` and `/warn` have no role-hierarchy check

Found while reviewing `fix/jail-evasion-hierarchy-db`.

**Status: fixed in `fix/mod-hierarchy-db-outage`** (`/free` and `/warn` call `checkModerationTarget()`. `/jail` and `/free` ignore the jail role and count the record's `rolesPrevios` through the new `ignoreRoleIds` / `extraRoleIds` options; the persistent role still counts. `/warn` does the same (N9). `/ban` and `/kick` are unchanged.)

- **What goes wrong:** P1 covered `/jail`, `/ban` and `/kick` only. Any staff member can still free or warn someone ranked above them. Related: a moderator whose highest role is at or below the jail role cannot re-jail (extend) a jailed member, because the target's highest role is then the jail role. The reverse also holds: if the jail role is low, a junior moderator can extend (up to 365 days) the jail of someone who outranked them before the jail, because the check sees only the current roles, not `rolesPrevios`.
- **Fix:** call `checkModerationTarget()` in `/free` and `/warn` (with no `action`, so the bot-capability rule is skipped for `/warn`); keep the jail role low in the role list; for the re-jail path of `/jail` (and `/free`), also compare against the highest position among `rolesPrevios`.

### N8. Moderation commands during a MongoDB outage after startup

Found while reviewing `fix/jail-evasion-hierarchy-db`.

**Status: fixed in `fix/mod-hierarchy-db-outage`** (`utils/dbReady.js`. `/jail`, `/free`, `/warn`, `/seejail`, `/jailhistory`, `/seewarns` and `/removewarn` reply "base de datos no disponible" at once. `/ban` refuses a temporary ban before banning; a permanent ban still works, skips the `TempBan` cleanup and warns about it. The connection can still drop between the check and the query; that case keeps the old 10 s behaviour.)

- **Where:** `commands/moderation/jail.js`, `ban.js` (and every command that reads the database without `deferReply()`).
- **What goes wrong:** after startup mongoose buffers model calls while disconnected and fails them after 10 s (`bufferTimeoutMS`). The commands do not defer, so the error reply arrives after Discord's 3 s limit and fails with "Unknown interaction" (logged); the moderator sees "The application did not respond". Nothing crashes. `/jail` changes nothing (its first database call fails before any role change). `/ban` with `tiempo` bans first, then the `TempBan` write fails: the ban stays without an automatic unban, and the warning that says so is lost with the expired interaction.
- **Fix:** in `/ban`, refuse a temporary ban up front when `mongoose.connection.readyState !== 1`, or `deferReply()` before the ban; consider deferring in the other database-backed moderation commands.

### N9. `/warn` and `/removewarn` hierarchy gaps

Found while reviewing `fix/mod-hierarchy-db-outage`.

**Status: partly fixed in `fix/mod-hierarchy-db-outage`** (`/warn` ignores the jail role and counts an active record's `rolesPrevios`. `/removewarn` still has no hierarchy check: owner decision.)

- **Where:** `commands/moderation/warn.js`, `commands/moderation/removewarn.js`.
- **What goes wrong:** `/warn` calls `checkModerationTarget()` without options, so a jailed member is compared by the jail role: if the jail role is above a moderator, that moderator cannot warn a jailed member (and if it is low, a junior moderator can warn a jailed member who outranked them). `/removewarn` has no hierarchy check at all, so any staff member can delete warnings of someone ranked above them.
- **Fix:** in `/warn`, pass the same `ignoreRoleIds` / `extraRoleIds` as `/free` when a `Jail` record exists; add `checkModerationTarget()` to `/removewarn`. Owner decision whether removing a warn should need it.

### N10. `jailRoleGuard` limits

Found while reviewing `fix/mod-hierarchy-db-outage`.

- **Where:** `events/jailRoleGuard.js`, `services/moderationScheduler.js` `isReleasing()`.
- **What goes wrong:** (a) in the 10 minutes after a jailed member joins, roles that staff add by hand are removed too (only `/free` is recognised as a release). (b) The "release in progress" marker lives in memory, so with two bot processes (N4) one process's guard can undo the other's `/free`. (c) A `/free` whose role restore and record delete both finish while the guard's record query is still running can be undone (very narrow window).
- **Fix:** acceptable for now; (b) goes away with N4.

### N11. Message audit embeds can exceed Discord's description limit

Found while reviewing `fix/privacy-tickets-say`.

- **Where:** `utils/auditHelper.js` `buildEmbed()`, `events/auditored/messageUpdate.js`, `messageDelete.js`.
- **What goes wrong:** the stored text is put into the embed description without truncation. An edit of a long message (the before and after texts together, up to about 8,000 characters with Nitro) exceeds the 4,096-character limit, so the send fails and only a console error remains.
- **Fix:** truncate each text (for example to 1,800 characters) in the message listeners, or truncate the description in `buildEmbed()`.

### N12. Message audit details after the partials change

Found while reviewing `fix/privacy-tickets-say`.

- **What goes wrong:** (a) the author of a stored copy is looked up with `guild.members.fetch()`, so a message from someone who has left shows no author name (the footer still has the ID). (b) The TTL counts from when the copy was stored, not from the last edit. (c) `messageID` has a plain index, not a unique one, so a repeated `messageCreate` still inserts a duplicate (L16). (d) Deletes and edits of messages with no stored copy are not logged at all (bot messages, messages older than 14 days, messages sent while the bot was offline).
- **Fix:** (a) fall back to `client.users.fetch()`. (b)/(d) acceptable by design. (c) remove duplicates, then make the index unique.

### N13. Runtime settings live in a git-tracked `config.json`

Found while reviewing `fix/config-writes-prefix-validation`.

**Status: mostly fixed in `feat/guild-settings-mongo`.** The editable keys live in MongoDB (`guildsettings`, `services/settingsService.js`) and `config.json` is no longer written at runtime, which fixes (a) and (d); (c) is fixed for the online embed, which now reads the live object. (b) remains: the bot still uses one document, for `GUILD_ID`, and applies it to the global config object, so it is still single-guild. See N15 to N18 for follow-ups.

- **Where:** `utils/configStore.js`, `commands/utility/setTicketsConfig.js`, `commands/utility/setAuditoryChannel.js`.
- **What goes wrong:** (a) `TICKETS_CATEGORY_ID` and `AUDITORY_CHANNEL_ID` are written into a file that git tracks, so a deploy that resets or pulls `config.json` loses them or conflicts with them. (b) The values are global, not per guild; the bot is effectively single-guild. (c) `index.js` builds its own snapshot of `config.json` at startup, which `updateConfig()` does not update; today it only reads keys that are never written at runtime, but a future runtime key read through that snapshot would need a restart. (d) A manual edit of `config.json` while the bot runs is not seen by the cached object, and the next `updateConfig()` writes the edited disk content back while the cache keeps the old values for the other keys.
- **Fix:** move per-guild settings to MongoDB, or at least keep runtime values in an untracked file next to `config.json`.

### N14. Prefix-layer validation gaps after N1

Found while reviewing `fix/config-writes-prefix-validation`.

- **Where:** `utils/interactionCompat.js` `coerce()`, `commands/utility/setTicketsConfig.js`.
- **What goes wrong:** (a) `channel_types` is not applied in prefix mode, so a command must check the channel type itself (`/set_auditory_channel` and `/set_tickets_config` do). (b) Ephemeral replies are still public in prefix mode (H6), including the new error replies of the two `set_*` commands. (c) `/set_tickets_config` saves the category before posting the panel and does not check the bot's permissions in the current channel first, so a missing Send Messages / Embed Links permission gives "La categoría se guardó, pero no pude enviar el panel" instead of a refusal before saving.
- **Fix:** (a) check `option.channel_types` against `channel.type` in `coerce()`. (c) check `permissionsFor(guild.members.me)` on the current channel before saving.

### N15. Prefix changes from the dashboard need a replica set

Found while reviewing `feat/guild-settings-mongo`.

- **Where:** `services/settingsService.js` `watch()`, `services/prefixService.js`.
- **What goes wrong:** the `prefixes` change stream has no polling fallback (only `guildsettings` has one). On a standalone MongoDB server a prefix set from the dashboard only applies after a restart.
- **Fix:** poll `prefixService.load()` while the prefix stream is down, like the settings.

### N16. Cleared settings: readers that only skip silently

Found while reviewing `feat/guild-settings-mongo`.

- **Where:** readers of `config.<KEY>` for the keys in `SETTINGS_KEYS`.
- **What goes wrong:** a key cleared in the dashboard (`null`) becomes `undefined`. No reader crashes (checked: `/report`, `/say`, audit, tickets, jail, scheduler, rejoin, YouTube notifier, online embed), but most of them just skip quietly: no log line in the log channel, tickets created without a category, and the rejoin re-jail (`events/jailRejoin.js`) cannot set roles when `JAIL_ROLE_ID` is missing (the error is logged). Only `/jail` refuses with a clear message.
- **Fix:** have the dashboard warn before clearing a key that is in use, or log once per missing key.

### N17. `config.json` snapshot in `index.js`

Found while reviewing `feat/guild-settings-mongo`.

- **Where:** `index.js` (`const config = { ...require('./config.json'), ... }`).
- **What goes wrong:** the snapshot is taken before the MongoDB settings are applied. Today `index.js` reads only `GUILD_ID`, `CLIENT_ID`, `TOKEN` and `MONGO_URI` from it (the online embed uses the live object), but a future read of an editable key through the snapshot would get the `config.json` value.
- **Fix:** read editable keys only through `liveConfig` (comment in `index.js`), or drop the snapshot for non-secret keys.

### N18. Import race on a brand-new collection

Found while reviewing `feat/guild-settings-mongo`.

- **Where:** `services/settingsService.js` `importFromConfig()`.
- **What goes wrong:** a concurrent import relies on the unique index on `guildId` to turn the second insert into a duplicate-key error. Mongoose builds that index in the background on the first connection; if two inserts ran before the index existed (bot and another process importing at the same moment on a fresh database), two documents could be created and the index build would then fail. Only the dashboard could race the bot, and per `dashboard/CONTRACT.md` it never inserts.
- **Fix:** if it ever matters, `await GuildSettings.init()` before the import.

---

## Low / cleanup

- **L1. `/help` is hardcoded and incomplete** (Verified) - `commands/utility/help.js:42-47`. Omits `/help`, `/say`, `/setwelcome`, `/set_tickets_config`, `/set_auditory_channel`, `/ban`, `/kick`, `/unlock`, `/removewarn`, `/seejail`, `/jailhistory`. Fix: generate it from `client.commands`. **Status: fixed** (every command is listed in `/help`, checked on master after `feat/bug-reports`; it is still a hand-written list).
- **L2. Unknown slash command gets no reply** (Verified) - `events/interactionCreate.js:53-56`. The user sees "application did not respond". Fix: reply ephemerally "comando no disponible". The slow-response warning (`> 1800 ms`, text "limite 3000ms") measures the whole `execute`, including work after the reply, so it can warn about commands that answered in time.
- **L3. Slash registration replaces all guild commands on every start** (Verified) - `index.js:207`. Intended by design, but any command added by another tool or by hand is removed. Fix: document it, or register only on demand (a deploy script).
- **L4. `'ready'` is the deprecated event name** (Verified) - `index.js:182`, `events/youtubeVideos.js`. Works on 14.27 with a one-time `DeprecationWarning`; stops firing on discord.js v15. Fix: use `Events.ClientReady`.
- **L5. Unused `Partials` import** (Verified) - `index.js:40`. Remove it, or enable partials (M10). **Status: fixed in `fix/privacy-tickets-say`** (partials enabled).
- **L6. Undeclared dependencies** (Verified) - `ms` (`ban.js:20`) resolves to the hoisted `ms@2.1.3` required by `mongoose` and `debug`; `discord-api-types` (`index.js:23`, `events/buttonInteraction.js:10`, `events/selectMenuInteraction.js:11`) to the hoisted 0.38.55 required by discord.js and `@discordjs/builders`. A dependency upgrade can remove them. Fix: add both to `package.json`. **Status: `ms` declared in `fix/moderation-reliability`;** `discord-api-types` is still undeclared.
- **L7. Mixed builder imports** (Verified) - `free.js`, `removewarn.js`, `setprefix.js`, `say.js`, `report.js`, `setAuditoryChannel.js`, `setTicketsConfig.js`, `buttonInteraction.js`, `selectMenuInteraction.js` import builders from `@discordjs/builders`, others from `discord.js`. Works; pick one.
- **L8. Inconsistent permission models** (Verified) - `/ban` and `/kick` use Discord permissions only; most other moderation commands use `MOD_ROLES`; `/setprefix` and `/bet` use `isStaff()`, which also accepts `OWNER_ID` (by design). `requireStaff()` in `utils/permissions.js` and `getHistory()` in `services/economyService.js` are never called. Fix: use `isStaff()` (or one documented policy) everywhere.
- **L9. `/warn` has no default member permission** (Verified) - `commands/moderation/warn.js:26-36`. It checks `MOD_ROLES` in code, so it is not a hole, but it is visible to every member, and its denial (and `/removewarn`'s) is public. Fix: add `setDefaultMemberPermissions(ModerateMembers)` and make denials ephemeral.
- **L10. `walletSchema` `min: 0` is not enforced on updates** (Verified) - `models/walletSchema.js:24`. Mongoose does not run validators on `findOneAndUpdate`/`$inc` by default. Today no path can go negative (`debitWallet` filters on `balance >= amount`), so this is defensive only.
- **L11. Unsanitized bet text** (Verified) - `services/betService.js:69-90` (outcome labels), `:596-599` (cancel reason). `sanitizeText` is applied to the question and description only. These texts are shown in embeds, which never ping, so the risk is low.
- **L12. Bet markets stay "open" after `closesAt`** (Verified) - `commands/economy/bet.js:297-340`. Wagers are refused correctly, but `/bet list` and autocomplete show "Abierto" with a close time in the past. Fix: derive the displayed status from `closesAt`.
- **L13. `/bet list` shows 5 of the newest 10 and the counter caps at 10** (Verified) - `commands/economy/bet.js:299,306`. Owner decision whether to page.
- **L14. Mentions in embed footers** (Verified) - `commands/economy/bet.js:186,286`: the "Creado por <@id>" footers show raw text; Discord does not render mentions in footers. Use the username.
- **L15. Unreachable steal fine cap** (Verified math) - `services/economyService.js:468-470`. The amount is capped at 500, so the fine never exceeds 50 and `maxFine: 100` (from PLAN.md) never applies. Also, a target with 25 coins or fewer loses everything on a successful steal (the 25 floor is capped by the balance); PLAN.md allows this. The fine is recorded as `steal_loss`, ambiguous with the victim's loss; a `steal_fine` type would be clearer.
- **L16. Dead checks** (Verified) - `utils/auditHelper.js:80` (`entry.executorId === entry.target?.botId` is always false), `events/auditored/messageCreate.js:51` (11000 cannot happen without a unique index on `messageID`; needs runtime check for a manually created index), `events/messageCreate.js:130-131` (`execute(message, ...)` fallback unreachable).
- **L17. `/botinfo` details** (Verified) - `commands/utility/botinfo.js:30,40,47`. Shows `config.PREFIX`, not the guild's prefix; a missing `OWNER_ID` renders as an invalid mention; `setStyle(5)` should be `ButtonStyle.Link`.
- **L18. Welcome details** (Verified) - `events/guildMemberAdd.js:34` replaces only the first `{usuario}` (use `replaceAll`); `models/welcomeSchema.js` `guildId` is not unique (concurrent upserts can duplicate); `setwelcome.js` does not validate the channel ID.
- **L19. Typos and debug output** (Verified) - `setTicketsConfig.js:35` "Estable" (should be "Establece"); `jail.js:97` logs the role list; `removewarn.js:54,61,66` log full warn documents; `jail.js:63` hardcodes a persistent role ID (should be a config key); `events/errorCreate.js:26` hardcodes a log channel that differs from `LOG_CHANNEL_ID` (make it a config key; owner decision which one).
- **L20. `setTicketsConfig.js:59` uses `|` instead of `||`** (Verified) - `category.type` would be read on `null`. Not reachable today (the option is required and the prefix layer rejects missing required options). **Status: fixed in `fix/config-writes-prefix-validation`** (`!category || category.type !== …`).
- **L21. Jail history is not a history** (Verified) - `commands/moderation/jailhistory.js`, `models/jailSchema.js`. Records are deleted on release, so `/jailhistory` shows at most the current jail, `timesJailed` restarts at 1, and `activo` is never read or written.
- **L22. Project hygiene** (Verified) - `package.json` now has `scripts` (`npm start`, `npm run ci`) but no `engines` (discord.js 14 needs Node 18+). No tests exist. Line endings: the Git index is uniformly LF and `core.autocrlf=true` normalizes on commit, but the working tree is mixed (some files have CRLF code with LF comment lines added by the documentation pass). Add a `.gitattributes` (`* text=auto eol=lf`) so editors and tools agree.

---

## Permission follow-ups

Found during the final review of the `fix/permissions` change. Not fixed yet, unless a **Status** line says otherwise.

### P1. No role-hierarchy checks on `/jail`, `/ban`, `/kick`

**Status: fixed in `fix/jail-evasion-hierarchy-db`** (`checkModerationTarget()` in `utils/permissions.js`, called by the three commands before any change. Equal positions are refused; the guild owner and `OWNER_ID` skip the position comparison but not the bot-capability check. `/free` and `/warn` still have no hierarchy check; see N7.)

- **What goes wrong:** the caller's highest role is never compared with the target's. Any staff member can jail, ban or kick someone ranked above them, as long as the bot's role is high enough.
- **Fix:** deny when `target.roles.highest.position >= caller.roles.highest.position` (owner exempt), and when the target is the guild owner.

### P2. `/say` does not check the caller's access to the target channel

**Status: fixed in `fix/privacy-tickets-say`** (the caller needs View Channel and Send Messages, or Send Messages in Threads for a thread, in the target channel; `OWNER_ID` skips the check. Each use is posted to `LOG_CHANNEL_ID` with the caller, the channel and the first 200 characters, without pings. In prefix mode an argument that is not a cached channel is refused instead of throwing.)

- **What goes wrong:** only the bot's permissions are checked, so staff can post into channels they cannot see or write in. Nothing records who used the command.
- **Fix:** check `channel.permissionsFor(member).has([ViewChannel, SendMessages])` and log each use to the log channel.

### P3. Ticket buttons are not restricted

**Status: fixed in `fix/privacy-tickets-say`** (Claim uses `isStaff()`, owner included. Close and Confirm are allowed for staff and for the opener, read from a `ticket-owner:<userId>` marker at the start of the channel topic, set when the ticket is created. Tickets created before the deploy have no marker and only staff can close them. Members with Manage Channels can edit the topic; removing or moving the marker only makes the ticket staff-only to close.)

- **Where:** `events/buttonInteraction.js`.
- **What goes wrong:** Claim checks `MOD_ROLES` directly instead of `isStaff()` (the owner cannot claim without a staff role). Close and Confirm can be pressed by anyone in the ticket channel. The ticket opener can delete their own ticket channel (owner to confirm whether intended).
- **Fix:** use `isStaff()` for Claim; restrict Close/Confirm to staff and the opener as decided.

### P4. `/report` pings a hardcoded user

**Status: fixed in `fix/privacy-tickets-say`** (owner decision: it pings the `MOD_ROLES` roles, with `allowedMentions` limited to them, and posts to `REPORT_CHANNEL_ID`. If that key is missing or the channel cannot be fetched, the reporter gets an ephemeral error and nothing is sent.)

- **Where:** `commands/utility/report.js`.
- **Fix:** read the user to ping from `config.json` (for example `OWNER_ID`).

### P5. Prefix guard ignores per-command overrides

- **What goes wrong:** the prefix guard checks guild-level permissions only. Overrides set in Server Settings > Integrations apply to slash commands but not to the prefix. This can only make prefix mode stricter, never looser, because every privileged command also checks in code.
- **Fix:** document it for admins; no code change needed.

## Dropped or corrected claims

Reported during the documentation pass but not accurate after checking:

- **"`/say` and `/report` crash in DMs"** - not reachable. Slash commands are registered per guild only, and the client has no `DirectMessages` intent, so prefix messages from DMs are never received. Kept only as a latent risk in `docs/utility-commands.md`.
- **"`/jailhistory` fails with more than 25 embed fields"** - not reachable: a user has at most one jail record at a time (L21). The 25-field limit is real for `/seewarns` (M8).
- **"Prefix/AFK load failure silently resets the caches"** - the failure is logged; the problem is that nothing retries (M14).
- **"`/set_tickets_config` write error is swallowed"** - the real problem is worse: the write usually succeeds, at the wrong path (H4).
- **"Unhandled rejections are just logged"** - on Node 24 they terminate the process (H1). Errors from awaited code inside listeners are caught by discord.js `captureRejections` and reach `errorCreate.js`.
- **"Ticket: anyone can close"** - narrowed: anyone who can see the ticket channel, which is the opener and staff (M3).

---

## Missing features

- **Moderation:** no `/unban`; no timeout or mute command (Discord's native timeout is not used); no warn escalation or expiry; no lifetime jail history (L21).
- **Persisted schedules:** jail releases and temporary bans need a stored schedule that is processed at startup and periodically (C4).
- **Moderation log:** `/warn`, `/kick`, `/ban`, `/jail` and `/lock`/`/unlock` are not recorded in `LOG_CHANNEL_ID` consistently, and none is written to a database collection. Only jail releases and `/free` are logged.
- **Audit coverage:** no listeners for bans/unbans, kicks/leaves, member role and nickname changes, timeouts, role create/update/delete, guild settings, emojis/stickers, webhooks, invites, voice state, threads and forum posts. `channelUpdate` ignores permission overwrites and topic. See `docs/audit-logs.md`.
- **Tickets:** no transcripts, no "unclaim", no per-user ticket record in the database.
- **Welcome:** no way to disable or delete the welcome configuration.
- **Configuration:** per-guild settings (audit channel, tickets category, report channel) belong in MongoDB rather than a global `config.json` that commands rewrite.
- **Tests:** none, although PLAN.md lists the economy and betting cases to cover.
