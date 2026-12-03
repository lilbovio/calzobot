# Calzobot

Private Discord bot for the Calzobot community (10k+ members). Built with **discord.js v14** and **MongoDB** (mongoose).

If you're reading this, you've been added to the Calzobot dev team. Welcome! For any question, message the owner on Discord: **kayoshiii_** ❤

## ⚠️ Read this first: test bot vs production bot

There are two bots:

| Bot | Used for | Who has the token |
|---|---|---|
| **calzotest** | Development and testing, on the test server | The team (ask the owner for the test `.env`) |
| **calzobot** | The real community | **Only the owner**, who swaps it in on the host when deploying |

- **Always run and test on the test server**, never against the real community.
- Never put the production token on your machine, and never commit `.env` or `tokens.txt`. CI blocks commits that contain secrets or archives.

## Features

- **Moderation:** ban, kick, jail/free with role restore, warns, lock/unlock channels, per-server prefix.
- **Economy:** virtual coins with `/balance`, `/work`, `/steal`, `/transfer`, backed by a transaction ledger.
- **Betting:** staff-run prediction markets with pari-mutuel payouts (`/bet`).
- **Tickets:** select-menu panel to open tickets, with claim and close buttons.
- **Audit logs:** channel and message create/edit/delete posted to an audit channel.
- **Utility:** AFK status, welcome messages, `/report`, `/say`, `/help`, `/botinfo`, `/ping`.
- **YouTube:** announces new uploads from the community's channel.

Commands work both as slash commands and with the text prefix (default `c!`).

## Dashboard

A web dashboard for staff lives in [`dashboard/`](dashboard/). It is a separate app (Express API and a Vite + React frontend) with its own `package.json` and deployment, at `https://calzobot-dashboard.apps.bot-hosting.cloud`. Admins can change the bot settings (channels, moderator roles, prefix, welcome message, YouTube) and moderators can read jails, temporary bans, warnings and the settings activity log. Sign-in is with Discord. The dashboard shares MongoDB with the bot and depends on the bot's settings-in-MongoDB change being deployed. Setup, deployment and troubleshooting: [`docs/dashboard.md`](docs/dashboard.md).

## Getting started

### Requirements

- **Node.js 22 or 24** (the versions CI tests).
- **MongoDB as a replica set.** The economy and betting system uses transactions, which don't work on a standalone `mongod`. MongoDB Atlas (free tier) works out of the box.
- Access to the **test bot** and the **test server**. Ask the owner.

### Setup

```bash
git clone https://github.com/lilbovio/calzobot.git
cd calzobot
npm install
cp .env.example .env      # then fill in the values
npm start
```

`.env` needs three values (see [`.env.example`](.env.example)):

| Variable | What it is |
|---|---|
| `DISCORD_TOKEN` | The **test** bot's token |
| `MONGO_URI` | MongoDB connection string. Use the database `/calzbot_test`; `/calzbot` is production (see [`docs/configuration.md`](docs/configuration.md#test-and-production-databases)) |
| `YOUTUBE_API_KEY` | YouTube Data API key for upload announcements |
| `MONGO_DNS_SERVERS` | *Optional.* DNS servers for the `mongodb+srv://` lookup, for networks where the router's DNS refuses SRV queries. See [`docs/configuration.md`](docs/configuration.md). |

Server IDs (guild, channels, roles, mod roles) live in [`config.json`](config.json). Make sure they point at the **test server** while you develop. Every key is explained in [`docs/configuration.md`](docs/configuration.md).

In the Discord Developer Portal, the bot needs the **Message Content** and **Server Members** privileged intents turned on.

## Project structure

```
index.js          Entry point: loads commands and events, connects MongoDB, logs in
commands/         Commands by category: economy/, moderation/, utility/
events/           Discord event listeners (interactions, prefix commands, tickets, welcome, YouTube)
events/auditored/ Audit-log listeners (channels and messages)
handlers/         Event loader
services/         Business logic with in-memory caches (economy, betting, prefix, AFK)
models/           Mongoose schemas
utils/            Shared helpers (permissions, formatting, slash ↔ prefix adapter, audit lookup)
scripts/ci/       CI checks
dashboard/        Web dashboard: Express API (server/) and Vite + React frontend (web/), separate app
docs/             Project documentation
```

Every `.js` file starts with a `/** @file */` comment explaining what it does, and every function has JSDoc.

## Documentation

Start at **[`docs/README.md`](docs/README.md)**, which indexes everything:

- [Web dashboard](docs/dashboard.md): the staff dashboard in `dashboard/`, its roles, local development and deployment.
- [Architecture](docs/architecture.md): how the bot starts and how commands and events are wired, plus how to add a new command or event.
- [Configuration](docs/configuration.md), [Utils](docs/utils.md)
- Features: [Moderation](docs/moderation.md), [Economy](docs/economy.md), [Betting](docs/betting.md), [Utility commands](docs/utility-commands.md), [Events](docs/events.md), [Audit logs](docs/audit-logs.md)
- **[Known issues](docs/known-issues.md)**: bugs and missing features, ranked by severity. A good place to find something to work on.
- [`PLAN.md`](PLAN.md): original design of the economy and betting system.

## How we work

Using an AI coding agent? Its rules are in [`AGENTS.md`](AGENTS.md) (Claude Code loads them through `CLAUDE.md`). They apply to human developers too.

1. **Branch off `master`.** Don't push to `master` directly.
2. **Make your change** and test it on the test server.
3. **Add an entry to [`CHANGELOG.md`](CHANGELOG.md)** under `[Unreleased]`, saying what changed in one line for the team.
4. **Run `npm run ci`** before pushing.
5. **Open a pull request.** CI must pass before merging.

### CI

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push and pull request:

| Check | What it does |
|---|---|
| Syntax | Every `.js` file must parse |
| Forbidden files | Fails if `.env`, `tokens.txt`, archives or keys are committed |
| Smoke test | Loads every command and event and validates the slash command definitions, without connecting to Discord or MongoDB |
| CHANGELOG | On PRs, fails if `CHANGELOG.md` wasn't updated (`skip-changelog` label to bypass for trivial changes) |
| Dependency audit | Reports vulnerable packages (doesn't block yet) |
| Dashboard | Type check, build, security tests and a blocking audit (high and critical) for `dashboard/`, on Node 22 and 24 |

### npm scripts

| Script | What it does |
|---|---|
| `npm start` | Runs the bot |
| `npm run ci` | Runs all local CI checks |
| `npm run check:syntax` | Syntax check only |
| `npm run check:files` | Forbidden-files check only |
| `npm run test:smoke` | Smoke test only |

### Conventions

- Comments use `/** */` (JSDoc) and `/* */`. Document new files and functions the same way.
- Commit messages follow `type: description` (`feat`, `fix`, `docs`, `chore`).
- The bot's user-facing text is in Spanish.

## Deployment

Only the owner deploys to the host, using the production token. Merging to `master` does not deploy automatically.
