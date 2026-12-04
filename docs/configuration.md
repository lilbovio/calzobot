# Configuration

The bot reads its settings from two places:

1. **Environment variables** from `.env` (secrets). Loaded by dotenv in `index.js`.
2. **`config.json`** at the repository root (IDs and non-secret settings).

Never commit `.env` or any file that holds a token. `.gitignore` already lists `.env` and `tokens.txt`. Examples in this document use placeholders such as `<CHANNEL_ID>`. Do not paste real values into docs or commits.

## Environment variables

| Variable | Required | Used in | Purpose |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | yes | `index.js` (`config.TOKEN`, login and REST command registration) | Bot token. Startup throws if it is missing or starts with `replace_with_`. |
| `MONGO_URI` | yes | `index.js` (`mongoose.connect`) | MongoDB connection string. Use a replica set (see below). |
| `YOUTUBE_API_KEY` | yes (checked at startup) | `services/youtubeNotifier.js` (API requests), `events/youtubeVideos.js` (runtime check) | YouTube Data API key used to announce new videos. Startup throws if it is missing. |
| `MONGO_DNS_SERVERS` | no | `index.js` (`applyMongoDnsServers`, runs at startup before the MongoDB connection) | Comma-separated IP addresses used as DNS servers for the MongoDB SRV lookup. Unset by default. See below. |

Check for these names: `grep -rn "process.env" --include=*.js .`. The first three are required. `MONGO_DNS_SERVERS` is optional. Those four are the only ones the code reads.

### Test and production databases

The test and production bots can use the same MongoDB cluster, but each needs its own database, named in the path of `MONGO_URI`:

| Environment | Database | Set in |
| --- | --- | --- |
| Production (host) | `calzbot` | `.env` on the host |
| Local / test | `calzbot_test` | `.env` and `dashboard/.env` on your machine |

```dotenv
MONGO_URI=mongodb+srv://<USER>:<PASSWORD>@<CLUSTER_HOST>/calzbot_test
```

- Some data is not separated by guild (for example the bot heartbeat in `botstatuses`, stored messages and dashboard sessions), so a shared database mixes test and production data.
- Always name a database. Without one, MongoDB uses `test`.
- A new database starts empty. The bot creates the collections as it needs them and imports the guild settings from your local `config.json` on the first start; economy, warns, jails, custom prefixes and welcome settings start from zero.
- On a `mongodb://` (non-SRV) URI without `authSource`, the database in the path is also used to authenticate. Add `authSource=admin` (or the database that holds your user) to the query if the login fails after changing the name.

### `MONGO_DNS_SERVERS` (optional)

Set it only when the MongoDB connection fails with `querySrv EREFUSED` (or `ETIMEOUT` / `ENOTFOUND`) on a `mongodb+srv://` URI. Example:

```dotenv
MONGO_DNS_SERVERS=1.1.1.1,8.8.8.8
```

- Format: IPv4 or IPv6 addresses separated by commas. Spaces around entries are ignored. Entries that are not IP addresses are skipped with a warning. If no valid entry remains, the variable is ignored and a warning is logged.
- Startup logs the servers it applies. Leaving the variable unset or empty changes nothing.
- Scope: the setting calls `dns.setServers()`, which only affects `dns.resolve*()`. The MongoDB driver uses that for SRV and TXT lookups, so only the MongoDB connection is affected. HTTP clients (discord.js, axios) use `dns.lookup()` and keep the system resolver.

Example `.env` (placeholders only):

```dotenv
DISCORD_TOKEN=<BOT_TOKEN>
MONGO_URI=mongodb://<USER>:<PASSWORD>@<HOST>:27017/<DB_NAME>?replicaSet=<RS_NAME>
YOUTUBE_API_KEY=<YOUTUBE_API_KEY>
```

`index.js` checks for `replace_with_` at the start of each value. Keep that check in mind if you use placeholder text.

## config.json

`config.json` is loaded with `require` in many modules, which all share one cached object. `index.js` copies it into its own snapshot at startup and adds `TOKEN` and `MONGO_URI` from the environment to that copy (the secrets never reach the cached object or the file). The editable settings below live in MongoDB, not in `config.json`; see [Settings stored in MongoDB](#settings-stored-in-mongodb). `config.json` is never written at runtime.

| Key | Type | Used in | Meaning |
| --- | --- | --- | --- |
| `PREFIX` | string or string[] | `services/prefixService.js:25`, `commands/utility/botinfo.js` | Default prefix(es) for prefix commands. A guild can override it with `setprefix`. Default fallback is `c!`. |
| `COIN_EMOJI_NAME` | string | `utils/format.js` | Name of the custom coin emoji. Defaults to `coin`. |
| `COIN_EMOJI_ID` | snowflake | `utils/format.js` | ID of the custom coin emoji. If empty, a unicode coin is used. |
| `OWNER_ID` | snowflake | `utils/permissions.js` (`isStaff`), `commands/utility/botinfo.js`, `services/errorReporter.js`, `commands/utility/bugreport.js` | User who always counts as staff. Also receives the error DMs and the `/bugreport` DMs (see [error-reporting.md](error-reporting.md)); this user must allow DMs from the bot. |
| `BUG_REPORT_CHANNEL_ID` | snowflake | `commands/utility/bugreport.js` | Channel where `/bugreport` posts reports (fetched, so it need not be cached). If it is missing or the send fails, the report still goes to the owner by DM and the reply says it could not be posted in the channel. |
| `CLIENT_ID` | snowflake | `index.js` (REST route), `utils/auditHelper.js` | Application (bot) ID. Used to register slash commands and to ignore the bot's own audit entries. |
| `GUILD_ID` | snowflake | `index.js` (`ready` handler) | The guild where slash commands are registered. Registration replaces all guild commands. |
| `LOG_CHANNEL_ID` | snowflake | `index.js` (online embed), `commands/moderation/free.js`, `commands/moderation/jail.js`, `commands/utility/say.js` (one line per use) | Moderation and bot-status log channel. |
| `AUDITORY_CHANNEL_ID` | snowflake | `utils/auditHelper.js`, `events/auditored/*.js` (ignores its own channel) | Channel where audit-log embeds are sent. Stored in MongoDB after the first start; changed by `/set_auditory_channel` (effective at once). |
| `REPORT_CHANNEL_ID` | snowflake | `commands/utility/report.js` | Channel where `/report` posts reports (fetched, so it need not be cached). If it is missing or cannot be fetched, `/report` replies with an ephemeral error and sends nothing. Set it in the production `config.json`. |
| `JAIL_ROLE_ID` | snowflake | `commands/moderation/jail.js` | Role given to jailed members. |
| `LOCK_ROLE_ID` | snowflake | `commands/moderation/lock.js`, `commands/moderation/unlock.js` | Optional. Role targeted by `/lock` and `/unlock`. Falls back to `@everyone` (`guild.id`) when unset. *(Future dashboard proposal: move into `guildsettings` so admins can configure it from the dashboard.)* |
| `MOD_ROLES` | snowflake[] | `utils/permissions.js`, moderation commands, `commands/utility/say.js`, `commands/utility/report.js` (roles pinged for each report), `events/buttonInteraction.js`, `events/selectMenuInteraction.js` | Roles that count as staff. |
| `youtubeChannelId` | string | `services/youtubeNotifier.js` | YouTube channel ID to watch for new uploads. |
| `videosChannel` | snowflake | `services/youtubeNotifier.js`, `events/youtubeVideos.js` | Discord channel where new-video announcements are posted. |

Keys that are not in `config.json` but are used by code:

| Key | Where | Notes |
| --- | --- | --- |
| `TICKETS_CATEGORY_ID` | Written by `/set_tickets_config` (`commands/utility/setTicketsConfig.js`), read by `events/selectMenuInteraction.js:68` | Category ID where ticket channels are created. Stored in MongoDB (see below); imported from `config.json` only if the key is there on the first start. While it is unset, ticket channels are created without a category. |
| `logChannelId` | `commands/moderation/ban.js` | Not a real key (the real one is `LOG_CHANNEL_ID`). Reads `undefined`. |

### Settings stored in MongoDB

These keys are editable at runtime and live in the `guildsettings` collection (one document per guild, `guildId` = `GUILD_ID`): `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId` and `MOD_ROLES` (the list is `SETTINGS_KEYS` in `models/guildSettingsSchema.js`).

- **First start:** when the guild has no document, `services/settingsService.js` creates it from the values in `config.json` (one-time import, logged in `settingschanges` with source `import`).
- **After the import MongoDB is the source of truth.** At startup, before login, the bot copies the document onto the cached `config.json` object, so every module reads the MongoDB values through `config.<KEY>`.
- **Fallback rule:** a field with a value is used. A field set to `null` means "cleared": the key is `undefined` on the config object (`[]` for `MOD_ROLES`). Only a field that is **absent** from the document falls back to the value in `config.json`. Editing these keys in `config.json` therefore has no effect once they are imported.
- **Changing them:** `/set_auditory_channel` and `/set_tickets_config` (through `updateConfig()` in `utils/configStore.js`, see [utils.md](./utils.md#configstorejs)) or the web dashboard. Every change is applied at once in the bot (change stream; polling every 30 s without a replica set) and logged in `settingschanges`. While MongoDB is disconnected the commands answer with an error at once.
- **If MongoDB cannot be read at startup**, the `config.json` values stay in use and the settings are loaded (or imported) as soon as the database answers.

See [settings-service.md](./settings-service.md) for the details.

Before the earlier `config.json` fix, `/set_tickets_config` wrote to `'../../config.json'` relative to the working directory, which left a full copy of the config (all IDs) two folders above the repository. Check the host for such a stray file and delete it.

## Running locally

Requirements:

- Node.js. discord.js v14 needs Node.js 18 or newer. `package.json` does not declare an `engines` field.
- A MongoDB deployment. The economy and betting services need **transactions**, so use a replica set. A standalone `mongod` starts, but transactions fail (the bot logs a warning at startup).
- A Discord application with the bot invited to the test server.

Steps:

```bash
npm install
cp .env.example .env   # fill in DISCORD_TOKEN, MONGO_URI and YOUTUBE_API_KEY (see above)
npm start
```

`npm start` runs `node index.js`. Run it from the repository root. Values still starting with `replace_with_` (the `.env.example` placeholders) are treated as missing, and startup fails with a clear error.

MongoDB must be reachable at startup: the bot retries the connection for about 2 minutes and then exits with code 1 without logging in to Discord. On the host, run it under a process manager (pm2, systemd, Docker restart policy). See [architecture.md](./architecture.md#database-connection).

Node.js 22 or 24 is recommended (the versions CI tests). Run `npm run ci` to run the CI checks locally.

Developer Portal settings (Bot tab):

- **Message Content Intent** is required. Without it, prefix commands do not work.
- **Server Members Intent** is required because the client requests `GuildMembers`.

The bot also needs permissions in the guild. The audit-log feature needs **View Audit Log**. Commands need the permissions of the actions they perform (ban, manage roles, manage channels).

## Test bot versus production bot

The repository's `README.md` describes two bots: the production bot (`calzobot`) and the test bot (`calzotest`). The token that lives in this repository belongs to the **test** bot. The production token is added only on the host when the code is deployed.

Rules for local work:

- **Run and test only on the test server** (the one that uses the test bot's token and its `GUILD_ID`/`CLIENT_ID`). Do not run commands against the production community.
- Keep `config.json` IDs for the test server when you test. The `set_*` commands write to MongoDB, not to the file; use a test database, so the test bot never imports into or changes the production `guildsettings`.
- Never put a production token in `.env` on a development machine.

## Troubleshooting

### `querySrv EREFUSED _mongodb._tcp.<cluster>`

**Cause:** a `mongodb+srv://` URI needs an SRV DNS lookup. On some networks the router's IPv6 DNS server refuses SRV queries. Node's resolver tries that server first, so the connection fails even though Windows resolves the same name. The bot logs a hint when it sees `querySrv` in the error.

**Fix 1 (bot only):** add `MONGO_DNS_SERVERS=1.1.1.1,8.8.8.8` to `.env` and restart the bot. See [`MONGO_DNS_SERVERS`](#mongo_dns_servers-optional).

**Fix 2 (operating system):** change the DNS servers of the network adapter to servers that answer SRV queries, or disable IPv6 DNS on that adapter. This fixes the problem for every program on the machine, not only the bot.
