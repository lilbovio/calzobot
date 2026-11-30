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
| `YOUTUBE_API_KEY` | yes (checked at startup) | `events/youtubeVideos.js` (search request, and a runtime check at line 35) | YouTube Data API key used to announce new videos. Startup throws if it is missing. |
| `MONGO_DNS_SERVERS` | no | `index.js` (`applyMongoDnsServers`, runs at startup before the MongoDB connection) | Comma-separated IP addresses used as DNS servers for the MongoDB SRV lookup. Unset by default. See below. |

Check for these names: `grep -rn "process.env" --include=*.js .`. The first three are required. `MONGO_DNS_SERVERS` is optional. Those four are the only ones the code reads.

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

`config.json` is loaded with `require` in many modules. `index.js` takes a snapshot of it at startup and adds `TOKEN` and `MONGO_URI` from the environment. Two commands change configuration at runtime, with different effects: `/set_auditory_channel` writes `config.json` on disk but not the in-memory object, so it takes effect only after a restart; `/set_tickets_config` changes the in-memory object (effective at once) but writes to the wrong file, so it is lost on restart. See the notes below.

| Key | Type | Used in | Meaning |
| --- | --- | --- | --- |
| `PREFIX` | string or string[] | `services/prefixService.js:25`, `commands/utility/botinfo.js` | Default prefix(es) for prefix commands. A guild can override it with `setprefix`. Default fallback is `c!`. |
| `COIN_EMOJI_NAME` | string | `utils/format.js` | Name of the custom coin emoji. Defaults to `coin`. |
| `COIN_EMOJI_ID` | snowflake | `utils/format.js` | ID of the custom coin emoji. If empty, a unicode coin is used. |
| `OWNER_ID` | snowflake | `utils/permissions.js` (`isStaff`), `commands/utility/botinfo.js` | User who always counts as staff. |
| `CLIENT_ID` | snowflake | `index.js` (REST route), `utils/auditHelper.js` | Application (bot) ID. Used to register slash commands and to ignore the bot's own audit entries. |
| `GUILD_ID` | snowflake | `index.js` (`ready` handler) | The guild where slash commands are registered. Registration replaces all guild commands. |
| `LOG_CHANNEL_ID` | snowflake | `index.js` (online embed), `commands/moderation/free.js`, `commands/moderation/jail.js`, `commands/utility/say.js` (one line per use) | Moderation and bot-status log channel. |
| `AUDITORY_CHANNEL_ID` | snowflake | `utils/auditHelper.js`, `events/auditored/*.js` (ignores its own channel) | Channel where audit-log embeds are sent. Also written at runtime by `setAuditoryChannel`. |
| `REPORT_CHANNEL_ID` | snowflake | `commands/utility/report.js` | Channel where `/report` posts reports (fetched, so it need not be cached). If it is missing or cannot be fetched, `/report` replies with an ephemeral error and sends nothing. Set it in the production `config.json`. |
| `JAIL_ROLE_ID` | snowflake | `commands/moderation/jail.js` | Role given to jailed members. |
| `MOD_ROLES` | snowflake[] | `utils/permissions.js`, moderation commands, `commands/utility/say.js`, `commands/utility/report.js` (roles pinged for each report), `events/buttonInteraction.js`, `events/selectMenuInteraction.js` | Roles that count as staff. |
| `youtubeChannelId` | string | `events/youtubeVideos.js:13` | YouTube channel ID to watch for new uploads. |
| `videosChannel` | snowflake | `events/youtubeVideos.js:29` | Discord channel where new-video announcements are posted. |

Keys that are not in `config.json` but are used by code:

| Key | Where | Notes |
| --- | --- | --- |
| `TICKETS_CATEGORY_ID` | Written by `commands/utility/setTicketsConfig.js:32`, read by `events/selectMenuInteraction.js:34` | Set at runtime on the cached config object. Its save step writes to a path relative to the working directory (see below), so the value never reaches the project `config.json` and is lost on restart. Until the command is run again, ticket channels are created without a category. |
| `logChannelId` | `commands/moderation/ban.js` | Not a real key (the real one is `LOG_CHANNEL_ID`). Reads `undefined`. |

Runtime writes: `setAuditoryChannel` rewrites the project `config.json` (path built from `__dirname`); the bot process needs write access to it. `setTicketsConfig` writes to `'../../config.json'` relative to the **working directory**. Started with `node index.js` from the repository root, that is a `config.json` two folders above the repository, not the project file; the write normally succeeds there and silently leaves a full copy of the config (all IDs) outside the repo. Check for and delete such a stray file after using the command.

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
- Keep `config.json` IDs for the test server when you test. `setAuditoryChannel` writes to the project file, so check `git diff` before you commit. (`setTicketsConfig` writes outside the repo; see above.)
- Never put a production token in `.env` on a development machine.

## Troubleshooting

### `querySrv EREFUSED _mongodb._tcp.<cluster>`

**Cause:** a `mongodb+srv://` URI needs an SRV DNS lookup. On some networks the router's IPv6 DNS server refuses SRV queries. Node's resolver tries that server first, so the connection fails even though Windows resolves the same name. The bot logs a hint when it sees `querySrv` in the error.

**Fix 1 (bot only):** add `MONGO_DNS_SERVERS=1.1.1.1,8.8.8.8` to `.env` and restart the bot. See [`MONGO_DNS_SERVERS`](#mongo_dns_servers-optional).

**Fix 2 (operating system):** change the DNS servers of the network adapter to servers that answer SRV queries, or disable IPv6 DNS on that adapter. This fixes the problem for every program on the machine, not only the bot.
