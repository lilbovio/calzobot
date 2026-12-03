# Calzbot documentation

Calzbot is a private Discord bot (discord.js v14 + MongoDB/mongoose) for a 10k+ member community. It provides moderation, a virtual-coin economy with staff-run betting markets, tickets, welcome messages, AFK status, audit logging and YouTube upload notifications.

> **Testing rule:** the token in this repository belongs to the **test bot (calzotest)**. Always test on the test server. The production token is only held by the owner.

## Start here

| Doc | What it covers |
|---|---|
| [architecture.md](architecture.md) | Folder layout, startup sequence, how commands and events are loaded, interaction routing, database connection, how to add a command or event |
| [configuration.md](configuration.md) | `.env` variables, every `config.json` key and where it is used, running the bot locally |
| [settings-service.md](settings-service.md) | Editable settings in MongoDB (`services/settingsService.js`): keys, fallback rule, live reload, activity log, bot heartbeat |
| [dashboard.md](dashboard.md) | The web dashboard (`dashboard/`): pages and roles, architecture, local development, Discord setup, deployment, security, troubleshooting |
| [error-reporting.md](error-reporting.md) | Error DMs to the owner from the bot and the dashboard: what is reported, grouping and hourly cap, secret scrubbing, `/bugreport` |
| [utils.md](utils.md) | Shared helpers: `format`, `permissions`, `auditHelper`, `interactionCompat` (slash ↔ prefix adapter) |
| [known-issues.md](known-issues.md) | Prioritized list of bugs, security holes and missing features found during the documentation pass |

## Features

| Doc | What it covers |
|---|---|
| [moderation.md](moderation.md) | `ban`, `kick`, `jail`, `free`, `seejail`, `jailhistory`, `warn`, `seewarns`, `removewarn`, `lock`, `unlock`, `setprefix`; jail, warn and per-guild prefix systems |
| [economy.md](economy.md) | `balance`, `work`, `steal`, `transfer`; wallets, ledger, cooldowns, tunable constants |
| [betting.md](betting.md) | `/bet` prediction markets: lifecycle, pari-mutuel payout math, refunds, differences from `PLAN.md` |
| [utility-commands.md](utility-commands.md) | `afk`, `ping`, `help`, `botinfo`, `report`, `bugreport`, `say`, `setwelcome`, `set_tickets_config`, `set_auditory_channel`; AFK, welcome and ticket systems |
| [events.md](events.md) | Every event listener: interaction routing, prefix command parsing, welcome, tickets (buttons/select menus), YouTube notifier, error logging |
| [audit-logs.md](audit-logs.md) | What is audited (channels, messages), where logs go, how the executor is found, what is *not* audited |

## Overview in one minute

- **Entry point:** `index.js` validates env vars, loads `commands/<category>/*.js` into `client.commands`, attaches every file in `events/` and `events/auditored/` through `handlers/eventHandler.js`, connects MongoDB and logs in. On ready it registers the slash commands for `GUILD_ID`.
- **Two ways to run a command:** slash commands go through `events/interactionCreate.js`; text commands (default prefix `c!`, overridable per guild) go through `events/messageCreate.js`. `utils/interactionCompat.js` lets the same command file serve both.
- **Data:** MongoDB collections for wallets, ledger, bet markets and wagers, jails, warns, prefixes, AFK, welcome config, the last announced YouTube video, and stored messages (used by the audit log). Static IDs live in `config.json`; the editable channel/role settings live in MongoDB (`guildsettings`, imported from `config.json` on the first start, see [settings-service.md](settings-service.md)); secrets (`DISCORD_TOKEN`, `MONGO_URI`, `YOUTUBE_API_KEY`) live in `.env`.
- **Economy:** every balance change is an atomic MongoDB transaction with a ledger row, so MongoDB must run as a replica set.
- **In-code docs:** every `.js` file has a `/** @file */` header and JSDoc on its functions; mongoose models document their fields in the header.

## Contributing: CI and changelog

- Run `npm run ci` before pushing. It runs the same checks as GitHub Actions (`.github/workflows/ci.yml`): syntax check, forbidden-files check (secrets, archives) and a smoke test that loads every command and event without connecting to Discord or MongoDB.
- Every pull request must add an entry under **[Unreleased]** in [`CHANGELOG.md`](../CHANGELOG.md), or CI fails. Use the `skip-changelog` label only for changes with no effect on the bot or the team.

## Related files in the repo root

- [`CHANGELOG.md`](../CHANGELOG.md): history of every change.
- [`PLAN.md`](../PLAN.md): the original design of the economy and betting system.
- [`README.md`](../README.md): team notes from the owner.
