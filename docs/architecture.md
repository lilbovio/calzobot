# Architecture

calzbot is a Discord bot built with **discord.js v14**, **mongoose 8** (MongoDB) and Node.js. It is a private bot for a large community server. It has three kinds of features:

- **Commands**: slash commands (`/name`) and prefix commands (`c!name`, prefix configurable per guild). Both run the same command module.
- **Events**: discord.js listeners (message create, interaction create, member join, audit-log events, `ready`).
- **Services and models**: economy (wallets, ledger, bets), moderation (warns, jail), AFK status, per-guild prefix and welcome settings. Data lives in MongoDB.

See [configuration.md](./configuration.md) for environment variables and `config.json`, and [utils.md](./utils.md) for the helper modules.

## Folder structure

```
index.js                 Entry point: env check, command loading, DB connection, login
config.json              Non-secret settings (IDs, prefix, mod roles)
.env                     Secrets (DISCORD_TOKEN, MONGO_URI, YOUTUBE_API_KEY). Not committed.
commands/
  economy/               balance, bet, steal, transfer, work
  moderation/            ban, free, jail, jailhistory, kick, lock, removewarn, seejail, seewarns, setprefix, unlock, warn
  utility/               afk, botinfo, help, ping, report, say, setAuditoryChannel, setTicketsConfig, setwelcome
events/                  Top-level listeners (loaded automatically)
  auditored/             Audit-log listeners (loaded automatically)
handlers/eventHandler.js Loads every module in events/ and events/auditored/
services/                Business logic and in-memory caches (prefix, AFK, economy, bets), moderation scheduler, settings (settingsService)
models/                  Mongoose schemas
utils/                   Shared helpers (formatting, permissions, audit log, prefix-command adapter)
assets/                  Images (coin.png, coin.jpg)
docs/                    This documentation
```

## Startup flow

```mermaid
flowchart TD
    A["node index.js"] --> B["dotenv loads .env"]
    B --> C{"DISCORD_TOKEN, MONGO_URI,<br/>YOUTUBE_API_KEY set?"}
    C -- no --> X["throw Error: missing env vars"]
    C -- yes --> D["Create discord.js Client (intents)"]
    D --> E["Scan commands/&lt;folder&gt;/*.js<br/>build client.commands and REST payload"]
    E --> F["loadEvents(client)<br/>(handlers/eventHandler.js)"]
    F --> G["connectMongo()"]
    G --> H["connectMongoWithRetry(MONGO_URI)<br/>5 attempts, waits 5/10/20/40 s"]
    H -- all attempts failed --> Y["throw → exit(1)<br/>no Discord login"]
    H --> I["hello: check replica set / mongos"]
    I --> J["prefixService.load()<br/>afkService.load()"]
    J --> S["settingsService.load(GUILD_ID)<br/>(import from config.json on first start)<br/>settingsService.watch(GUILD_ID)"]
    S --> K["client.login(DISCORD_TOKEN)"]
    K --> L(["ready event"])
    L --> M["Post 'online' embed to LOG_CHANNEL_ID<br/>set presence"]
    L --> N["REST PUT guild commands<br/>(GUILD_ID)"]
    L --> O["youtubeVideos.js: poll new uploads<br/>(every 5 minutes)"]
    L --> P["moderationScheduler.js: release jails,<br/>lift temp bans (every 60 s)"]
    L --> Q["settingsHeartbeat.js: BotStatus<br/>heartbeat (every 30 s)"]
```

What happens, step by step:

1. `index.js` loads `.env` with dotenv and throws if a required variable is missing or still starts with `replace_with_`.
2. It creates the discord.js `Client` with the intents `Guilds`, `GuildMembers`, `GuildMessages` and `MessageContent`, and the partials `Message` and `Channel`.
3. It loads commands (see below) and stores them in `client.commands`.
4. It calls `loadEvents(client)`, which attaches every event listener. This happens before login, so no early event is missed.
5. `connectMongo()` connects to MongoDB (with retries, see [Database connection](#database-connection)), checks for transaction support, starts `backfillMessageCreatedAt()` in the background (gives old stored messages a `createdAt` so the 14-day TTL removes them; see [audit-logs.md](./audit-logs.md)), loads the prefix and AFK caches, loads the editable settings from MongoDB with `settingsService.load(GUILD_ID)` (importing them from `config.json` on the first start) and starts their live reload with `settingsService.watch(GUILD_ID)`, and then calls `client.login()`. The settings are applied to the cached `config.json` object before login, so every `ready` handler (online embed, YouTube notifier, moderation scheduler) and every command already sees the MongoDB values; a failed settings load is logged and the `config.json` values stay in use until the database answers. See [settings-service.md](./settings-service.md). If MongoDB is still unreachable after all retries, `connectMongo()` rejects before `client.login()`, so the bot never comes online without a database. That rejection, like a failed `client.login()` (for example an invalid token), the `.catch` at the end of `index.js` logs it and exits with code 1, so a process manager can restart the bot.
   Right after the client is created, `index.js` installs the error reporter (`services/errorReporter.js`, see [error-reporting.md](error-reporting.md)). It wraps `console.error` and registers `process.on('unhandledRejection')`: a rejected promise that nobody awaited or caught (a failed DM, a deleted channel) is printed with the `[unhandledRejection]` prefix and sent to the owner by DM instead of stopping the process. Its `uncaughtException` handler reports the error and exits with code 1, as Node would.
6. When the gateway is ready, `client.once('ready')` in `index.js` posts a status embed to `LOG_CHANNEL_ID`, sets the presence, and registers the slash commands in the guild `GUILD_ID`. Other `ready` listeners (for example `events/youtubeVideos.js`) also run, and `events/moderationScheduler.js` (on `clientReady`) starts `services/moderationScheduler.js`, which releases expired jails and lifts expired temporary bans once a minute (see [moderation.md](./moderation.md)), and `events/settingsHeartbeat.js` (on `clientReady`) starts the `BotStatus` heartbeat for the web dashboard. `'ready'` is the deprecated name of `clientReady` in discord.js 14.27: it still fires (with a one-time `DeprecationWarning`) but will not in v15. The client enables `Partials.Message` and `Partials.Channel`, so message delete and edit events also fire for uncached messages (the audit listeners fill them from the stored copy; see [audit-logs.md](./audit-logs.md)). The `DirectMessages` intent is not requested, so DMs are still not received.

Run the bot with `npm start` (which runs `node index.js`) from the repository root. `npm run ci` runs the syntax, forbidden-file and smoke checks.

## Command loading and registration

`index.js` walks `commands/`. Each direct subfolder is scanned for `.js` files (top-level files are ignored). Each file is `require`d. A file that throws is logged and skipped. A command module can use any of these shapes:

| Shape | What index.js does |
| --- | --- |
| `module.exports = { data, execute, executeMessage?, aliases? }` (preferred) | Used as is. Missing `data` gets a placeholder builder. |
| `module.exports = { data, execute }` only | `executeMessage` is built by `createMessageHandler()` in `utils/interactionCompat.js`, so the command also works from a prefix message. |
| `module.exports = { data, executeMessage }` only | An `execute` wrapper is generated, so the command also works as a slash command (with a fake message object). |
| `module.exports = function (message, args, client)` (legacy) | Wrapped into `{ data, execute, executeMessage }`. |

The command is stored in `client.commands` under `data.name`. For slash registration, `data.toJSON()` is pushed to an array. On `ready`, that array is sent with `rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), ...)`. **This replaces every command in the guild**, so a command removed from the code disappears on the next start. Global commands are not touched.

`ping.js` is a typical module: it has `data`, `execute` (slash), `executeMessage` (prefix) and `aliases: ['p']`.

## Interaction routing

| Entry point | Listener | Routing |
| --- | --- | --- |
| Slash command (`/name`) | `events/interactionCreate.js` (`'interactionCreate'`) | Handles autocomplete (`command.autocomplete`) and chat-input commands. It calls `client.commands.get(name).execute(interaction, client)` and logs the response time. On error it replies or follows up with a generic error. |
| Button | `events/buttonInteraction.js` (`InteractionCreate`) | Checks `isButton()`. Ticket buttons use custom IDs of the form `ticket_<action>` (`close`, `closeConfirm`, `closeCancel`, `claim`). Other buttons are ignored. |
| String select menu | `events/selectMenuInteraction.js` (`InteractionCreate`) | Checks `isStringSelectMenu()` and handles it. It creates ticket channels. |
| Prefix message (`c!name args`) | `events/messageCreate.js` (`MessageCreate`) | Ignores bots and empty messages. Runs the AFK check. Finds the prefix for the guild (`prefixService.getPrefixes`). Looks up the command by name or alias and calls `executeMessage(message, args, client)`. |
| Audit-log events (channel create/update/delete, message delete/update/bulk delete) | `events/auditored/*.js` | Call `findExecutor()` and `sendAudit()` from `utils/auditHelper.js`. |

Two notes:

- `events/auditored/messageCreate.js` is a second `MessageCreate` listener. It is separate from `events/messageCreate.js`.
- Prefix commands work only if the bot receives message content. The `MessageContent` intent is privileged and must be enabled in the Developer Portal.

## Event loading

`handlers/eventHandler.js` exports `(client) => void`. It reads `.js` files from `events/` and `events/auditored/` (the second folder is optional). Each file must export `{ name, execute, once? }`. Files that fail to load or have the wrong shape are logged and skipped. A valid module is attached with `client.on(name, ...)` (or `client.once` when `once: true`). The listener calls `execute(...eventArgs, client)`, so the client is always the last argument.

Event files are not recursive: only those two folders are scanned.

## Database connection

- `index.js` calls `connectMongoWithRetry(config.MONGO_URI)`, which runs `mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })` up to 5 times, waiting 5, 10, 20 and 40 s between attempts. Each failure is logged; the `querySrv` hint (see [configuration.md](./configuration.md#querysrv-erefused-_mongodb_tcpcluster)) is logged at most once. Worst case about 2 minutes (5 × 10 s timeouts + 75 s of waits).
- If every attempt fails, the last error is thrown and the `.catch` at the end of `index.js` exits with code 1. **The host must run the bot under a process manager** (pm2, systemd `Restart=always`, Docker `restart: unless-stopped`), or it stays down until someone starts it.
- Only the first connection is retried by this code. After that, mongoose reconnects by itself. `index.js` registers `disconnected` and `reconnected` listeners once, after the first connect, so outages show up in the log (`MongoDB desconectado` / `MongoDB reconectado`). While disconnected, model calls buffer and then time out, and the moderation scheduler skips its ticks (see [moderation.md](./moderation.md) section 4.3).
- After connecting it runs the `hello` command (in its own try/catch: a failure is only logged, because the connection is already up). If the deployment is a replica set or a mongos router, it logs that transactions are supported. If it is a standalone server, it logs a warning. The economy and betting services use transactions, so they fail on a standalone server.
- Prefixes and AFK state are loaded into in-memory caches (`services/prefixService.js`, `services/afkService.js`) at startup. Writes go to MongoDB and update the cache.
- Schemas are in `models/`. The main ones are `walletSchema`, `economyLedgerSchema`, `betMarketSchema`, `wagerSchema`, `warnSchema`, `jailSchema`, `tempBanSchema`, `afkSchema`, `prefixSchema`, `welcomeSchema`, `messageSchema` and `youtubeStateSchema`.

## Adding a new command

1. Create `commands/<folder>/<name>.js` (pick an existing folder, or create a new one).
2. Export the object form:

```js
const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('example')
        .setDescription('Short description'),
    async execute(interaction, client) {
        await interaction.reply({ content: 'Hello', ephemeral: true });
    },
    // Optional: a custom prefix version. Without it, execute() is reused
    // through utils/interactionCompat.js and the options are parsed from "key:value" text.
    // async executeMessage(message, args, client) { ... },
    // aliases: ['ex']
};
```

3. Restart the bot. The slash command is registered on `ready` for the guild in `GUILD_ID`. Use a test server for this (see [configuration.md](./configuration.md)).

For prefix-only usage, the options defined in `data` are parsed from the message as `name:value` pairs, or positionally (an unnamed token fills the first option not yet set). Quotes are optional, and the last free-text string option absorbs the remaining words. Default member permissions (`setDefaultMemberPermissions`) are **not** applied in prefix mode, so do any permission check inside `execute`.

## Adding a new event

1. Create `events/<name>.js` (or `events/auditored/<name>.js` for audit-log events).
2. Export the shape the loader expects:

```js
const { Events } = require('discord.js');

module.exports = {
    name: Events.GuildMemberRemove,   // any discord.js event name
    once: false,                      // true = client.once
    async execute(member, client) {   // client is always the last argument
        // ...
    }
};
```

The file is picked up automatically at startup. Do not register it in `index.js`.

## Permission model

Three layers apply to every command:

- **Slash commands:** Discord hides and rejects a command using its default member permissions (`setDefaultMemberPermissions`).
- **Prefix commands:** `utils/interactionCompat.js` applies the same default member permissions check (`hasDefaultMemberPermissions` in `utils/permissions.js`) before `execute()` runs. Commands that define `executeMessage()` bypass this layer.
- **In code:** every privileged command also checks in `execute()`: `isStaff()` for moderation and staff commands, `canManageGuild()` for server configuration (`/set_auditory_channel`, `/set_tickets_config`, `/setwelcome`), and Discord permissions (`permissions.has`) for `/ban` and `/kick`.

Server admins can change default permissions in the Discord integration settings, so the checks in code are the real guard.

## Known issues

These were noticed while documenting. They are not fixed here. The full, prioritized list is in [known-issues.md](./known-issues.md).

- `commands/moderation/ban.js` reads `config.logChannelId`, which is not a key in `config.json`. The log message never reaches the log channel.
- `commands/utility/setTicketsConfig.js` writes `'../../config.json'`, which is relative to the working directory, not to the file. Run from the repository root, it writes a `config.json` two folders above the repository (and usually succeeds there).
- `events/errorCreate.js` has a hardcoded channel ID instead of a config key.
- `utils/auditHelper.js` caches audit-log pages per guild without the action type, so a lookup can reuse entries fetched for another action type within 1.2 s.
- `utils/interactionCompat.js` drops `ephemeral`, so ephemeral replies from prefix commands are public.
- ~~If MongoDB is unreachable, `index.js` continues and logs in anyway.~~ Fixed in `fix/jail-evasion-hierarchy-db`: it retries and then exits (H12).
