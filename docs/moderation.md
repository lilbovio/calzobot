# Moderation

Documentation for the moderation area of the calzbot Discord bot (discord.js v14, mongoose, Node.js).

Files covered:

- `commands/moderation/*.js` (12 commands)
- `models/jailSchema.js`, `models/tempBanSchema.js`, `models/warnSchema.js`, `models/prefixSchema.js`
- `services/prefixService.js`, `services/moderationScheduler.js`, `events/moderationScheduler.js`

Placeholders used below: `<JAIL_ROLE_ID>`, `<PERSISTENT_ROLE_ID>`, `<LOG_CHANNEL_ID>`, `<MOD_ROLE_IDS>` (the list in `config.json` `MOD_ROLES`), `<OWNER_ID>`. Real values live in `config.json`, not in this document.

---

## 1. Overview

Moderation is built from three layers:

1. **Commands**: slash commands (and text-prefix invocation through `utils/interactionCompat.js`). Most commands are gated by staff status (the owner, or a role in the `MOD_ROLES` list in `config.json`, checked with `isStaff`). Ban and kick are gated by Discord permissions instead. `/jail` requires both staff status and Discord's Moderate Members permission.
2. **Persistence**: four MongoDB models (`Jail`, `TempBan`, `Warns`, `Prefix`).
3. **Scheduler**: `services/moderationScheduler.js` checks the stored release times once a minute (and once at startup) and releases jails and lifts temporary bans that are due. Nothing is kept in memory, so restarts lose nothing. See section 4.3.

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
| `/ban` | `/ban usuario [razon] [tiempo] [borrar_mensajes]` | Discord *Ban Members* | Bans a cached member. Optional duration, at most 365 days (lifted by the scheduler). Optional history cleanup (none, 1 h, 24 h, 7 d). |
| `/kick` | `/kick usuario [razon] [borrar_mensajes]` | Discord *Kick Members* | Kicks a cached member. Optionally deletes up to N of their messages in the current channel. |
| `/jail` | `/jail usuario tiempo [razon]` | Staff + Discord *Moderate Members* | Strips roles, gives the jail role, saves old roles. Released automatically by the scheduler (at most 365 days). |
| `/free` | `/free usuario` | Staff (`isStaff`) + hierarchy check | Releases a jailed user now and restores their roles. |
| `/seejail` | `/seejail usuario` | Staff (`isStaff`) | Shows remaining jail time, reason and `timesJailed` (ephemeral). |
| `/jailhistory` | `/jailhistory usuario` | Staff (`isStaff`) | Lists Jail records for a user. In practice at most one entry (see section 4). |
| `/warn` | `/warn usuario razon` | Staff (`isStaff`) + hierarchy check | Records a warning, posts it in the channel, DMs the user. |
| `/seewarns` | `/seewarns usuario` | Staff (`isStaff`) | Lists all warnings for a user (public embed). |
| `/removewarn` | `/removewarn usuario numero` | Staff (`isStaff`) | Deletes the warning at position `numero` (1-based). |
| `/lock` | `/lock` | Discord *Manage Channels* + staff | Denies `SendMessages` for `config.LOCK_ROLE_ID` (or `@everyone`) in the current channel. |
| `/unlock` | `/unlock` | Discord *Manage Channels* + staff | Clears `SendMessages` (`null`, inherit) for `config.LOCK_ROLE_ID` (or `@everyone`) in the current channel. |
| `/setprefix` | `/setprefix prefijo` | Staff (`OWNER_ID` or MOD_ROLES) | Sets a per-guild text-command prefix (1-5 characters). |

"Discord *X*" means the builder sets `setDefaultMemberPermissions(X)`. Server admins can override default permissions in the Discord integration settings, so the default is not a hard guarantee.

**Prefix mode applies default member permissions too.** Discord enforces `setDefaultMemberPermissions` only for slash commands. `utils/interactionCompat.js` now checks the same value before `execute()` runs for prefix commands (`c!jail ...`), so a member without Moderate Members cannot run `/jail` by prefix either. `/jail` also checks staff in `execute()`. `/ban` and `/kick` check `member.permissions` in code. The other moderation commands check staff in code. Commands that define `executeMessage()` (for example `ping`) bypass this check.

---

## 3. Commands

### 3.1 `/ban`

- **Usage:** `/ban usuario:<user> [razon:<text>] [tiempo:<10m|1h|2d>] [borrar_mensajes:<choice>]`
- **Options:**
  - `usuario` (required): user to ban.
  - `razon` (optional, default `No especificada`, at most 500 characters).
  - `tiempo` (optional): duration parsed by the `ms` package, more than 0 and at most 365 days. Omit for a permanent ban.
  - `borrar_mensajes` (optional integer choice): seconds of message history to delete. `No borrar` (0, default), `Última hora` (3600), `Últimas 24 horas` (86400), `Últimos 7 días` (604800, Discord's maximum). In prefix mode type the number of seconds; other values are rejected.
- **Permission:** Discord *Ban Members*, checked in code (`permissions.has`) and via default member permissions. `MOD_ROLES` is not consulted. The target must also pass the hierarchy check (section 6.1).
- **Behavior:**
  1. Rejects self-ban.
  2. Looks the target up with `fetchTargetMember()` (cache, then the API). A user who is not in the guild gets "Usuario no encontrado"; any other lookup error (network) gives the generic error reply. Banning a user who is not in the server is not supported.
  3. Runs `checkModerationTarget(..., { action: 'ban' })` (section 6.1). A refusal is an ephemeral message and nothing is changed.
  4. If `tiempo` is given, parses it with `ms()`. Anything that is not a finite number above 0, or is over 365 days, gets an error reply before the ban. A temporary ban while MongoDB is down (`isDbReady()`, `utils/dbReady.js`) is refused here with the ephemeral "base de datos no disponible" message, before the ban.
  5. Calls `member.ban({ reason, deleteMessageSeconds: borrar_mensajes })`.
  6. Temporary ban: upserts a `TempBan` document (`guildId`, `userId`, `expiresAt`, `reason`, `moderatorId`), so a second temporary ban replaces the first expiry. Permanent ban: deletes any `TempBan` for the user, so an earlier temporary ban does not lift it. A permanent ban while MongoDB is down still bans; the delete is skipped (it would wait 10 s for the mongoose buffer and miss Discord's 3 s reply limit) and the reply warns that an older `TempBan` may still lift it.
  7. Replies with a red embed (public).
- **DB effects:** upserts or deletes one `TempBan` document.
- **Unban:** done by the scheduler when `expiresAt` passes (section 4.3), which posts a "Usuario Desbaneado" embed to `LOG_CHANNEL_ID`. If the user was already unbanned by hand (Discord error 10026, Unknown Ban), the record is just removed.
- **DMs:** none.
- **Errors:** any thrown error (for example, role hierarchy) is emitted on the client and the user gets a generic ephemeral message. If the ban succeeds but the `TempBan` write fails, the error is emitted and the reply carries a warning: for a temporary ban, that it will not be lifted automatically (unban by hand); for a permanent ban, that an older `TempBan` may still lift it.
- **Caveat:** temporary bans made before the scheduler was deployed have no `TempBan` record and are never lifted automatically.
- **Example:** `/ban usuario:@user razon:Spam tiempo:1d borrar_mensajes:Últimas 24 horas`

### 3.2 `/kick`

- **Usage:** `/kick usuario:<user> [razon:<text>] [borrar_mensajes:<1-50>]` (`razon` at most 500 characters; the embed truncates longer prefix reasons)
- **Permission:** Discord *Kick Members*, checked in code and via default permissions. `MOD_ROLES` is not consulted. The target must also pass the hierarchy check (section 6.1).
- **Behavior:**
  1. Rejects self-kick and users who are not in the guild (`fetchTargetMember()`: cache, then the API), then runs `checkModerationTarget(..., { action: 'kick' })` (section 6.1) before deleting any message.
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
  - `tiempo` (required): integer followed by `d`, `h` or `m`. Anything else, `0`, and more than 365 days are rejected. Example: `1d`, `5h`, `30m`.
  - `razon` (optional, default `No especificada`, at most 500 characters).
- **Permission:** staff (`isStaff`, checked first in `execute()`: the owner or a `MOD_ROLES` role) **and** Discord *Moderate Members* (default member permission, enforced for slash commands and for prefix commands). The target must also pass the hierarchy check (section 6.1, `action: 'jail'`, which needs the bot's highest role above the target's), before any database or role change. The jail role does not count in that check; on a re-jail the saved `rolesPrevios` do.
- **Database down:** answered at once with an ephemeral "base de datos no disponible" message (`utils/dbReady.js`), before anything else is read.
- **Behavior:** see section 4 (the jail system).
- **DB effects:** creates or updates one `Jail` document.
- **Logging:** the release is logged to `LOG_CHANNEL_ID`. The jail action itself is not logged anywhere; it only produces the public embed.
- **DMs:** the user is DMed when the scheduler releases them (a closed DM is ignored).
- **Errors:** a failed role change is answered with an ephemeral error and the database change is undone. Database errors are not caught in the command; they reach the try/catch in `events/interactionCreate.js` (slash) or `createMessageHandler` (prefix), which log them and send a generic error.
- **Example:** `/jail usuario:@user tiempo:1d razon:Spam`

### 3.4 `/free`

- **Usage:** `/free usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role). The target must also pass the hierarchy check (section 6.1, `action: 'free'`).
- **Behavior:**
  1. With MongoDB down, replies at once with the ephemeral "base de datos no disponible" message (`utils/dbReady.js`).
  2. Reads the user's `Jail` document. If none exists: "Este usuario no está en Jail."
  3. Looks the member up with `fetchTargetMember()` and runs `checkModerationTarget(..., { action: 'free', ignoreRoleIds: [JAIL_ROLE_ID], extraRoleIds: rolesPrevios })`: the jail role does not count, the roles the member had before the jail do. A user who is not in the server is not checked (the release then just removes the record). A refusal is ephemeral and nothing is changed. A failed lookup (network) gives the generic error reply.
  4. Calls `releaseJail()` from `services/moderationScheduler.js`, the same routine as the automatic release (section 4.3): restore roles, then delete the record, DM the user, post to `LOG_CHANNEL_ID`.
  5. Replies by result: released, a green embed (public); member left the server, an ephemeral note that the record was removed; roles could not be restored, an ephemeral error saying the user is still jailed (the record is kept).
- **DB effects:** deletes the `Jail` document, except when the restore fails.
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
- **Important:** `/free` and the scheduler **delete** the record, so this command shows only the current (unreleased) jail, at most one entry. It is not a real history. The only cumulative count is `timesJailed`, and that resets to 1 after a record is deleted. See section 4 and section 13.
- **Limit:** Discord allows 25 embed fields. More records would fail (not caught).
- **Example:** `/jailhistory usuario:@user`

### 3.7 `/warn`

- **Usage:** `/warn usuario:<user> razon:<text>` (both required; `razon` at most 500 characters, truncated in the embeds)
- **Permission:** staff (`isStaff`), checked in code. No Discord default permission is set, so the command is visible to everyone in the picker. A non-staff caller gets an ephemeral denial.
- **Behavior:**
  1. Rejects self-warn.
  2. Checks staff (`isStaff`). With MongoDB down, replies at once with the ephemeral "base de datos no disponible" message.
  3. Looks the member up and runs `checkModerationTarget()` with no `action` (section 6.1; no bot-capability rule) and `ignoreRoleIds: [JAIL_ROLE_ID]`; when the member has a `Jail` record, its `rolesPrevios` are passed as `extraRoleIds`, as in `/free`. A user who is not in the server is not checked.
  4. Creates a `Warns` document.
  5. Replies with a yellow embed (public) showing moderator, reason and date.
  6. DMs the user a warning embed (failure only logged to the console).
- **DB effects:** creates one `Warns` document.
- **Logging:** none to `LOG_CHANNEL_ID`.
- **Example:** `/warn usuario:@user razon:Lenguaje ofensivo`

### 3.8 `/seewarns`

- **Usage:** `/seewarns usuario:<user>`
- **Permission:** staff (`isStaff`: the owner or a `MOD_ROLES` role).
- **Behavior:** lists all `Warns` documents for the user in this guild as embed fields numbered 1..N, each showing reason, moderator and date. "No tiene advertencias" is ephemeral; the list is public.
- **Ordering:** unsorted MongoDB query. MongoDB does not guarantee any order without `sort()`. In practice a small, unsharded collection usually returns natural (insertion) order, but this is not a contract. The numbers are positions in that result and must match `/removewarn`, which runs its own unsorted query.
- **Limits:** at most 24 warnings are shown, each reason truncated to fit a 256-character field name, and the list stops early when the embed would pass about 5500 characters. An `…` field then says how many more there are (`y N más`). Older reasons saved before the 500-character limit are truncated too.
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
  - `/lock` sets `permissionOverwrites.edit(targetId, { SendMessages: false })` where `targetId = config.LOCK_ROLE_ID || guild.id`: denies sending for the configured lock role (or `@everyone`) in the current channel.
  - `/unlock` sets `{ SendMessages: null }` on `targetId`: clears the channel-level `SendMessages` bit so it inherits from the category/server instead of forcing an explicit allow.
- **DB effects:** none. Discord overwrites are the only state.
- **Logging:** none.
- **Caveats:** the previous channel-level overwrite is not saved, so `/unlock` resets `SendMessages` to inherit rather than restoring a manual channel-level deny. Both commands fail in threads and when the bot lacks permissions (not caught).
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

Temporary bans are stored the same way, one `TempBan` document per guild and user (section 9.4).

Config keys used:

- `JAIL_ROLE_ID` = `<JAIL_ROLE_ID>`, the role that marks a jailed member.
- `LOG_CHANNEL_ID` = `<LOG_CHANNEL_ID>`, where releases are logged.
- A hardcoded persistent role `<PERSISTENT_ROLE_ID>` (`PERSISTENT_ROLE_ID` in `services/moderationScheduler.js`, shared with `jail.js` through `jailRoleIds()`). It is kept while jailed, not taken from config.

### 4.2 Jailing (`/jail`)

1. Check staff and that MongoDB is connected (`isDbReady()`), fetch the target, look up the existing record, and run the hierarchy check (section 6.1) with the jail role ignored and, on a re-jail, the record's `rolesPrevios` counted. So a moderator below the jail role can still jail or extend a jailed member who ranked below them, and a junior moderator cannot extend the jail of someone who outranked them before it. Then parse `tiempo` with `/^(\d+)([dhm])$/`. Convert to milliseconds. Reject 0 and anything over 365 days.
2. Build the reply embed. Nothing has changed yet.
3. **No record:** snapshot `member.roles.cache` into `rolesPrevios`, create the record (`timesJailed: 1`), then `member.roles.set([JAIL_ROLE_ID])` (plus `<PERSISTENT_ROLE_ID>` if the member has it). If the role change fails, the record is deleted again and the moderator gets an ephemeral error.
4. **Record exists** (re-jail): `rolesPrevios` is kept, because it holds the original roles. `liberacion` and `razon` are replaced and `timesJailed` goes up by one. If the jail state was undone by hand (jail role missing, or other non-managed roles given back), the roles are set to the jail role (plus the persistent role) again; if that fails, the old values are written back.
5. Reply with the jail embed (public). No timer is created.

### 4.3 Release (automatic or `/free`)

`services/moderationScheduler.js` runs one pass when the bot is ready (`events/moderationScheduler.js`) and then every 60 seconds. A pass that is still running when the next tick comes is not overlapped; the tick is skipped. A tick is also skipped while MongoDB is disconnected (`mongoose.connection.readyState !== 1`): the scheduler logs `Planificador en pausa` once when it notices the outage and `Planificador reanudado` once when the database is back, and catches up on the next pass. Each pass:

1. Finds every `Jail` with `liberacion <= now` and `releaseFailed` not `true`, and calls `releaseJail()` on it. `/free` calls the same function.
2. Finds every `TempBan` with `expiresAt <= now`, unbans the user, deletes the record and posts "Usuario Desbaneado" to `LOG_CHANNEL_ID`.

Records whose guild is not in the client cache are skipped and retried on the next pass. Each record has its own try/catch, so one failure does not stop the others, and a failed record is kept for the next pass.

`releaseJail()`:

1. Fetches the member from Discord (not only the cache). If Discord says Unknown Member (10007), the member left: the record is deleted and nothing else happens. Any other fetch error leaves the record for the next pass.
2. Restores `rolesPrevios` with `roles.set`. Saved roles that were deleted, or that the bot cannot assign (managed roles, roles at or above the bot's highest role), are left out unless the member still has them. The jail role itself is never restored. If `roles.set` still fails (for example the bot cannot remove the jail role), the record is kept and retried on the next pass. Only requests Discord rejects (HTTP 4xx other than 429, such as Missing Permissions) are counted; outages, rate limits and network errors are retried without limit. After 3 counted automatic failures, `releaseFailed` is set to `true` (stopping further automatic retries until `/free` or a re-jail) and a one-time warning embed is posted to `LOG_CHANNEL_ID`.
3. Deletes the record only after the roles were restored.
4. DMs the user (a closed DM is ignored) and posts a release embed to `LOG_CHANNEL_ID`.

### 4.4 Known consequences

- **Restarts:** nothing is lost. A jail that expired while the bot was down is released on the first pass after startup. Releases happen up to a minute late.
- **Leaving the server:** a member who is not in the server when the release is due loses the record (they are free). A member who rejoins **before** the release time is jailed again (section 4.5).
- **`timesJailed`:** the record is deleted on release, so the counter starts again at 1 on the next jail. It is not a lifetime count.
- **Hierarchy:** `/jail` refuses up front when the bot cannot manage the target (section 6.1). `roles.set` can still fail (for example the bot lacks Manage Roles, or the jail role is above the bot's role): `/jail` reports it and undoes the record; `/free` reports it and keeps the record.
- **Long durations:** capped at 365 days.

### 4.5 Rejoin while jailed (`events/jailRejoin.js`)

On `guildMemberAdd` the bot looks up the member's `Jail` record in that guild. If it exists and `liberacion` is still in the future, `applyJailState()` (`services/moderationScheduler.js`) sets the roles to `jailRoleIds()`, the same list `/jail` uses (the persistent role only if the member has it, which a new joiner does not). `rolesPrevios` is not touched, so the release still restores the original roles. A notice goes to `LOG_CHANNEL_ID`: red "re-jaileado" when the roles were set, orange with a permissions hint when `roles.set` failed (nothing retries it). When the roles were set, a second check 15 s later removes roles that another bot added after the join (it re-reads the record first). An expired record is left to the scheduler. Errors are logged; the welcome message (`events/guildMemberAdd.js`) is a separate listener and runs regardless. Limits are listed in `docs/known-issues.md` N6.

`events/jailRoleGuard.js` (`guildMemberUpdate`) covers roles added later: for 10 minutes after a member joins, if roles other than the jail roles, `@everyone` and managed roles are added and the member has an active `Jail` record, `applyJailState()` runs again. Its own update adds only jail roles, so it does not loop. It skips a member whose release is in progress (`isReleasing()` in `services/moderationScheduler.js`), so the roles `/free` restores are not taken away again. It does nothing while MongoDB is down, and it does not post to `LOG_CHANNEL_ID`. Staff who add roles by hand to a jailed member in those 10 minutes also see them removed.

---

## 5. Warn system

- Warnings are independent documents in `Warns`. They are never merged or expired.
- `/warn` creates one; `/seewarns` lists them in query order; `/removewarn` deletes by position.
- Positions are not stable identifiers. They depend on the unsorted query and shift after every deletion.
- Warnings are not linked to jails, mutes or bans. There is no escalation rule.

---

## 6. Ban and kick details

- `/ban`, `/kick`, `/jail`, `/free` and `/warn` look the target up with `fetchTargetMember()` (`utils/permissions.js`): `members.fetch()`, which uses the cache first and the API otherwise, so a raw user ID works in prefix mode too. Only Unknown Member (10007) and Unknown User (10013) mean "not in the server"; a value that is not a snowflake is treated the same without calling the API; any other error is thrown and becomes the generic error reply. Background on the cache:
  - `index.js` requests the `GuildMembers` intent, but discord.js uses `large_threshold: 50`, so in guilds above 50 members the initial `GUILD_CREATE` does not carry the offline members. They enter the cache only when they appear in an event.
  - **Slash mode is reliable:** for a user option, Discord sends the resolved member in the interaction and discord.js adds it to `guild.members.cache` before `execute` runs (`CommandInteraction.transformOption`). If the target is in the guild, the lookup succeeds.
  - **Prefix mode is reliable for mentions only:** a mention in the message carries member data that discord.js caches. A raw user ID (`usuario:123...`) for an offline, never-seen member is not in the cache, so a cache-only lookup answers "Usuario no encontrado". The commands listed above now fetch.
  - **Jail release (scheduler and `/free`):** uses `guild.members.fetch`, so it does not depend on the cache.
- Both commands, and `/jail`, check role hierarchy first (section 6.1). Anything Discord still rejects is caught.
- `/kick` writes nothing to the database or to `LOG_CHANNEL_ID`. `/ban` writes a `TempBan` record for temporary bans; the unban (not the ban) is logged.

### 6.1 Hierarchy check (`checkModerationTarget`)

`checkModerationTarget(actor, target, { action, ignoreRoleIds, extraRoleIds })` in `utils/permissions.js` returns `{ ok }` or `{ ok: false, reason }` (the Spanish message shown, ephemeral). `/jail`, `/free`, `/warn`, `/ban` and `/kick` call it after finding the target and before any side effect. Rules, in order:

1. No target: allowed (the commands refuse a missing target themselves before calling it).
2. Target is the caller: refused.
3. Target is the server owner: refused, for everyone.
4. Caller is the server owner or `OWNER_ID`: rule 5 is skipped.
5. Target's highest role position is **equal to or above** the caller's: refused. If either position is missing (raw or partial member data), the check refuses (fails closed). The target's position is the highest of its current roles minus `ignoreRoleIds`, plus the roles in `extraRoleIds` (looked up in the guild role cache; deleted roles and IDs in `ignoreRoleIds` are skipped). With neither list (`/ban`, `/kick`), it is `roles.highest`, as before.
6. The bot cannot act on the target: refused with "No puedo moderar a ese usuario". `jail` and `free` check `member.manageable`, `ban` `member.bannable`, `kick` `member.kickable` (all: the bot's highest role is above the target's, and for ban/kick the bot has the permission). Without an action (`/warn`) this rule is skipped. Applies to owners too, so they get a clear message instead of a Discord error.

`/jail`, `/free` and `/warn` pass `ignoreRoleIds: [JAIL_ROLE_ID]`, so a jailed member is compared by their real roles, not by the jail role. The persistent role is **not** ignored: it is a real role the member held before the jail (it is also in `rolesPrevios`), so ignoring it would only let a lower moderator start a new jail on someone it ranks above them. On a re-jail, on `/free` and on `/warn` of a jailed member, `extraRoleIds` is the record's `rolesPrevios`, so a junior moderator cannot extend or end the jail of someone who outranked them before it.

---

## 7. Lock and unlock details

- Target: `config.LOCK_ROLE_ID` when configured, falling back to `@everyone` (the guild ID). *(Future dashboard proposal: make `LOCK_ROLE_ID` editable in `guildsettings` and the web dashboard.)*
- Scope: the channel where the command runs.
- `/lock` denies `SendMessages`. `/unlock` sets `SendMessages: null` (inherit).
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

Indexes: `_id`, and `liberacion` (used by the scheduler).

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

### 9.4 `TempBan` (`models/tempBanSchema.js`, collection `tempbans`)

One active temporary ban. Deleted when the scheduler lifts it, or by a later permanent `/ban` of the same user.

| Field | Type | Required | Default | Meaning |
|---|---|---|---|---|
| `guildId` | String | yes | - | Guild ID |
| `userId` | String | yes | - | Banned user's Discord ID |
| `expiresAt` | Date | yes | - | When the ban is lifted |
| `reason` | String | no | - | Reason given with `/ban` |
| `moderatorId` | String | no | - | Moderator who issued the ban |

Indexes: unique `{ guildId, userId }` (one temporary ban per user), and `expiresAt` (used by the scheduler).

Collection names: no model sets an explicit `collection` option, so mongoose pluralizes and lowercases the model name. Verified with mongoose 8.24.4 (`Model.collection.collectionName`): `Jail` -> `jails`, `Warns` -> `warns`, `Prefix` -> `prefixes`. (The other models: `AFK` -> `afks`, `Welcome` -> `welcomes`, `Message` -> `messages`, `Wallet` -> `wallets`, `EconomyLedger` -> `economyledgers`, `BetMarket` -> `betmarkets`, `Wager` -> `wagers`.)

---

## 10. Logging and DMs, summary

| Action | Log channel | DM to target |
|---|---|---|
| `/ban` (temporary expiry) | `LOG_CHANNEL_ID` (by the scheduler) | No |
| `/ban`, `/kick` | No | No |
| `/jail` | No | No |
| `/jail` release (scheduler) | `LOG_CHANNEL_ID` | Yes (failure ignored) |
| `/free` | `LOG_CHANNEL_ID` | Yes (failure ignored) |
| `/warn` | No | Yes (failure logged to console) |
| `/lock`, `/unlock`, `/removewarn`, `/setprefix` | No | No |

No moderation action is audited. Verified: `utils/auditHelper.js` is required only by `events/auditored/*.js`, which cover channel create/update/delete and message delete/edit/bulk delete. The side effects of moderation commands are not caught there either: `/lock` and `/unlock` change permission overwrites, which `channelUpdate.js` does not compare, and `pickEntry` drops audit entries whose executor is the bot (`CLIENT_ID`). Bans, kicks and role changes have no audit listener at all.

---

## 11. Error handling summary

- Ban and kick wrap execution in try/catch and emit the error on the client.
- The other commands are mostly unwrapped. Errors thrown while `execute` is awaited reach the try/catch in `events/interactionCreate.js`, which logs them and sends a generic ephemeral error. They are not unhandled.
- Fire-and-forget replies and sends in `ban.js`, `kick.js`, `jail.js`, `free.js` and the scheduler have a `.catch`. `removewarn.js` still has two un-awaited replies; `index.js` logs such unhandled rejections instead of letting them stop the bot.
- The scheduler catches every error per record and per pass; nothing escapes the interval.
- Prefix invocations are wrapped by `createMessageHandler` in `utils/interactionCompat.js`, which replies with a generic message.
- MongoDB down after startup: `/jail`, `/free`, `/warn`, `/seejail`, `/jailhistory`, `/seewarns` and `/removewarn` check `isDbReady()` (`utils/dbReady.js`) after the staff check and reply at once with an ephemeral "base de datos no disponible" message, instead of waiting 10 s for the mongoose buffer and missing Discord's 3 s limit. `/ban` refuses only temporary bans; a permanent ban still works.

---

## 12. Example session

```
/warn usuario:@Alice razon:Spam          -> Warns doc #1, public embed, DM to Alice
/warn usuario:@Alice razon:Flood         -> Warns doc #2
/seewarns usuario:@Alice                 -> lists 1. Spam, 2. Flood
/removewarn usuario:@Alice numero:1      -> deletes "Spam"; Flood is now #1
/jail usuario:@Alice tiempo:2h razon:Raid
    -> Jail doc created, roles replaced by [<JAIL_ROLE_ID>], released by the scheduler in 2h
/seejail usuario:@Alice                  -> remaining time, reason, timesJailed: 1
/free usuario:@Alice                     -> doc deleted, roles restored, DM, log embed
```

---

## 13. Missing / suggested

### Missing features

- **No `/unban`.** Only temporary bans auto-expire.
- **No timeout or mute command.** Discord's native timeout (`communicationDisabledUntil`) is not used.
- **No moderation log.** Ban, kick, jail, warn and lock actions are not logged to a channel or a database collection.
- **No warn escalation or expiry.**
- **No lifetime jail history.** The `Jail` document is deleted on release.

### Bugs and risks (see also the comments in the code)

Line numbers refer to the files before the explanatory comments were added. Items 1-6, 11 (for `/seewarns`), 15 and 23 were fixed in `fix/moderation-reliability`; see `docs/known-issues.md` (C3-C6, H1-H3, H11).

1. `commands/moderation/ban.js` (original line 77): `config.logChannelId` does not exist; the key is `LOG_CHANNEL_ID`. The unban notice is never posted.
2. `commands/moderation/ban.js` (line 57): `borrar_mensajes * 60` is sent as seconds, so it deletes minutes of history, not N messages. The option description says "mensajes".
3. `commands/moderation/ban.js` (line 79) and `jail.js` (release timer): `setTimeout` above about 24.8 days fires immediately. Both `tiempo` (ban) and the jail regex (no upper bound) allow this.
4. `commands/moderation/jail.js` (lines 64-70): re-jailing overwrites `rolesPrevios` with the jail-state roles, losing the original roles. The old timer is not cancelled and can release the user early, deleting the newer record.
5. `commands/moderation/jail.js` (line 115): DM is not awaited and has no `.catch`, so a closed DM causes an unhandled rejection. The jail release itself is also unprotected by try/catch.
6. `commands/moderation/jail.js` (line 61, 105) and `free.js` (line 28): no role-hierarchy check (**fixed for `/jail`, `/ban`, `/kick` in `fix/jail-evasion-hierarchy-db`**, section 6.1); failures are unhandled. `free.js` and the timer delete the record before restoring roles, and skip the restore entirely if the member is not cached.
7. `commands/moderation/jail.js` (line 20): no `MOD_ROLES` check in code. Access depends only on the Discord default permission, which admins can override. **Fixed in `fix/permissions`.**
8. `commands/moderation/jail.js` (line 28): hardcoded role ID `<PERSISTENT_ROLE_ID>`, not in `config.json`. Now `PERSISTENT_ROLE_ID` in `services/moderationScheduler.js`; still hardcoded.
9. `commands/moderation/seejail.js` (lines 15-17): `deferReply` before the permission check; the denial `reply()` then fails. **Fixed in `fix/permissions`.**
10. `commands/moderation/jailhistory.js` and `models/jailSchema.js` (`timesJailed`, `activo`): history is deleted on release, so `/jailhistory` shows at most one entry, `timesJailed` resets, and `activo` is unused.
11. `commands/moderation/seewarns.js` (lines 36-41) and `jailhistory.js` (line 34): more than 25 fields exceeds the Discord embed limit and fails.
12. `commands/moderation/seewarns.js` (line 38): the `'Desconocido'` fallback produces an invalid mention, because `moderatorId` is required.
13. `commands/moderation/removewarn.js` and `seewarns.js` (unsorted `find`): warn numbering depends on natural MongoDB order and changes after deletion.
14. `commands/moderation/unlock.js`: fixed in `fix/unlock-inherit` (`SendMessages: null` instead of `true`).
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
- **Are the `members.cache.get` lookups reliable?** In slash mode yes (the resolved option member is cached before `execute`). In prefix mode only for mentions, not for raw IDs of offline members. `/ban`, `/kick` and `/jail` now use `members.fetch()` instead. See section 6.
- **Collection names:** `jails`, `warns`, `prefixes` (mongoose default pluralization, no explicit names). See section 9.3.
- **Where does `ms` come from?** It is now declared in `package.json` (`^2.1.3`). Before, it resolved only as a hoisted dependency of `mongoose` and `debug`.
