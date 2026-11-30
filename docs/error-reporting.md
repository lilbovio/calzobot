# Error reporting

The bot and the web dashboard send the owner (`OWNER_ID`) a Discord DM for every error they log. Members can also report bugs by hand with [`/bugreport`](utility-commands.md#bugreport).

There are two reporters with the same rules, one per process:

| Process | File | Installed by | Sends with |
|---|---|---|---|
| Bot | `services/errorReporter.js` | `index.js`, right after the client is created (`install(client)`) | the discord.js client (`users.fetch(OWNER_ID).send()`) |
| Dashboard | `dashboard/server/errorReporter.js` | `start()` in `dashboard/server/index.js` | the bot token over REST (`dashboard/server/discord.js`), inside the dashboard's 20 requests/s budget |

`scripts/start-all.js` runs both as separate processes and installs no reporter, so the dashboard's `[dashboard]` lines that the launcher prints are never reported twice. Tests and `createApp()` never install a reporter.

## What is reported

Bot:

- every `console.error` call (the original output is printed first, unchanged);
- unhandled promise rejections. The bot keeps running, as before;
- uncaught exceptions. The report gets up to 3 seconds, then the process exits with code 1 (Node's default), so the launcher or process manager restarts it;
- discord.js client `error` and `shardError` events;
- a failed slash command (`events/interactionCreate.js`), with the command, user, server and channel.

Dashboard:

- every server error logged by `logServerError()` (5xx answers), with the request ID, method, route path (no query string), status and the signed-in user ID. Cookies, headers, query strings and bodies are never included;
- every other `console.error`, unhandled rejection and uncaught exception (same exit rule as the bot).

Each DM is a red embed ("🚨 Error en el bot" / "🚨 Error en el panel web") with the type, message, context, process info (uptime, memory, Node version, platform, git commit or package version) and the full detail. A detail longer than about 1,000 characters is attached as a `.txt` file.

## Grouping and limits

- **Repeats.** Errors with the same fingerprint (kind, first message line and first stack frame, with numbers replaced) are sent once per 60 minutes. The next DM after that says "Se repitió N veces".
- **Hourly cap.** At most 10 DMs per rolling hour per process. Further errors are counted, and one summary DM ("Se omitieron N errores…") is sent by a timer as soon as a slot is free, or before the next report.
- **DMs closed.** When Discord answers 50007 (the owner does not accept DMs from the bot) or 10013 (unknown user), sending stops for one hour; after a 429 it stops for one minute. Errors in that time go into the summary. Only one line is printed to the console per failed attempt.
- **Startup.** Bot errors raised before the client is ready wait in a queue (20 items, extra ones are counted and dropped) and are sent on `ClientReady`. If the bot exits before it is ready (invalid token, MongoDB unreachable), queued reports are lost; the console still has them.
- **No loops.** A `console.error` made while a DM is being sent is only printed, and the reporters' own failures go to the original `console.error`. The fingerprint maps hold at most 500 entries.

## Secret scrubbing

Every text that leaves the process (embed fields, titles and the attachment) is scrubbed first. `/bugreport` uses the same function on the member's text. The rules (`SCRUB_RULES` in both files, kept in sync) replace with `[REDACTADO]`:

- every environment value (and, in the bot, every `config.json` value) whose key contains `TOKEN`, `SECRET`, `PASSWORD`, `KEY` or `URI` and is at least 8 characters long, also in its URL-encoded form;
- the host names of `MONGO_URI`, whole `mongodb://` / `mongodb+srv://` URIs (also URL-encoded) and MongoDB Atlas host names (`*.mongodb.net`), which the driver prints in connection errors;
- `user:password@` in any URL;
- `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie` and `X-Api-Key` values, in header, JSON, `util.inspect` and header-array form (axios and undici errors), plus any `Bot`, `Bearer` or `Basic` credential;
- Discord bot tokens in the old and the new (longer) format;
- secret query parameters (`key`, `token`, `access_token`, `code`, `client_secret`, …) and secret-looking keys in objects and `KEY=value` lines (`token: '…'`, `"password":"…"`).

User tags, server names, channel names and Discord API paths are kept.

## Configuration

- `OWNER_ID` (bot `config.json`; the dashboard gets it from its environment or from the launcher) receives the DMs. Without it nothing is sent and one console line explains why.
- The owner must allow DMs from the bot.
- `BUG_REPORT_CHANNEL_ID` in `config.json` is the channel for `/bugreport` (see [configuration.md](configuration.md)).

## Tests

`npm test` in `dashboard/` runs `test/errorReporter.test.mjs`: grouping, cap and summary timer, the 50007 pause, scrubbing and the absence of recursion, with an injected sender and clock (no Discord request).
