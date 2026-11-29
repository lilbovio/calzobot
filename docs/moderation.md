# Moderation

Documentation for the moderation area of the calzbot Discord bot (discord.js v14, mongoose, Node.js).

Files covered:

- `commands/moderation/*.js` (12 commands)
- `models/jailSchema.js`, `models/warnSchema.js`, `models/prefixSchema.js`
- `services/prefixService.js`

Placeholders used below: `<JAIL_ROLE_ID>`, `<PERSISTENT_ROLE_ID>`, `<LOG_CHANNEL_ID>`, `<MOD_ROLE_IDS>` (the list in `config.json` `MOD_ROLES`), `<OWNER_ID>`. Real values live in `config.json`, not in this document.

---

## 1. Overview

Moderation is built from three layers:

1. **Commands**: slash commands (and text-prefix invocation through `utils/interactionCompat.js`). Most commands are gated by staff status (the owner, or a role in the `MOD_ROLES` list in `config.json`, checked with `isStaff`). Ban and kick are gated by Discord permissions instead. `/jail` requires both staff status and Discord's Moderate Members permission.
2. **Persistence**: three MongoDB models (`Jail`, `Warns`, `Prefix`).
3. **Timers**: jail release is scheduled with `setTimeout` in memory. Temporary bans use the same mechanism. Neither survives a restart.

Two permission models coexist:

| Model | Used by | How it is checked |
|---|---|---|
| Discord permissions | `/ban`, `/kick`, `/jail`, `/lock`, `/unlock` | `PermissionFlagsBits` via `setDefaultMemberPermissions` (builder), plus an in-code `permissions.has` check for `/ban` and `/kick` |
| Bot staff roles | `/jail`, `/free`, `/jailhistory`, `/lock`, `/unlock`, `/removewarn`, `/seejail`, `/seewarns`, `/warn`, `/setprefix` | `isStaff()` from `utils/permissions.js`: the owner (`OWNER_ID`) or a member with a role in `config.MOD_ROLES`. Checked in `execute()` |

`/setprefix` is the only command that accepts the bot owner without a role.

---

## 2. Command summary

| Command | Usage | Permission | Description |
|---|---|---|---|
| `/ban` | `/ban usuario [razon] [tiempo] [borrar_mensajes]` | Discord *Ban Members* | Bans a cached member. Optional duration (auto-unban in memory). Optional message cleanup (see caveat). |
| `/kick` | `/kick usuario [razon] [borrar_mensajes]` | Discord *Kick Members* | Kicks a cached member. Optionally deletes up to N of their messages in the current channel. |
| `/jail` | `/jail usuario tiempo [razon]` | Staff + Discord *Moderate Members* | Strips roles, gives the jail role, saves old roles, schedules automatic release. |
| `/free` | `/free usuario` | Staff (`isStaff`) | Releases a jailed user now and restores their roles. |
| `/seejail` | `/seejail usuario` | Staff (`isStaff`) | Shows remaining jail time, reason and `timesJailed` (ephemeral). |
| `/jailhistory` | `/jailhistory usuario` | Staff (`isStaff`) | Lists Jail records for a user. In practice at most one entry (see section 4). |
| `/warn` | `/warn usuario razon` | Staff (`isStaff`) | Records a warning, posts it in the channel, DMs the user. |
| `/seewarns` | `/seewarns usuario` | Staff (`isStaff`) | Lists all warnings for a user (public embed). |
| `/removewarn` | `/removewarn usuario numero` | Staff (`isStaff`) | Deletes the warning at position `numero` (1-based). |
| `/lock` | `/lock` | Discord *Manage Channels* + staff | Denies `SendMessages` for `@everyone` in the current channel. |
| `/unlock` | `/unlock` | Discord *Manage Channels* + staff | Allows `SendMessages` for `@everyone` in the current channel. |
| `/setprefix` | `/setprefix prefijo` | Staff (`OWNER_ID` or MOD_ROLES) | Sets a per-guild text-command prefix (1-5 characters). |

"Discord *X*" means the builder sets `setDefaultMemberPermissions(X)`. Server admins can override default permissions in the Discord integration settings, so the default is not a hard guarantee.

**Prefix mode applies default member permissions too.** Discord enforces `setDefaultMemberPermissions` only for slash commands. `utils/interactionCompat.js` now checks the same value before `execute()` runs for prefix commands (`c!jail ...`), so a member without Moderate Members cannot run `/jail` by prefix either. `/jail` also checks staff in `execute()`. `/ban` and `/kick` check `member.permissions` in code. The other moderation commands check staff in code. Commands that define `executeMessage()` (for example `ping`) bypass this check.

---

## 3. Commands

### 3.1 `/ban`

- **Usage:** `/ban usuario:<user> [razon:<text>] [tiempo:<10m|1h|2d>] [borrar_mensajes:<1-50>]`
- **Options:**
  - `usuario` (required): user to ban.
  - `razon` (optional, default `No especificada`).
  - `tiempo` (optional): duration parsed by the `ms` package. Omit for a permanent ban.
  - `borrar_mensajes` (optional, 1-50).
- **Permission:** Discord *Ban Members*, checked in code (`permissions.has`) and via default member permissions. `MOD_ROLES` is not consulted.
- **Behavior:**
  1. Rejects self-ban.
  2. Looks the target up in `guild.members.cache`. Users not cached (not in the guild, or not loaded) get "Usuario no encontrado".
  3. If `tiempo` is given, parses it with `ms()`. Invalid input gets an error reply.
  4. Calls `member.ban({ reason, deleteMessageSeconds: borrar_mensajes * 60 })`.
  5. Replies with a red embed (public).
  6. If temporary, schedules `guild.members.unban` with `setTimeout`.
- **DB effects:** none.
- **Logging:** the unban notice is intended for `config.logChannelId`, but that key does not exist (the real key is `LOG_CHANNEL_ID`). **The unban notice is never posted.** See section 13.
- **DMs:** none.
- **Errors:** any thrown error (for example, role hierarchy) is emitted on the client and the user gets a generic ephemeral message.
- **Caveats:**
  - `borrar_mensajes` is multiplied by 60 and sent as `deleteMessageSeconds`, which Discord interprets as seconds of history. The option therefore deletes roughly N minutes of messages, not N messages.
  - Temporary bans are lost on restart. The user then stays banned until someone unbans them manually.
  - The unban callback runs inside `setTimeout` with no try/catch. If `unban` rejects (for example the user was already unbanned by hand), the rejection is unhandled, and on Node 15+ (the bot runs on Node 24) an unhandled rejection terminates the process.
- **Example:** `/ban usuario:@user razon:Spam tiempo:1d borrar_mensajes:5`

### 3.2 `/kick`

- **Usage:** `/kick usuario:<user> [razon:<text>] [borrar_mensajes:<1-50>]`
- **Permission:** Discord *Kick Members*, checked in code and via default permissions. `MOD_ROLES` is not consulted.
- **Behavior:**
  1. Rejects self-kick and uncached members.
  2. If `borrar_mensajes > 0`, fetches the last 100 messages in the **current channel**, keeps that user's first N, and bulk-deletes them. This happens before the kick. Messages older than 14 days are skipped by the bulk delete.
  3. Calls `member.kick(reason)`.
  4. Replies with an orange embed (public).
- **DB effects:** none.
- **Logging:** none. No DM is sent to the user.
- **Errors:** caught; generic ephemeral reply and client `error` event.
- **Example:** `/kick usuario:@user razon:Flood borrar_mensajes:10`

### 3.3 `/jail`

- **Usage:** `/jail usuario:<user> tiempo:<Xd|Xh|Xm> [razon:<text>]`
- **Options:**
  - `usuario` (required).
  - `tiempo` (required): integer followed by `d`, `h` or `m`. Anything else is rejected. Example: `1d`, `5h`, `30m`.
  - `razon` (optional, default `No especificada`).
- **Permission:** staff (`isStaff`, checked first in `execute()`: the owner or a `MOD_ROLES` role) **and** Discord *Moderate Members* (default member permission, enforced for slash commands and for prefix commands). There is no role-hierarchy check, so the bot's role position still decides whether `roles.set` works.
- **Behavior:** see section 5 (the jail system).
- **DB effects:** creates or updates one `Jail` document.
- **Logging:** the release is logged to `LOG_CHANNEL_ID`. The jail action itself is not logged anywhere; it only produces the public embed.
- **DMs:** the user is DMed when the timer releases them.
- **Errors:** failures inside `execute` (role update, DB) are not caught in the command; they reach the try/catch in `events/interactionCreate.js` (slash) or `createMessageHandler` (prefix), which log them and send a generic error. Failures in the release timer callback and in the un-awaited `interaction.reply` and `usuario.send` calls are unhandled rejections, which terminate the process on Node 24 (for example, a member with closed DMs at release time).
- **Example:** `/jail usuario:@user tiempo:1d razon:Spam`

### 3.4 `/free`

- **Usage:** `/free usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:**
  1. Deletes the user's `Jail` document (`findOneAndDelete`). If none exists: "Este usuario no está en Jail."
  2. If the member is cached: restores `rolesPrevios` with `roles.set` and DMs the user (failure ignored).
  3. Replies with a green embed (public) and posts the same embed to `LOG_CHANNEL_ID`.
- **DB effects:** deletes the `Jail` document.
- **Caveat:** if the member is not cached, the record is deleted and roles are **not** restored. The user keeps only the jail role.
- **Note:** the pending release timer created by `/jail` is not cancelled. If no new jail exists when it fires, it finds no record and does nothing. If the user was jailed again in the meantime, the old timer deletes the new record and releases the user early.
- **Example:** `/free usuario:@user`

### 3.5 `/seejail`

- **Usage:** `/seejail usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:** checks staff, then defers an ephemeral reply, reads the `Jail` document and shows: reason, remaining time (`Xd Xh Xm`, or "Ya debería estar libre" if the time has passed), and `timesJailed`.
- **DB effects:** read-only.
- **Fixed for slash commands (H7):** the staff check now runs before `deferReply`, so a non-moderator gets the ephemeral permission message. Before the fix, the deferral came first and `reply()` threw `InteractionAlreadyReplied` (discord.js 14.27.0), which showed a generic error instead. See section 13.
- **Bug in prefix mode:** the compatibility layer implements `editReply` as `message.edit()` on the **user's** message, which Discord refuses (a bot cannot edit another user's message). For an authorized moderator, `<prefix>seejail` therefore always ends with the generic error reply.
- **Example:** `/seejail usuario:@user`

### 3.6 `/jailhistory`

- **Usage:** `/jailhistory usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:** reads all `Jail` documents for the user in this guild and lists them with their release timestamp (`<t:…:F>`).
- **Important:** `/free` and the release timer **delete** the record, so this command shows only the current (unreleased) jail, at most one entry. It is not a real history. The only cumulative count is `timesJailed`, and that resets to 1 after a record is deleted. See section 4 and section 13.
- **Limit:** Discord allows 25 embed fields. More records would fail (not caught).
- **Example:** `/jailhistory usuario:@user`

### 3.7 `/warn`

- **Usage:** `/warn usuario:<user> razon:<text>` (both required)
- **Permission:** staff (`isStaff`), checked in code. No Discord default permission is set, so the command is visible to everyone in the picker. A non-staff caller gets an ephemeral denial.
- **Behavior:**
  1. Rejects self-warn.
  2. Checks staff (`isStaff`).
  3. Creates a `Warns` document.
  4. Replies with a yellow embed (public) showing moderator, reason and date.
  5. DMs the user a warning embed (failure only logged to the console).
- **DB effects:** creates one `Warns` document.
- **Logging:** none to `LOG_CHANNEL_ID`.
- **Example:** `/warn usuario:@user razon:Lenguaje ofensivo`

### 3.8 `/seewarns`

- **Usage:** `/seewarns usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:** lists all `Warns` documents for the user in this guild as embed fields numbered 1..N, each showing reason, moderator and date. "No tiene advertencias" is ephemeral; the list is public.
- **Ordering:** unsorted MongoDB query. MongoDB does not guarantee any order without `sort()`. In practice a small, unsharded collection usually returns natural (insertion) order, but this is not a contract. The numbers are positions in that result and must match `/removewarn`, which runs its own unsorted query.
- **Limit:** 25 fields per embed (not handled).
- **Example:** `/seewarns usuario:@user`

### 3.9 `/removewarn`

- **Usage:** `/removewarn usuario:<user> numero:<integer>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:**
  1. Fetches the user's `Warns` documents (unsorted).
  2. Picks index `numero - 1`. Out-of-range gives "Número de warn inválido."
  3. Deletes it by `_id` and confirms in the channel.
- **DB effects:** deletes one `Warns` document.
- **Notes:** the denial reply is not ephemeral. The full warn documents are logged to the console. Numbers shift after each deletion.
- **Example:** `/removewarn usuario:@user numero:2`

### 3.10 `/lock` and `/unlock`

- **Usage:** `/lock` and `/unlock` (no options).
- **Permission:** Discord *Manage Channels* (default permission) and staff (`isStaff`, in code).
- **Behavior:**
  - `/lock` sets `permissionOverwrites.edit(guild.id, { SendMessages: false })`: denies sending for `@everyone` in the current channel.
  - `/unlock` sets `{ SendMessages: true }`: an explicit allow for `@everyone`.
- **DB effects:** none. Discord overwrites are the only state.
- **Logging:** none.
- **Caveats:** the previous overwrite is not saved, so `/unlock` can open a channel that was closed for other reasons. Both commands fail in threads and when the bot lacks permissions (not caught).
- **Example:** `/lock`, then `/unlock` later.

### 3.11 `/setprefix`

- **Usage:** `/setprefix prefijo:<1-5 characters>`
- **Permission:** staff: `OWNER_ID` or a `MOD_ROLES` role (`isStaff`). Guild only.
- **Behavior:**
  1. Rejects use outside a guild.
  2. Checks staff.
  3. Validates with `prefixService.validatePrefix` (see section 8).
  4. Upserts the `Prefix` document and updates the cache.
  5. Replies with an ephemeral embed showing the new prefix. In prefix mode the reply is **public**: `normalizePayload` in `utils/interactionCompat.js` removes `flags` and `ephemeral`, because a normal channel message cannot be ephemeral. The same applies to every ephemeral reply of every command run by prefix (`/help`, `/say`, `/seejail`, `/bet list`, denial messages, ...).
- **DB effects:** upserts one `Prefix` document per guild.
- **Logging:** none.
- **Errors:** database errors are not caught.
- **Example:** `/setprefix prefijo:!`

---

## 4. Jail system, end to end

### 4.1 Data

Each active jail is one `Jail` document keyed by `(userId, guildId)`:

- `rolesPrevios`: snapshot of the member's role IDs before jailing (includes `@everyone`, which equals the guild ID).
- `liberacion`: release time as a `Date`.
- `razon`, `timesJailed`, `activo` (see section 9).

Config keys used:

- `JAIL_ROLE_ID` = `<JAIL_ROLE_ID>`, the role that marks a jailed member.
- `LOG_CHANNEL_ID` = `<LOG_CHANNEL_ID>`, where releases are logged.
- A hardcoded persistent role `<PERSISTENT_ROLE_ID>` in `jail.js`. It is kept while jailed, not taken from config.

### 4.2 Jailing (`/jail`)

1. Parse `tiempo` with `/^(\d+)([dhm])$/`. Convert to milliseconds.
2. Snapshot `member.roles.cache` into `rolesPrevios`.
3. Compute the new role set: `[JAIL_ROLE_ID]`, plus `<PERSISTENT_ROLE_ID>` if the member has it.
4. `member.roles.set(newRoles)`: this removes every other role.
5. Create or update the record:
   - **No record:** create with `timesJailed: 1`.
   - **Record exists:** overwrite `rolesPrevios`, `razon`, `liberacion`; increment `timesJailed`.
6. Reply with the jail embed (public) and start a `setTimeout(tiempoMs)`.

### 4.3 Release (automatic or `/free`)

The timer callback and `/free` both:

1. Delete the `Jail` document (`findOneAndDelete`). If none is found, nothing happens.
2. Restore `rolesPrevios` with `roles.set`, **only if the member is in the cache**.
3. Post a release embed to `LOG_CHANNEL_ID`.
4. DM the user.

### 4.4 Known consequences

- **Restarts:** the `setTimeout` is lost. The `Jail` document remains, but nothing releases the user. They stay jailed until `/free`.
- **Re-jail:** if a user is jailed again while still jailed, `rolesPrevios` is overwritten with the jail-state roles, so the **original roles are lost**. The earlier timer is not cancelled and will release the user at its own time, deleting the newer record.
- **`timesJailed`:** the record is deleted on release, so the counter starts again at 1 on the next jail. It is not a lifetime count.
- **Hierarchy:** `roles.set` fails if the bot's highest role is below the target's highest role. `/jail` and `/free` do not catch this.
- **Long durations:** the duration is unbounded, but `setTimeout` cannot exceed about 24.8 days. Longer jails fire immediately.

---

## 5. Warn system

- Warnings are independent documents in `Warns`. They are never merged or expired.
- `/warn` creates one; `/seewarns` lists them in query order; `/removewarn` deletes by position.
- Positions are not stable identifiers. They depend on the unsorted query and shift after every deletion.
- Warnings are not linked to jails, mutes or bans. There is no escalation rule.

---

## 6. Ban and kick details

- Both use the guild member cache (`guild.members.cache.get`), as do `/jail` and `/free`. Verified behavior:
  - `index.js` requests the `GuildMembers` intent, but discord.js uses `large_threshold: 50`, so in guilds above 50 members the initial `GUILD_CREATE` does not carry the offline members. They enter the cache only when they appear in an event.
  - **Slash mode is reliable:** for a user option, Discord sends the resolved member in the interaction and discord.js adds it to `guild.members.cache` before `execute` runs (`CommandInteraction.transformOption`). If the target is in the guild, the lookup succeeds.
  - **Prefix mode is reliable for mentions only:** a mention in the message carries member data that discord.js caches. A raw user ID (`usuario:123...`) for an offline, never-seen member is not in the cache, so the command answers "Usuario no encontrado".
  - **Jail release timer and `/free`:** they re-read the cache. A member who left the guild is not found and the roles are not restored (the record is deleted anyway).
- Neither command checks role hierarchy; Discord rejects the action and the error is caught.
- Neither writes to the database or to `LOG_CHANNEL_ID`.

---

## 7. Lock and unlock details

- Target: `@everyone`, identified by the guild ID.
- Scope: the channel where the command runs.
- `/lock` denies `SendMessages`. `/unlock` explicitly allows it.
- Effect on members with other overwrites (verified against Discord's permission order, as implemented in discord.js `GuildChannel.memberPermissions`): base role permissions, then the `@everyone` overwrite, then the union of all role overwrites (denies removed, then allows added), then the member overwrite. A role overwrite that explicitly **allows** `SendMessages` therefore beats the `@everyone` deny. So:
  - a moderator role with an explicit `SendMessages` allow on the channel (or its synced category) **can still talk** in a locked channel;
  - a moderator role with no overwrite on the channel **cannot** talk, unless the member has `Administrator` or is the guild owner;
  - any other role (not only staff) with an explicit allow also keeps talking, so `/lock` does not fully lock channels that have role-level allows.

---

## 8. Prefix system

### 8.1 Model and cache

- `Prefix` documents (one per guild, unique `guildId`) store custom prefixes.
- `prefixService` keeps a `Map<guildId, prefix>` in memory. `load()` fills it at startup (called from `index.js`). `setPrefix()` writes to MongoDB first, then updates the Map.
- The cache is per process.

### 8.2 Resolution

- If the guild has a custom prefix, **only that prefix** is active in the guild. The default `PREFIX` stops working there.
- Otherwise the defaults from `config.json` `PREFIX` apply (a string or an array). Default: `c!`.
- DMs have no guild and always use the defaults.
- `events/messageCreate.js` sorts candidate prefixes by length (longest first) before matching.

### 8.3 Validation (`validatePrefix`)

Rejected when:

- empty after trimming;
- longer than 5 characters (length counted in UTF-16 units, so some emoji count as 2);
- contains whitespace;
- starts with a mention (`<@`, `<#`, `<!`);
- contains characters outside letters, digits and the set `_ ~ $ ! . : ^ @ % & + - = [ ] { } | ; ' " , < > / ? \` ¡ ¿`.

`setPrefix()` itself does not validate; callers must.

### 8.4 Failure behavior

- If `load()` fails, it logs the error (`No se pudieron cargar los prefijos`) and the cache stays empty. Every guild then uses the defaults until restart; nothing retries the load, and users get no indication that their custom prefix is ignored.

---

## 9. Data models

### 9.1 `Jail` (`models/jailSchema.js`, collection `jails`)

Represents one active jail sentence. Deleted on release.

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `userId` | String | yes | - | Jailed member's Discord ID |
| `guildId` | String | yes | - | Guild ID |
| `rolesPrevios` | [String] | yes | - | Role IDs to restore on release |
| `razon` | String | no | `No especificada` | Reason |
| `liberacion` | Date | yes | - | Scheduled release time |
| `activo` | Boolean | no | `true` | **Unused.** Never read or written |
| `timesJailed` | Number | no | `1` | Re-jail counter while the record exists |

No indexes beyond `_id`.

### 9.2 `Warns` (`models/warnSchema.js`, collection `warns`)

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `userId` | String | yes | - | Warned member |
| `guildId` | String | yes | - | Guild ID |
| `reason` | String | yes | - | Reason text |
| `moderatorId` | String | yes | - | Moderator who issued it |
| `timestamp` | Date | no | `Date.now` | When it was issued |

No indexes beyond `_id`.

### 9.3 `Prefix` (`models/prefixSchema.js`, collection `prefixes`)

| Field | Type | Required | Unique | Default | Meaning |
|---|---|---|---|---|---|
| `guildId` | String | yes | yes | - | Guild ID (one prefix per guild) |
| `prefix` | String | yes | no | - | Custom prefix, 1-5 characters |

Collection names: no model sets an explicit `collection` option, so mongoose pluralizes and lowercases the model name. Verified with mongoose 8.24.4 (`Model.collection.collectionName`): `Jail` -> `jails`, `Warns` -> `warns`, `Prefix` -> `prefixes`. (The other models: `AFK` -> `afks`, `Welcome` -> `welcomes`, `Message` -> `messages`, `Wallet` -> `wallets`, `EconomyLedger` -> `economyledgers`, `BetMarket` -> `betmarkets`, `Wager` -> `wagers`.)

---

## 10. Logging and DMs, summary

| Action | Log channel | DM to target |
|---|---|---|
| `/ban` (temporary expiry) | Intended, but broken (`config.logChannelId`) | No |
| `/ban`, `/kick` | No | No |
| `/jail` | No | No |
| `/jail` release (timer) | `LOG_CHANNEL_ID` | Yes (not awaited, no catch) |
| `/free` | `LOG_CHANNEL_ID` | Yes (failure ignored) |
| `/warn` | No | Yes (failure logged to console) |
| `/lock`, `/unlock`, `/removewarn`, `/setprefix` | No | No |

No moderation action is audited. Verified: `utils/auditHelper.js` is required only by `events/auditored/*.js`, which cover channel create/update/delete and message delete/edit/bulk delete. The side effects of moderation commands are not caught there either: `/lock` and `/unlock` change permission overwrites, which `channelUpdate.js` does not compare, and `pickEntry` drops audit entries whose executor is the bot (`CLIENT_ID`). Bans, kicks and role changes have no audit listener at all.

---

## 11. Error handling summary

- Ban and kick wrap execution in try/catch and emit the error on the client.
- The other commands are mostly unwrapped. Errors thrown while `execute` is awaited reach the try/catch in `events/interactionCreate.js`, which logs them and sends a generic ephemeral error. They are not unhandled.
- Truly unhandled: promises that are not awaited (`interaction.reply(...)` in `ban.js`, `kick.js`, `jail.js`, `free.js`, `removewarn.js`; `logChannel.send(...)`; `usuario.send(...)` at jail release) and everything inside the `setTimeout` callbacks of `/jail` and `/ban`. On Node 24 an unhandled rejection terminates the process, and with it every pending jail and temp-ban timer.
- Prefix invocations are wrapped by `createMessageHandler` in `utils/interactionCompat.js`, which replies with a generic message.

---

## 12. Example session

```
/warn usuario:@Alice razon:Spam          -> Warns doc #1, public embed, DM to Alice
/warn usuario:@Alice razon:Flood         -> Warns doc #2
/seewarns usuario:@Alice                 -> lists 1. Spam, 2. Flood
/removewarn usuario:@Alice numero:1      -> deletes "Spam"; Flood is now #1
/jail usuario:@Alice tiempo:2h razon:Raid
    -> roles replaced by [<JAIL_ROLE_ID>], Jail doc created, timer 2h
/seejail usuario:@Alice                  -> remaining time, reason, timesJailed: 1
/free usuario:@Alice                     -> doc deleted, roles restored, DM, log embed
```

---

## 13. Missing / suggested

### Missing features

- **No `/unban`.** Only temporary bans auto-expire, and only while the bot is running.
- **No timeout or mute command.** Discord's native timeout (`communicationDisabledUntil`) is not used.
- **No persisted schedules.** Jail releases and temporary-ban expiries should be reloaded at startup from the database.
- **No moderation log.** Ban, kick, jail, warn and lock actions are not logged to a channel or a database collection.
- **No warn escalation or expiry.**
- **No lifetime jail history.** The `Jail` document is deleted on release.

### Bugs and risks (see also the comments in the code)

Line numbers refer to the files before the explanatory comments were added.

1. `commands/moderation/ban.js` (original line 77): `config.logChannelId` does not exist; the key is `LOG_CHANNEL_ID`. The unban notice is never posted.
2. `commands/moderation/ban.js` (line 57): `borrar_mensajes * 60` is sent as seconds, so it deletes minutes of history, not N messages. The option description says "mensajes".
3. `commands/moderation/ban.js` (line 79) and `jail.js` (release timer): `setTimeout` above about 24.8 days fires immediately. Both `tiempo` (ban) and the jail regex (no upper bound) allow this.
4. `commands/moderation/jail.js` (lines 64-70): re-jailing overwrites `rolesPrevios` with the jail-state roles, losing the original roles. The old timer is not cancelled and can release the user early, deleting the newer record.
5. `commands/moderation/jail.js` (line 115): DM is not awaited and has no `.catch`, so a closed DM causes an unhandled rejection. The jail release itself is also unprotected by try/catch.
6. `commands/moderation/jail.js` (line 61, 105) and `free.js` (line 28): no role-hierarchy check; failures are unhandled. `free.js` and the timer delete the record before restoring roles, and skip the restore entirely if the member is not cached.
7. `commands/moderation/jail.js` (line 20): no `MOD_ROLES` check in code. Access depends only on the Discord default permission, which admins can override. **Fixed in `fix/permissions`.**
8. `commands/moderation/jail.js` (line 28): hardcoded role ID `<PERSISTENT_ROLE_ID>`, not in `config.json`.
9. `commands/moderation/seejail.js` (lines 15-17): `deferReply` before the permission check; the denial `reply()` then fails. **Fixed in `fix/permissions`.**
10. `commands/moderation/jailhistory.js` and `models/jailSchema.js` (`timesJailed`, `activo`): history is deleted on release, so `/jailhistory` shows at most one entry, `timesJailed` resets, and `activo` is unused.
11. `commands/moderation/seewarns.js` (lines 36-41) and `jailhistory.js` (line 34): more than 25 fields exceeds the Discord embed limit and fails.
12. `commands/moderation/seewarns.js` (line 38): the `'Desconocido'` fallback produces an invalid mention, because `moderatorId` is required.
13. `commands/moderation/removewarn.js` and `seewarns.js` (unsorted `find`): warn numbering depends on natural MongoDB order and changes after deletion.
14. `commands/moderation/unlock.js` (line 15): `SendMessages: true` opens the channel even if it was closed for other reasons.
15. `commands/moderation/ban.js` (line 2): `ms` is required but is not declared in `package.json`; it resolves to the hoisted `ms@2.1.3` that `mongoose` and `debug` depend on (verified in `package-lock.json`).
16. `commands/moderation/ban.js` (line 31) and `kick.js` (line 25): use Discord permissions only, while most other moderation commands use `MOD_ROLES`. Inconsistent policy.
17. `commands/moderation/warn.js` (line 25) and `removewarn.js` (line 23): denial replies are not ephemeral. `warn.js` has no default member permission, so it is visible to everyone. **Denials fixed in `fix/permissions`** (now ephemeral).
18. `services/prefixService.js` (line 11-22): a failed `load()` at startup is logged, then every guild uses the default prefix until restart (no retry, no notice to users).
19. `services/prefixService.js` (line 25): a custom prefix replaces the default prefix in that guild. If `c!` must keep working, this needs a change.
20. `commands/moderation/free.js` (line 1), `removewarn.js` (line 1), `setprefix.js` (line 1): import builders from `@discordjs/builders`, while other commands import from `discord.js`. Both packages are declared, so this works, but it is inconsistent.
21. `commands/moderation/jail.js`: in prefix mode there is no permission check at all, because default member permissions only apply to slash commands. Any member can jail. **Fixed in `fix/permissions`.**
22. `commands/moderation/seejail.js`: in prefix mode `editReply` edits the user's own message, which Discord refuses, so the command always fails for moderators.
23. Un-awaited replies/sends and the timer callbacks in `jail.js` and `ban.js` produce unhandled rejections, which terminate the process on Node 24.

---

## 14. Resolved questions

These were open during the first documentation pass and have been checked against the code and the installed packages (discord.js 14.27.0, mongoose 8.24.4).

- **Does `/lock` block moderators?** Only those whose roles have no explicit `SendMessages` allow on the channel (and who are not administrators or the guild owner). A role-level allow beats the `@everyone` deny. See section 7.
- **Is `/setprefix`'s ephemeral reply kept in prefix mode?** No. `normalizePayload` strips `flags` and `ephemeral`, so the reply is public. The same holds for `/say`, `/help` and every other ephemeral reply. See section 3.11.
- **Are the `members.cache.get` lookups reliable?** In slash mode yes (the resolved option member is cached before `execute`). In prefix mode only for mentions, not for raw IDs of offline members. See section 6.
- **Collection names:** `jails`, `warns`, `prefixes` (mongoose default pluralization, no explicit names). See section 9.3.
- **Where does `ms` come from?** `node_modules/ms` 2.1.3 is a hoisted transitive dependency: `mongoose` depends on `ms` 2.1.3 exactly and `debug` on `^2.1.3` (see `package-lock.json`). It is not in `package.json`, so a mongoose upgrade that drops it would break `/ban` at load time.
