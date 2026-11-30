# Utility commands

Documentation for the utility commands and the subsystems they configure: AFK, welcome messages, tickets, reports and the audit channel. Placeholders such as `<REPORT_CHANNEL_ID>` stand for real values. Real IDs and secrets live in `config.json` and `.env` only.

## Overview

The utility folder is `commands/utility/`. It contains ten command modules. Four supporting modules back them: `services/afkService.js`, `models/afkSchema.js`, `models/welcomeSchema.js` and `models/messageSchema.js`.

Every command works in two ways:

- **Slash**: `execute(interaction, client)` is called by `events/interactionCreate.js`.
- **Prefix**: `messageCreate` (`events/messageCreate.js`) looks up the command by name or alias and calls `executeMessage`. Commands that only define `execute` get an automatic `executeMessage` from `utils/interactionCompat.js`. That layer turns the message into a fake interaction and parses `key:value` arguments. Its details are in the "Prefix mode" section below.

The default prefix comes from `PREFIX` in `config.json` (currently `c!`). A guild can set its own prefix with the moderation command `/setprefix`, which is stored in the Prefix collection.

### Summary table

| Command | Usage | Permission | Description |
| --- | --- | --- | --- |
| `/afk` | `/afk [razon]` | Anyone | Marks you as AFK with an optional reason. The state clears when you next write a message. |
| `/botinfo` | `/botinfo` | Anyone | Shows the bot ping, prefix, owner mention and a hosting link. |
| `/bugreport` | `/bugreport area:<Bot\|Panel web> descripcion:<text> [pasos:<text>] [captura:<file>]` | Anyone (5-minute cooldown) | Sends a bug report to `BUG_REPORT_CHANNEL_ID` and by DM to the owner. |
| `/help` | `/help` | Anyone | Shows a hardcoded list of commands (ephemeral in slash mode). |
| `/ping` | `/ping` (prefix `<prefix>ping` or `<prefix>p`) | Anyone | Shows the gateway latency. |
| `/report` | `/report razon:<text>` | Anyone | Sends a report to a staff channel, with the reporter's tag and ID. |
| `/say` | `/say canal:<channel> mensaje:<text>` | Staff (`isStaff`, checked in code) | Makes the bot post a plain message in a channel. |
| `/set_auditory_channel` | `/set_auditory_channel canal:<text channel>` | Manage Server (`canManageGuild`) | Sets the channel for audit logs in `config.json`. |
| `/set_tickets_config` | `/set_tickets_config categoria:<category>` | Manage Server (`canManageGuild`) | Sets the ticket category and posts the ticket panel in the current channel. |
| `/setwelcome` | `/setwelcome canal:<id> mensaje:<text> [imagen:<bool>]` | Manage Server (`canManageGuild`) | Saves the welcome message settings for the guild. |

"Permission" describes what the code enforces. Discord's default member permissions are set only on the three server configuration commands (Manage Server), so Discord hides them from other members. `/say` has none set, so every member sees it, and it checks staff in code.

## Commands

### `/afk`

- **File:** `commands/utility/afk.js`
- **Usage:** `/afk [razon]`, or `<prefix>afk [reason]` (the trailing text is taken as the reason).
- **Options:** `razon` (string, optional, max 300 characters). An empty value becomes `Sin razón`.
- **Permission:** none.
- **Behavior:**
  1. Reads the reason and cuts it to 300 characters.
  2. Calls `afkService.set(userId, reason)`. This upserts the AFK document and updates the cache.
  3. Replies with a blue embed, "Modo AFK activado", that shows the reason.
- **DB effects:** upsert into the `afks` collection (see the AFK data model).
- **Related events:** `events/messageCreate.js` removes the AFK state on the user's next message and posts "Estado AFK eliminado". It also warns anyone who mentions the user.
- **Example:** `/afk razon:comiendo` then, when someone mentions you, the bot replies "está AFK desde hace 12 minutos, Razón: comiendo".

### `/botinfo`

- **File:** `commands/utility/botinfo.js`
- **Usage:** `/botinfo` (prefix form also works, no options).
- **Permission:** none.
- **Behavior:** builds an embed with the WebSocket ping (`client.ws.ping`), the prefix from `config.json`, and a mention of `OWNER_ID`. It also adds a link button to the hosting provider's Discord server.
- **DB effects:** none. Reads `config.json` when the module loads.
- **Related events:** none.
- **Example:** `/botinfo`.

### `/bugreport`

- **File:** `commands/utility/bugreport.js`
- **Usage:** `/bugreport area:<Bot|Panel web> descripcion:<text> [pasos:<text>] [captura:<file>]`, or `<prefix>bugreport area:Bot descripcion:<text> [pasos:<text>]`. In prefix mode `area` takes the choice name or value (`Bot`, `Panel web`, `bot`, `dashboard`), and `captura` is not available (attachments are slash only).
- **Options:** `area` (required choice: `Bot` / `Panel web`), `descripcion` (required, 10 to 1,000 characters), `pasos` (optional, up to 1,000 characters), `captura` (optional attachment).
- **Permission:** none. Any member can report.
- **Cooldown:** one delivered report per user every 5 minutes (in memory, reset on restart). A report that reached neither the channel nor the owner does not start the cooldown, so the member can try again at once.
- **Behavior:**
  1. Slash mode defers an ephemeral reply; prefix mode answers with a normal reply at the end (the prefix layer cannot edit the member's message).
  2. Builds an embed: area in the title, description, steps ("No indicados" when empty), reporter (mention, tag, ID), server and channel. Text is scrubbed of secrets (same rules as the error reports) and cut to Discord's embed limits.
  3. The capture is only included when its URL is on Discord's CDN (`cdn.discordapp.com`, `media.discordapp.net`). PNG, JPEG, GIF and WebP files are shown as the embed image; any other file is linked. Discord CDN links expire after about a day.
  4. Posts the embed to `BUG_REPORT_CHANNEL_ID` and sends the same embed by DM to `OWNER_ID`. No message pings anyone.
  5. Replies "¡Gracias! Tu reporte fue enviado al equipo." when the channel post worked, a note that only the owner got it when only the DM worked, or "No se pudo enviar tu reporte" when both failed. Failures are written to the console without a second error DM.
- **DB effects:** none.
- **Configuration note:** needs `BUG_REPORT_CHANNEL_ID` in `config.json`, and the owner must allow DMs from the bot.

### `/help`

- **File:** `commands/utility/help.js`
- **Usage:** `/help` or `<prefix>help`.
- **Permission:** none.
- **Behavior:** sends an embed with a fixed list of commands grouped by category. The footer shows the guild's prefix from `prefixService`. In slash mode the reply is ephemeral. In prefix mode the compatibility layer drops the ephemeral flag, so the reply is public.
- **DB effects:** none. Reads the prefix from `prefixService`'s in-memory cache (filled from the Prefix collection at startup).
- **Known gap:** the list is written by hand and is incomplete (see "Missing / suggested").

### `/ping`

- **File:** `commands/utility/ping.js`
- **Usage:** `/ping`, `<prefix>ping`, or the alias `<prefix>p`.
- **Permission:** none.
- **Behavior:** slash mode sends "Pinging..." and then edits it to "Pong! 🏓 <n>ms". The number is `client.ws.ping`, the gateway heartbeat, not the round-trip time. The prefix version (`executeMessage`) does the same thing with a message edit.
- **DB effects:** none.
- **Related events:** none. The alias `p` is matched in `events/messageCreate.js`.

### `/report`

- **File:** `commands/utility/report.js`
- **Usage:** `/report razon:<text>`, or `<prefix>report razon:<text>`.
- **Options:** `razon` (string, required).
- **Permission:** none. Any member can file a report.
- **Behavior:**
  1. Fetches the channel `REPORT_CHANNEL_ID` from `config.json` (it does not need to be cached). If the key is missing or the fetch fails, it replies ephemerally "Canal de reportes no configurado o no encontrado. Avisa a un administrador." and sends nothing.
  2. Sends an embed titled "Nuevo Reporte" with the reporter's tag, the reporter's user ID and the reason (truncated to 1,024 characters). The message content mentions every role in `MOD_ROLES`; `allowedMentions` allows only those roles, so nothing in the reason can ping. With an empty `MOD_ROLES` the embed is sent without a ping.
  3. Replies "✅ Reporte enviado correctamente." publicly, only after the report was sent. If the send fails, the error reaches the command error handler and the member gets a generic error instead.
- **DB effects:** none.
- **Configuration note:** needs `REPORT_CHANNEL_ID` (`<REPORT_CHANNEL_ID>`) in `config.json`, and `MOD_ROLES` for the ping.
- **Example:** `/report razon:Usuario spameando en #general`.

### `/say`

- **File:** `commands/utility/say.js`
- **Usage:** `/say canal:<channel> mensaje:<text>`, or `<prefix>say canal:<channel> mensaje:<text>`.
- **Options:** `canal` (channel, required), `mensaje` (string, required).
- **Permission:** staff: the owner (`OWNER_ID`) or a role from `MOD_ROLES` in `config.json`, checked with `isStaff` in `execute()`. `/say` has no default member permission, so every member can see it.
- **Behavior:**
  1. Rejects non-staff callers (ephemeral message).
  2. Rejects channels where the bot cannot send (`isSendable()` is false). In prefix mode an argument that is not a cached channel (a role, or an uncached ID placeholder) is rejected the same way.
  3. Unless the caller is `OWNER_ID`, rejects channels where the caller lacks View Channel or Send Messages (Send Messages in Threads for a thread): "No tienes permisos para ver o escribir en ese canal." (ephemeral). Works in prefix mode too, since cached channels are real discord.js objects.
  4. Sends `mensaje` to the channel, with `allowedMentions` set by the caller's permissions, and waits for the send.
  5. Posts an audit line to `LOG_CHANNEL_ID`: "/say usado por @caller en #channel" and the first 200 characters of the text in a code block, with no pings. A missing log channel or a failed post is only logged to the console.
  6. Replies ephemerally: "Mensaje enviado en #channel", only if the send succeeded. A failed send gets the generic error reply.
- **DB effects:** none.
- **Related events:** none. The message posted by the bot is seen by `events/auditored/messageCreate.js` like any other bot message, but bot messages are skipped there.
- **Mentions:** only a caller with Mention Everyone (server-wide permission) gets `everyone`, `roles` and `users` parsed. Other staff get `users` only, so `@everyone` and `@here` do not ping.

### `/set_auditory_channel`

- **File:** `commands/utility/setAuditoryChannel.js`
- **Usage:** `/set_auditory_channel canal:<text channel>`.
- **Options:** `canal` (channel, required, text channels only).
- **Permission:** Manage Server (`canManageGuild`): Discord default member permission, and an in-code check in `execute()`. The bot also needs `ViewChannel` and `SendMessages` in the chosen channel.
- **Behavior:**
  1. Rejects use outside a guild.
  2. Rejects anything that is not a text channel of this server ("Tenés que indicar un canal de texto de este servidor."). The slash picker already limits the choice; the check matters in prefix mode, where the argument can be a role, another channel type or an uncached ID.
  3. Checks the bot's permissions in the chosen channel.
  4. Saves `AUDITORY_CHANNEL_ID` with `updateConfig()` (`utils/configStore.js`, see [configuration.md](./configuration.md#runtime-writes)). If the save fails, it replies with an ephemeral error and nothing changes.
  5. Replies "Configuración actualizada. Los registros de auditoría van a ir a #channel" (ephemeral; public in prefix mode, like every reply there).
- **DB effects:** none. Only `config.json` changes.
- **Related files:** `utils/auditHelper.js` and every file in `events/auditored/` read `AUDITORY_CHANNEL_ID` from the cached `require('../config.json')` object, which `updateConfig()` updates after saving. **The change applies at once, no restart** (since `fix/config-writes-prefix-validation`; before, a restart was needed).

### `/set_tickets_config`

- **File:** `commands/utility/setTicketsConfig.js`
- **Usage:** `/set_tickets_config categoria:<category>`.
- **Options:** `categoria` (channel, required). It must be a category channel.
- **Permission:** Manage Server (`canManageGuild`): Discord default member permission, and an in-code check in `execute()`. Only then can it post the ticket panel.
- **Behavior:**
  1. Rejects anything that is not a `GuildCategory` ("Debes seleccionar una categoría válida.").
  2. Saves `TICKETS_CATEGORY_ID` with `updateConfig()` (`utils/configStore.js`, see [configuration.md](./configuration.md#runtime-writes)): written to the project `config.json` and applied to the cached config object, so tickets use the category at once and after restarts. If the save fails, it replies with an ephemeral error and posts nothing.
  3. Posts an embed (title "Abrir un ticket") with a select menu in the channel where the command was run. The menu has customId `ticket_types` and four options:

     | Label | Value | Emoji |
     | --- | --- | --- |
     | Ayuda/Dudas | `ticket_doubt` | HelperBadge |
     | Reportes | `ticket_report` | TP_Report |
     | Bugs y fallos | `ticket_bug` | TP_BugHunterLvl2 |
     | Soporte de apelación | `ticket_appeal` | STAFF_retirado |

  4. Replies "🏓 Configuración actualizada!" and logs the action to the console, only after the panel was posted. If posting fails (for example, the bot cannot send or embed in this channel), it replies ephemerally "La categoría se guardó, pero no pude enviar el panel a este canal..." (the category from step 2 is already saved; see N14 in [known-issues.md](./known-issues.md)).
- **DB effects:** none.
- **Related events:** see the ticket system section.

### `/setwelcome`

- **File:** `commands/utility/setwelcome.js`
- **Usage:** `/setwelcome canal:<channel ID> mensaje:<text> [imagen:<true|false>]`, or the prefix form `<prefix>setwelcome canal:<id> mensaje:<text> imagen:true`.
- **Options:**
  - `canal` (string, required): a channel ID typed as text, not a channel picker.
  - `mensaje` (string, required): the welcome text. `{usuario}` becomes a mention of the new member.
  - `imagen` (boolean, optional): if true, the member's avatar is the embed thumbnail.
- **Permission:** Manage Server (`canManageGuild`): Discord default member permission, and an in-code check in `execute()`.
- **Behavior:** upserts the Welcome document for the guild (`guildId`), overwriting `channelId`, `message` and `image` (an omitted `imagen` is stored as `null`, which turns the thumbnail off; see Resolved questions), then replies "✅ Mensaje de bienvenida configurado correctamente.". Nothing is validated. The channel ID is not checked for existence or for bot permissions.
- **DB effects:** upsert into the `welcomes` collection, keyed by `guildId`.
- **Related events:** `events/guildMemberAdd.js` reads the document when a member joins.
- **Missing:** there is no way to disable the welcome message. Running the command again only changes it.

## AFK system

**Files:** `commands/utility/afk.js`, `services/afkService.js`, `models/afkSchema.js`, `events/messageCreate.js`, and `index.js` (startup load).

**Flow:**

1. At startup, `index.js` calls `afkService.load()` before logging in. This loads every AFK document into an in-memory `Map` keyed by user ID.
2. `/afk` calls `afkService.set()`. The database is written first, then the cache.
3. On every message (`events/messageCreate.js`):
   - If the author is AFK, the state is cleared (database and cache). The bot replies "Estado AFK eliminado" with the stored reason.
   - For each mentioned non-bot user who is AFK, the bot replies "Usuario AFK" with the minutes since the state was set and the reason. The author's own mention is skipped.
4. Reads on the message path use only the cache, so there is no database query per message.

**Known behavior:**

- If `load()` fails at startup, the cache stays empty. AFK users stored in the database are then not shown as AFK, and their state is not cleared when they write, until they run `/afk` again. See ISSUES.
- The cache is only a mirror. Changes made directly in the database are not seen until restart.

## Welcome system

**Files:** `commands/utility/setwelcome.js`, `models/welcomeSchema.js`, `events/guildMemberAdd.js`.

1. A member with Manage Server runs `/setwelcome` (checked in code, see Permission above).
2. The Welcome document for the guild is upserted.
3. When a member joins, `guildMemberAdd.js`:
   - loads the document by `guildId` and returns if there is none;
   - finds the channel in the guild cache and returns if it is missing;
   - replaces the first `{usuario}` with a mention;
   - sends `<@member>` plus an embed titled "🎉 ¡Bienvenido!" with the message and, if `image` is true, the member's avatar as thumbnail.

Nothing is logged when the channel is missing. The welcome message is silently skipped.

## Ticket system

The ticket system is split across four files:

| Piece | File | Role |
| --- | --- | --- |
| Setup | `commands/utility/setTicketsConfig.js` | Stores the category, posts the panel with the select menu. |
| Open ticket | `events/selectMenuInteraction.js` | Handles the select menu with values `ticket_<type>`. Creates the channel. |
| Close and claim | `events/buttonInteraction.js` | Handles the buttons `ticket_close`, `ticket_closeConfirm`, `ticket_closeCancel` and `ticket_claim`. |
| Config | `config.json` | `TICKETS_CATEGORY_ID` (where channels are created) and `MOD_ROLES` (staff roles). |

**Flow:**

1. A staff member runs `/set_tickets_config categoria:<category>` in the channel where the panel should go. The category ID is saved as `TICKETS_CATEGORY_ID` in `config.json` (and in memory), and the panel is posted.
2. A member picks a type in the panel. `selectMenuInteraction.js`:
   - splits the value on `_` and takes the type (`doubt`, `report`, `bug` or `appeal`);
   - searches the guild channels for an existing channel whose name contains `<type>-<username>`. If one is found, it replies with a link to that channel and creates nothing;
   - creates the text channel `ticket-<type>-<username>` in `TICKETS_CATEGORY_ID`, with the topic `ticket-owner:<userId>` (the opener, used by the close check). Staff roles and the member get view, send and history permissions. `@everyone` is denied `ViewChannel`;
   - replies ephemerally with a link to the channel, then posts an embed with two buttons: "Reclamar ticket" (`ticket_claim`) and "Cerrar" (`ticket_close`).
   The interaction is deferred (ephemeral) first, so a slow channel creation does not hit Discord's 3-second limit; all answers are edits of that deferred reply. If creation fails, the member gets "Ocurrió un error al crear tu ticket, alerta a un administrador."
3. Buttons in the ticket:
   - **Cerrar** (`ticket_close`) asks for confirmation (`ticket_closeConfirm` deletes the channel; `ticket_closeCancel` deletes the confirmation message). Close and Confirm are allowed for staff (`isStaff`) and for the opener named in the topic marker; anyone else gets "Solo el staff o quien abrió el ticket puede cerrarlo." Tickets created before the marker existed can only be closed by staff.
   - **Reclamar ticket** (`ticket_claim`) is staff only (`isStaff`: `OWNER_ID` or a `MOD_ROLES` role). Precisely (verified against discord.js `PermissionOverwriteManager.edit`, which merges into the existing overwrite):
     1. It upserts a member overwrite for the claimer with `SendMessages` allowed.
     2. For each ID in `MOD_ROLES` it edits that role's overwrite so `SendMessages` moves to deny. The other bits from ticket creation (`ViewChannel`, `ReadMessageHistory`, `AddReactions`, ...) stay allowed, so other staff can still see, read and react, but not write. IDs that discord.js cannot resolve to a cached role throw "not a User nor a Role" and are collected and logged.
     3. It replaces the buttons with a disabled "Reclamado por <name>!" label plus the close button.
     The claimer keeps writing because the member overwrite is applied after role overwrites. The ticket opener keeps its own member allow from creation. Staff with `Administrator` (and the guild owner) are not affected. There is no "unclaim": other staff can only write again after someone edits the overwrites by hand.

**Notes:**

- The duplicate check matches by substring of the channel name and runs across the whole guild (cache only), not only the ticket category. The created name is `ticket-<type>-<username>`; the check lowercases the cached channel name and the username before comparing. Current Discord usernames are already lowercase `a-z 0-9 _ .`, so the match normally works, but a short username is a substring of longer ones (`ana` matches `ticket-doubt-anabel` and is refused). Needs runtime check: whether Discord's channel-name normalization changes `.` or legacy (non-migrated) usernames, which would make the user's own ticket undetectable and allow duplicates.
- Ticket channels are deleted without a transcript.
- Button errors (missing permission, deleted channel, expired interaction) are logged and answered with an ephemeral error message.

## Reports

`/report` posts to `REPORT_CHANNEL_ID` from `config.json` and pings the `MOD_ROLES` roles. Anyone can use it, the confirmation is public, and there is no cooldown. See the `/report` section for details.

## Audit channel config

- `/set_auditory_channel` writes `AUDITORY_CHANNEL_ID` in `config.json` and in the cached config object (effective at once).
- `utils/auditHelper.js` and `events/auditored/*` read the value. If the channel does not exist, `auditHelper` logs an error and sends nothing.
- The command validates the bot's own permissions in the chosen channel and requires Manage Server (`canManageGuild`) from the caller.

## Data models

### `afkSchema.js`: collection `afks`

| Field | Type | Required | Default | Meaning |
| --- | --- | --- | --- | --- |
| `userId` | String | yes, unique | none | Discord user ID of the AFK member. |
| `reason` | String | no | `"Sin razón"`, max 300 | Reason given with `/afk`. |
| `timestamp` | Date | no | `Date.now` | When the AFK state was last set. |

### `welcomeSchema.js`: collection `welcomes`

| Field | Type | Required | Default | Meaning |
| --- | --- | --- | --- | --- |
| `guildId` | String | yes | none | Guild ID. Not declared unique. |
| `channelId` | String | yes | none | Channel where welcomes are posted, as typed. |
| `message` | String | yes | none | Welcome text, with `{usuario}` placeholder. |
| `image` | Boolean | no | `false` | If true, use the member's avatar as thumbnail. |

### `messageSchema.js`: collection `messages`

Used by the audit system, not by the utility commands. Stores a copy of guild messages (all fields are String, none required, no defaults, no indexes declared).

| Field | Meaning |
| --- | --- |
| `messageID` | Discord message ID. Lookup key. |
| `content` | Message text as sent. |
| `authorID`, `authorTag` | Author's user ID and tag at the time. |
| `channelID`, `channelName` | Channel ID and name at the time. |
| `guildID` | Guild ID. |

Written by `events/auditored/messageCreate.js` for every non-bot message outside the audit channel. It keeps at most about 50,000 documents. The pruning check runs on about 2% of messages. Read by `messageUpdate.js` and `messageDelete.js`, and deleted by `messageBulkDelete.js`. Because `Partials.Message` is not enabled, discord.js emits those three events only for messages that are still in its in-memory cache (messages seen since the last start), so a stored copy is never used for a message from before a restart. See `docs/audit-logs.md`.

## Prefix mode (`utils/interactionCompat.js`)

Commands that define only `execute` get an automatic prefix handler.

- Arguments are `key:value` pairs. Keys are matched case-insensitively.
- A positional token fills the first unused option.
- A free-text last string option absorbs the leftover words. `<prefix>afk estoy comiendo` works without quotes.
- Values of type boolean accept `true/false`, `si/no`, `1/0` and similar words.
- Channel and user options are resolved from the cache. An uncached channel becomes a placeholder object, which can break commands that call methods on it (`/say`, `/set_auditory_channel` and `/set_tickets_config` reject it).
- Choices (string and numeric), `min_length`/`max_length` and `min_value`/`max_value` are enforced; channel types are not (see `utils/interactionCompat.js` in [utils.md](./utils.md#interactioncompatjs)).
- Ephemeral flags are dropped, so every reply is public in prefix mode.
- Errors show the usage line.

`/ping` and `/help` are exceptions: `/ping` defines its own `executeMessage`, and `/help` uses the shim but does not read options.

## Missing / suggested

- **Permissions:** done in `fix/permissions` for `/set_auditory_channel`, `/set_tickets_config` and `/setwelcome` (Manage Server), and for `/say` (staff check and mention limits).
- **Help list:** `/help` is hardcoded and omits `/help`, `/say`, `/setwelcome`, `/set_tickets_config`, `/set_auditory_channel`, and several moderation commands (`/ban`, `/kick`, `/unlock`, `/removewarn`, `/seejail`, `/jailhistory`). Generating it from `client.commands` would keep it current.
- **Welcome:** add a way to disable or delete the welcome config. Validate the channel ID. Use `replaceAll` for `{usuario}`, or a regex with the `g` flag.
- **Ticket config persistence:** done in `fix/config-writes-prefix-validation` (`utils/configStore.js`). Per-guild storage in MongoDB is still open (N13 in [known-issues.md](./known-issues.md)).
- **Audit message store:** make the `messageID` index unique (or drop the duplicate-code handling). Retention is 14 days (TTL, done in `fix/privacy-tickets-say`); a privacy note to members is an owner decision.
- **Reports:** add a cooldown and an ephemeral confirmation.

## ISSUES

Found while reading. Nothing was changed.

1. `commands/utility/setTicketsConfig.js:37` writes to `'../../config.json'`, which Node resolves against `process.cwd()`, not against the file. When the bot is started with `node index.js` from the repository root, the target is `<repo>/../../config.json`, i.e. a `config.json` in the folder two levels above the repository (the folder that contains `proyectos/`). That folder exists, so the write usually **succeeds**: it silently creates or overwrites a copy of the whole bot config (all IDs) outside the repository, and nothing is logged. Only if that folder is not writable is the error logged and swallowed; the success reply is sent either way. **Fixed in `fix/config-writes-prefix-validation`** (`utils/configStore.js`).
2. `commands/utility/setTicketsConfig.js:31-32` mutates the cached config object and serializes that object. The project `config.json` is never updated, so the category is lost on restart. If the path were fixed as-is, the write would also revert any `AUDITORY_CHANNEL_ID` set by `/set_auditory_channel` since startup, because the cached object still holds the old value. **Fixed in `fix/config-writes-prefix-validation`** (the file is re-read from disk and only the changed key is written).
3. `commands/utility/setTicketsConfig.js:24` uses `|` where `||` was meant. It does not short-circuit, so `category.type` is read even when `category` is null (only possible in theory, since the option is required, also in prefix mode). **Fixed in `fix/config-writes-prefix-validation`.**
4. `commands/utility/setTicketsConfig.js:111` does not await or catch `channel.send`. **Fixed in `fix/moderation-reliability`** (awaited before the confirmation).
5. `commands/utility/setTicketsConfig.js:10`: the description says "Estable" (should be "Establece").
6. `commands/utility/setAuditoryChannel.js:20-41` and `setTicketsConfig.js:20`, `setwelcome.js:20`: no check on the caller. Any member can change the audit channel, the ticket category (and post the panel) and the welcome config. **Fixed in `fix/permissions`** (Manage Server check).
7. `commands/utility/setAuditoryChannel.js:33-35` writes `config.json`, but the running process keeps its cached copy (used by `utils/auditHelper.js:12` and `events/auditored/*`), so the change is not seen until restart (verified: the command edits a separate `JSON.parse` copy, not the cached `require` object). **Fixed in `fix/config-writes-prefix-validation`** (`updateConfig()` also updates the cached object).
8. `commands/utility/report.js:14` uses a hardcoded channel ID that differs from `REPORT_CHANNEL_ID` in `config.json`, which is never read. The mentioned user ID at line 28 is also hardcoded (it matches `OWNER_ID` today). **Fixed in `fix/privacy-tickets-say`** (reads `REPORT_CHANNEL_ID`, pings the `MOD_ROLES` roles).
9. `commands/utility/report.js:14` reads `interaction.guild` with no guard. Not reachable today: slash commands are registered per guild only, and the client has no `DirectMessages` intent, so prefix messages from DMs never arrive. It would throw if either of those changed. **No longer applies since `fix/privacy-tickets-say`:** the channel is fetched through `interaction.client`, not `interaction.guild`.
10. `commands/utility/report.js:28-29` does not await or catch the send, and the public confirmation is sent even if the send fails. **Fixed in `fix/moderation-reliability`.**
11. `commands/utility/say.js:29-36`: staff check uses `MOD_ROLES` only. Owner status is not checked, and `utils/permissions.js` is not used. The command is visible to all members.
12. `commands/utility/say.js:45` sends the text with no mention filtering, so staff can ping `@everyone` from the bot. It also does not await or catch the send. **Mentions fixed in `fix/permissions`; the send is awaited since `fix/moderation-reliability`.**
13. `commands/utility/say.js:25`: `interaction.member` is null in DMs, so `member.roles` would throw. Not reachable today, for the same reason as item 9.
14. `commands/utility/say.js:38`: in prefix mode an uncached channel is a plain object without `isSendable`, which throws. The user gets a generic error. **Fixed in `fix/privacy-tickets-say`** (rejected with "No puedo enviar mensajes en ese canal").
15. `commands/utility/botinfo.js:20`: the fallback `'Desconocido'` is wrapped in `<@...>`, which renders as an invalid mention.
16. `commands/utility/botinfo.js:11`: shows the global prefix only, not the guild's prefix from `/setprefix`.
17. `commands/utility/botinfo.js:27`: `setStyle(5)` uses a magic number instead of `ButtonStyle.Link`.
18. `commands/utility/help.js:17-20`: the command list is hardcoded and incomplete.
19. `commands/utility/help.js:24`: `ephemeral` is ignored in prefix mode.
20. `commands/utility/setwelcome.js:21`: `canal` is a free-text ID with no validation. A wrong ID is saved and fails silently later.
21. `models/welcomeSchema.js:4`: `guildId` has no unique index. Two concurrent `/setwelcome` runs could create duplicate documents.
22. `events/guildMemberAdd.js:13`: `.replace('{usuario}', ...)` replaces only the first occurrence.
23. `services/afkService.js:5-15`: `load()` clears the cache first. If the database is unavailable at startup, AFK users stored in the database are not restored and their state is not cleared on their next message.
24. `services/afkService.js:32` and `36-37`: the cache and database can diverge if a write fails midway, and two messages from the same AFK user can both produce "Estado AFK eliminado". Minor.
25. `models/messageSchema.js` and `events/auditored/messageCreate.js:17-25`: the full content of every guild message is stored. There is no TTL or retention beyond the approximate 50,000-document cap.
26. `events/auditored/messageCreate.js:28`: codes 11000/11001 are handled, but no unique index on `messageID` is declared in the schema or anywhere in the code (no `createIndex`/`index()` call references it), so mongoose never creates one and the branch is dead code. Needs runtime check: whether someone created such an index by hand in the live database (`db.messages.getIndexes()`).
27. `events/auditored/messageCreate.js:34-41`: pruning runs on a random 2% of messages, so the cap is approximate.
28. Cross-area, for the ticket owner: `events/selectMenuInteraction.js:22-24` detects an existing ticket by substring match on the channel name across the whole guild. A user named `a` could match another user's ticket. `:34` creates the channel with an undefined parent if the category is not configured. `:72-106` has no `.catch`, and the reply comes after `guild.channels.create` without a defer, so a slow creation can exceed Discord's 3 s limit.
29. Cross-area: `events/buttonInteraction.js:84` logs a warning on every claim, even when the list is empty. `:48` deletes the channel without awaiting, and anyone who can see the ticket can close it.

## Resolved questions

Checked against the code and the installed packages (discord.js 14.27.0, mongoose 8.24.4).

- `commands/utility/setwelcome.js:25-29`, omitted `imagen`: **the stored flag is reset, not kept.** `getBoolean()` returns `null` (not `undefined`) for a missing option, in discord.js and in the prefix layer alike. Mongoose only drops `undefined` keys; casting the update gives `$set: { image: null, ... }`. So running `/setwelcome` without `imagen` turns the avatar thumbnail off (null is falsy in `guildMemberAdd.js`).
- `commands/utility/setAuditoryChannel.js`: **a restart was required** (item 7); no longer since `fix/config-writes-prefix-validation`.
- `commands/utility/say.js:38`: `isSendable()` exists on `BaseChannel` in the installed discord.js 14.27.0. It only fails on the plain placeholder object that the prefix layer creates for an uncached channel ID (item 14).
- `commands/utility/report.js:14`: the code posts to a hardcoded channel, and `REPORT_CHANNEL_ID` in `config.json` holds a different ID that nothing reads (verified by search). Which one is intended is an **owner decision**; the fix in either case is to read the ID from `config.json`.
- `commands/utility/setTicketsConfig.js:37`: the write target is `<cwd>/../../config.json` (see item 1). The intended target is clearly the project file, as in `setAuditoryChannel.js`.
- `models/messageSchema.js`: no unique index on `messageID` exists in the code. Needs runtime check for a manually created index in the live database (item 26).

## Summary for the docs index

- Nine utility commands in `commands/utility/`: AFK, ping, help, botinfo, report, say, plus three staff-config commands (`set_auditory_channel`, `set_tickets_config`, `setwelcome`) that check Manage Server (since `fix/permissions`).
- AFK state lives in memory and in the `afks` collection. It is loaded at startup and cleared when the user writes next.
- Welcome config lives in the `welcomes` collection and is read by `guildMemberAdd`.
- Tickets are set up with `/set_tickets_config`, opened from a select menu, and handled by the button and select-menu listeners.
- The audit channel is set in `config.json`, and the audit log stores every message in the `messages` collection.
