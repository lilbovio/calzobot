# Utilities

The `utils/` folder holds helper modules shared by commands and events. None of them talks to Discord on its own, except `auditHelper.js` (which reads the audit log and sends messages) and `interactionCompat.js` (which builds fake interactions).

| Module | Purpose | Main users |
| --- | --- | --- |
| [`format.js`](#formatjs) | Coin amounts, percentages, durations, Discord timestamps, text truncation | `commands/economy/*`, `utils/economyErrors.js` |
| [`permissions.js`](#permissionsjs) | Staff check (owner or `MOD_ROLES`), Manage Server check, and a command's default member permissions | `commands/moderation/*`, `commands/utility/*`, `commands/economy/bet.js`, `utils/interactionCompat.js` |
| [`auditHelper.js`](#audithelperjs) | Finds who performed a guild action and sends audit embeds | `events/auditored/*.js` |
| [`interactionCompat.js`](#interactioncompatjs) | Runs slash-command definitions from prefix messages | `index.js` (for commands without `executeMessage`) |
| [`dbReady.js`](#dbreadyjs) | Tells whether MongoDB is connected right now, and the reply to give when it is not | `commands/moderation/*`, `events/jailRoleGuard.js` |
| [`configStore.js`](#configstorejs) | Saves keys to `config.json` at runtime and updates the cached config object | `commands/utility/setAuditoryChannel.js`, `commands/utility/setTicketsConfig.js` |
| `economyErrors.js` | Maps economy error codes to messages. Not documented here. | `commands/economy/*` |

## format.js

Pure display helpers. The file reads `COIN_EMOJI_NAME` and `COIN_EMOJI_ID` from `config.json`. If the ID is missing it falls back to the unicode coin U+1FA99.

### Exports

| Export | Signature | Returns |
| --- | --- | --- |
| `COIN_EMOJI` | `string` (constant) | `<:coin:ID>` or the unicode coin |
| `coin` | `coin(value: number) => string` | Emoji and grouped amount, for example `<:coin:ID> 1.234` |
| `formatCoins` | `formatCoins(value: number) => string` | Grouped whole number with `es-AR` separators. Floors the value and clamps negatives to 0 |
| `shareBar` | `shareBar(ratio: number, width = 14) => string` | Inline code span with block characters. Non-finite ratios count as 0 |
| `formatOdds` | `formatOdds(multiplier: number) => string` | `2.50x`, or an em dash for missing or non-finite input |
| `formatPercent` | `formatPercent(ratio: number) => string` | `12.5%` from `0.125`, or an em dash |
| `formatDuration` | `formatDuration(ms: number) => string` | Compact duration such as `2d 3h 5m`. Seconds appear only without days and hours. `0s` for zero or invalid input |
| `formatRemaining` | `formatRemaining(target: Date \| string \| number \| null) => string` | `ahora` when there is no target or it has passed, otherwise `formatDuration` of the difference |
| `timestamp` | `timestamp(target) => string` | `<t:UNIX:f>` (full date and time, shown in each viewer's time zone). Em dash for falsy input |
| `relativeTimestamp` | `relativeTimestamp(target) => string` | `<t:UNIX:R>` (relative, for example "in 2 hours") |
| `truncate` | `truncate(text: any, max: number) => string` | Text cut to `max` characters with a trailing `…` |

### Examples

From `commands/economy/work.js`:

```js
const { coin, relativeTimestamp } = require('../../utils/format');

embed.setDescription(`<@${interaction.user.id}>, ganaste **${coin(result.reward)}**.`);
```

From `commands/economy/steal.js`: `formatPercent(...)` and `relativeTimestamp(...)` are used the same way for the odds and the cooldown.

From `utils/economyErrors.js`: `formatRemaining(...)` turns a cooldown end time into text such as `ahora` or `1h 5m`.

From `commands/economy/bet.js`: `shareBar(share)` draws the pool split for each outcome, and `truncate(label, 100)` keeps labels inside Discord's embed limits.

## permissions.js

Staff checks. Staff are the user with `config.OWNER_ID` and any member with a role listed in `config.MOD_ROLES`. The function accepts both discord.js role collections (`roles.cache`) and plain arrays of role IDs (raw API payloads).

### Exports

| Export | Signature | Behavior |
| --- | --- | --- |
| `isStaff` | `isStaff(interaction) => boolean` | `false` if there is no `interaction.member`. `true` for the owner. Otherwise checks `MOD_ROLES` against the member's roles. |
| `requireStaff` | `requireStaff(interaction) => true` | Same check, but throws `Error('not_staff')`. Exported but not used anywhere in the repository. |
| `canManageGuild` | `canManageGuild(interaction) => boolean` | `false` if there is no `interaction.member` or no `permissions` object. `true` for the owner or a member with Manage Server (Administrator implies it). Used by `/set_auditory_channel`, `/set_tickets_config` and `/setwelcome`. |
| `hasDefaultMemberPermissions` | `hasDefaultMemberPermissions(member, command) => boolean` | Reads the command's `default_member_permissions` (from `command.data.toJSON()` or `command.data`). `true` when none is set, and for the owner. Otherwise `true` only when the member has every permission in the bitfield. `"0"` means administrators only. `false` when a permission is required and the member or `permissions` is missing. Used by `utils/interactionCompat.js` for prefix commands. |
| `checkModerationTarget` | `checkModerationTarget(actor, target, { action?, ignoreRoleIds?, extraRoleIds? }) => { ok: true } \| { ok: false, reason }` | Role-hierarchy check for `/jail`, `/free`, `/warn`, `/ban` and `/kick`: refuses self, the server owner, a target at or above the caller (skipped for the owner and `OWNER_ID`), and a target the bot cannot act on (`action`: `jail`/`free` manageable, `ban` bannable, `kick` kickable; no action, no bot rule). `ignoreRoleIds` leaves roles out of the target's position (the jail role), `extraRoleIds` adds roles (a jail's `rolesPrevios`). Without either list it uses `roles.highest`, as before. Fails closed when role data is missing. `reason` is the Spanish message to show. See [moderation.md](./moderation.md) section 6.1. |
| `fetchTargetMember` | `fetchTargetMember(guild, userId) => Promise<GuildMember \| null>` | `members.fetch()` (cache, then the API). `null` for "not a member" (Unknown Member, Unknown User, or a value that is not a snowflake); any other error is thrown. |

### Example

From `commands/economy/bet.js`:

```js
const { isStaff } = require('../../utils/permissions');

if (!isStaff(interaction)) {
    return interaction.reply({ content: `❌ ${MESSAGES.not_staff}`, flags: [64] });
}
```

Every staff check in the commands goes through `isStaff()`. `ban.js` and `kick.js` do not check `MOD_ROLES` at all and rely on Discord permissions.

## dbReady.js

Database readiness for the moderation commands. After startup, mongoose buffers model calls while disconnected and fails them after 10 s, which is past Discord's 3 s reply limit. Commands call `isDbReady()` before their first database call (and before any `deferReply()`) and reply `DB_UNAVAILABLE` at once.

| Export | Signature | Behavior |
| --- | --- | --- |
| `isDbReady` | `isDbReady() => boolean` | `true` only when `mongoose.connection.readyState` is 1 (connected). No query is run. |
| `DB_UNAVAILABLE` | `string` (constant) | Spanish reply: the database is not available, try again in a few minutes. |

Used by `/jail`, `/free`, `/warn`, `/seejail`, `/jailhistory`, `/seewarns`, `/removewarn`, by `/ban` for temporary bans only, and by `events/jailRoleGuard.js` (which then does nothing).

```js
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

if (!isDbReady()) {
    return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
}
```

## configStore.js

Runtime writes to the project `config.json`. Every module that does `require('../config.json')` gets the same cached object; `updateConfig()` writes the file and then assigns the new values to that object, so they apply at once without a restart.

| Export | Signature | Behavior |
| --- | --- | --- |
| `updateConfig` | `updateConfig(changes) => Promise<void>` | `changes` is a plain object of key to value. Re-reads `config.json` from disk (path from `__dirname`), applies only those keys, writes `config.json.tmp` and renames it over `config.json` (3 attempts, 100 ms apart, on `EPERM`/`EBUSY`/`EACCES`), then updates the cached object. Calls are queued, so two saves at the same time cannot lose each other's change. Rejects on a non-object argument, a read/parse error or a write error; the cached object is then unchanged. |

Details:

- The cached object is never serialized. The file is built from the disk copy plus `changes`, so values added to the cached object at runtime cannot leak into the file. (`index.js` puts `TOKEN` and `MONGO_URI` on its own copy, not on the cached object.)
- Formatting is kept. For a key whose old and new values are a string, number, boolean or `null`, only the value text is replaced; a new key is appended before the closing brace with the file's indentation. The result is parsed and compared with the expected content before it is used. Otherwise (nested values, an unusual layout) the whole file is rewritten with `JSON.stringify`, using the indentation, line ending (CRLF or LF), trailing newline and BOM detected from the file.
- Manual edits to `config.json` while the bot runs are kept on disk by the next save, but the cached object only sees the keys passed to `updateConfig()`.

```js
const { updateConfig } = require('../../utils/configStore');

try {
    await updateConfig({ TICKETS_CATEGORY_ID: category.id });
} catch (err) {
    console.error('No se pudo guardar config.json:', err);
    return interaction.reply({ content: '❌ No se pudo guardar la configuración.', flags: [64] });
}
```

## auditHelper.js

Support code for the audit-log feature in `events/auditored/`. The flow is:

1. An event such as `ChannelCreate` fires.
2. `findExecutor()` reads the last 6 audit-log entries of the matching type (cached for 1.2 s per guild) and returns the entry whose target matches. It ignores entries older than 10 s.
3. `buildEmbed()` builds a plain embed object.
4. `sendAudit()` sends it to `AUDITORY_CHANNEL_ID`.

The bot needs the **View Audit Log** permission.

### Exports

| Export | Signature | Returns |
| --- | --- | --- |
| `AuditLogEvent` | re-export of `discord.js` `AuditLogEvent` | Enum of audit action types |
| `getAuditoryChannel` | `getAuditoryChannel(guild: Guild \| null) => GuildBasedChannel \| null` | Channel for `AUDITORY_CHANNEL_ID`. Logs an error if it is set but missing from the guild cache |
| `findExecutor` | `findExecutor(guild, { type: number, targetId: string }) => Promise<GuildAuditLogsEntry \| null>` | Matching entry, or `null`. Never throws: fetch errors are logged |
| `sendAudit` | `sendAudit(guild, embed: object) => Promise<boolean>` | `true` if the message was sent. `false` if there is no channel or the send failed |
| `buildEmbed` | `buildEmbed({ executor?, color, description, footer }) => object` | Embed-shaped object. When `executor` is known the description starts with a mention and the author is set |

### Example

From `events/auditored/channelCreate.js`:

```js
const { Events, AuditLogEvent } = require('discord.js');
const { findExecutor, sendAudit, buildEmbed } = require('../../utils/auditHelper');

module.exports = {
    name: Events.ChannelCreate,
    async execute(channel) {
        if (!channel.guild) return;

        const entry = await findExecutor(channel.guild, {
            type: AuditLogEvent.ChannelCreate,
            targetId: channel.id
        });
        if (!entry) return;

        await sendAudit(channel.guild, buildEmbed({
            executor: entry.executor,
            color: 0x1f99e3,
            description: `creo el canal ${channel.url}`,
            footer: `ID de Autor: ${entry.executorId} | ID del canal: ${channel.id}`
        }));
    }
};
```

Known limitation: the cache key is the guild ID only, and `pickEntry` does not compare the action type. See the known issues list in [architecture.md](./architecture.md#known-issues).

## interactionCompat.js

Lets a command written for slash commands also run from a normal message. The module:

- reads the option definitions from the command's `data` (the slash-command JSON);
- parses the text after the command name. Tokens of the form `name:value` (or `name=value`) bind to options by name. Other tokens fill the first unassigned option. The last free-text option absorbs the remaining words;
- validates and converts each value the way Discord does: choices on string, integer and number options (by value or by name, case-insensitive; an exact value match wins over a name match), `min_length`/`max_length` on strings (counted in code points, also for the last option that takes the rest of the message), plain decimal numbers only (`0x10`, `1e3` and `Infinity` are rejected) with integer and `min_value`/`max_value` checks, booleans in Spanish or English, user and channel mentions. An empty value (`monto:`) counts as missing, for numbers too. For numeric choices the error lists `name (value)`;
- returns an object with the same methods the commands use (`reply`, `deferReply`, `editReply`, `followUp`, `options.getString`, `options.getUser`, and so on).

Errors are returned as Spanish messages plus a usage line in the form `Uso: \`c!<command> <option>:<texto> ...\``.

### Exports

| Export | Signature | Returns |
| --- | --- | --- |
| `buildMessageInteraction` | `buildMessageInteraction(message, args = [], command, prefix = '/') => { interaction, subcommand } \| { error, usage? }` | Interaction-like stub, or an error and usage line |
| `createMessageHandler` | `createMessageHandler(command) => (message, args, client?) => Promise<void>` | Async handler for prefix messages. It replies with errors itself |

### Example

From `index.js`, for commands that define only `execute()`:

```js
const { createMessageHandler } = require('./utils/interactionCompat.js');

if (!raw.executeMessage && typeof raw.execute === 'function') {
    raw.executeMessage = createMessageHandler(raw);
}
```

Prefix usage: `c!<command> <option>:<value> ...` parses each `name:value` pair. For commands with subcommands, the first token selects the subcommand, so `c!bet create ...` selects the `create` subcommand of `/bet`.

Limitations, from the code:

- `ephemeral` and `flags` (including `flags: [64]` / `MessageFlags.Ephemeral`) are removed from replies by `normalizePayload`, so ephemeral responses are public in prefix mode (verified for `/setprefix`, `/say`, `/help` and every other command).
- `editReply()` is implemented as `message.edit()` on the **user's** message. Discord does not let a bot edit another user's message, so any command that defers and then edits (today `/seejail`) fails in prefix mode.
- `setDefaultMemberPermissions` is applied: `createMessageHandler` checks it before `execute()` (see `hasDefaultMemberPermissions`). Other Discord-side checks that the slash path gets for free are not applied: `addChannelTypes` (a command that restricts channel types must check `channel.type` itself, as `/set_auditory_channel` does) and autocomplete. `setMinLength`/`setMaxLength` and numeric choices are applied (N1). Commands must still check permissions in code (see `/jail` in [moderation.md](./moderation.md)).
- Users, channels and roles are resolved from the cache only. A raw ID that is not cached becomes a plain stub object (`{ id, username, ... }` or `{ id, name, toString }`) without discord.js methods.
- `getAttachment()` always returns `null`.
- `createMessageHandler` requires `services/prefixService` inside the handler instead of at the top of the file. There is no circular dependency behind this (`prefixService` only requires its model and `config.json`), and Node's module cache returns the same instance either way, so it is a style choice with no effect.
- Unknown `name:value` keys produce an error. Extra plain words that have no option left to fill are dropped.
