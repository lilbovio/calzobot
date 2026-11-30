# AGENTS.md

Rules for AI coding agents (Claude Code, Codex, Copilot, Cursor and similar) working in this repository. Human developers: read [`README.md`](README.md) first; these rules apply to you too.

Calzobot is a private Discord bot for a community of 10k+ members. Mistakes reach real people. When a rule here conflicts with a habit, the rule wins. When you are unsure, stop and ask the owner instead of guessing.

## 1. Never do these

- **Never print, log, paste or commit secrets.** `.env`, `dashboard/.env`, `tokens.txt` and any token, client secret, session secret or `MONGO_URI`. Do not open `.env` files to "check a value"; if you must verify one, compare it in code and print only `true`/`false`.
- **Never commit `config.json` changes you did not make on purpose.** Developers keep local test-server IDs in it. Stage files by name, or use `git add -A -- . ':!config.json'`, and read `git diff --cached` before committing.
- **Never put real Discord IDs, tokens or connection strings in docs, tests, commit messages or PR text.** Use placeholders such as `<GUILD_ID>`. Fake tokens in tests must be assembled at runtime (`['part1', 'part2', 'part3'].join('.')`); GitHub push protection rejects token-shaped literals.
- **Never run the bot with the production token** on a development machine, and never start a second process with a token that is already running somewhere: both processes answer every command.
- **Never kill processes you did not start** (no `taskkill /IM node.exe`, no `killall node`). Stop only the PID you launched.
- **Never push to `master`, force-push shared branches, or merge a PR without the owner's explicit approval** for that PR.
- **Never change the hosting panel** (bot-hosting.net: start command, environment variables, domains, resources, files) without the owner's explicit approval for that change.
- **Never invent behaviour.** Do not describe an API, option, file, collection or config key you have not seen in this repository or in the official docs. Read the code before you claim what it does, and say "not verified" when you could not check something.

## 2. Test bot vs production bot

| | Test | Production |
| --- | --- | --- |
| Bot | calzotest | CalzoBot |
| Server | the test server | the community server |
| Where it runs | your machine | bot-hosting.net (one deployment runs the bot and the dashboard) |
| Token | in your local `.env` | only on the host |

- Develop and test only against the test bot and the test server.
- **Known hazard:** the test and production bots currently share one MongoDB database (see the GitHub issues). Point your local `MONGO_URI` at a separate database (for example `/calzbot_test`) before testing anything that writes data.

## 3. Workflow for every change

1. Branch off an up-to-date `master` (`fix/...`, `feat/...`, `docs/...`, `chore/...`).
2. Make the change. Keep it focused on one issue or feature.
3. Add a line to [`CHANGELOG.md`](CHANGELOG.md) under `[Unreleased]` (Added / Changed / Fixed / Removed / Security, and Deploy notes when the host needs a manual step). CI fails a PR without it; the `skip-changelog` label is only for trivial changes.
4. Update the docs in [`docs/`](docs/README.md) that describe what you changed, and the entry in [`docs/known-issues.md`](docs/known-issues.md) if you fixed or found an issue (status line `**Status: fixed in <branch>**`).
5. Run the checks locally:
   - `npm run ci` at the root (syntax, forbidden files, smoke test that loads every command and event without connecting to anything);
   - in `dashboard/` when you touched it: `npx tsc -p web --noEmit`, `npm run build`, `npm test`.
6. Open a PR to `master` with a summary, the reason, and a short test checklist for the test server. Merge only after CI passes **and** the owner approves.

CI (`.github/workflows/ci.yml`) runs automatically only for pushes to `master` and PRs **into `master`**. For a PR stacked on another branch, run `gh workflow run ci.yml --ref <branch>`. Before merging the parent of a stacked PR, retarget the child to `master` (`gh pr edit <n> --base master`); deleting the parent branch closes the child PR.

## 4. Code conventions

- **Comments:** `/** */` (JSDoc) and `/* */` only, never `//`. New files start with a `/** @file ... */` header; every function has JSDoc.
- **Language:** everything users see in Discord or in the dashboard is Spanish. Code, comments, docs and commit messages are English.
- **Line endings:** existing files use CRLF. Edit with an editor or a tool that keeps them. Do not use `sed -i` on Windows (Git Bash converts files to LF and the whole file shows as changed).
- **Commits:** `type: description` (`feat`, `fix`, `docs`, `chore`).
- **Mentions:** every message that contains user-supplied text sets `allowedMentions` (normally `{ parse: [] }`).
- **Discord calls:** await or `.catch()` every Discord API call; an unhandled failure is reported to the owner by DM.

## 5. How the bot is wired (verify in code before relying on details)

- `index.js` loads commands from `commands/<category>/*.js` (each exports `data` built with `SlashCommandBuilder` and `execute`), loads events through `handlers/eventHandler.js` (each module exports `{ name, execute, once? }`), connects MongoDB with retries, applies settings, then logs in and registers slash commands in `GUILD_ID`.
- **Every command works as a slash command and as a prefix command** (default `c!`). The prefix path goes through `utils/interactionCompat.js`, which emulates an interaction. Test both paths. Attachments only exist in slash mode, and ephemeral replies are public in prefix mode (known issue H6).
- **Permissions:** `utils/permissions.js` (`isStaff`, `canManageGuild`, `checkModerationTarget`, `fetchTargetMember`). Moderation actions must check role hierarchy with `checkModerationTarget()` before changing anything.
- **Settings:** the editable keys (`LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId`, `MOD_ROLES`) live in MongoDB (`guildsettings`) and are applied live onto the cached `require('config.json')` object by `services/settingsService.js`. Editing those keys in `config.json` has no effect once imported. Read settings at call time (`config.KEY`), never copy them into a constant at load time. Write them with `utils/configStore.js` `updateConfig()`.
- **Timers:** jail releases and temporary bans are persisted and processed by `services/moderationScheduler.js`; do not use `setTimeout` for anything that must survive a restart.
- **Database writes** in the economy and betting services use transactions (replica set required).
- **Errors:** `services/errorReporter.js` (bot) and `dashboard/server/errorReporter.js` DM every `console.error` and crash to the owner, scrubbed, deduplicated and capped. Do not log secrets: the scrubber is pattern-based, not a guarantee.

## 6. Dashboard (`dashboard/`)

- Separate Node app (Express + Vite/React/TypeScript/Tailwind/framer-motion) sharing MongoDB with the bot. **[`dashboard/CONTRACT.md`](dashboard/CONTRACT.md) is binding**: change it first when an endpoint, response shape, role rule or collection changes, then the server, then `web/src/lib/types.ts`.
- Authorization is server-side on every request (`server/roles.js`): admin = owner, `OWNER_ID`, Administrator or Manage Server; mod = a `MOD_ROLES` role; everyone else gets no access. Every write needs the CSRF header and a zod `strictObject` schema. Never trust the browser.
- The CSP forbids inline scripts and inline `<style>` content. Do not add them.
- In production the bot and the dashboard run in one deployment through `scripts/start-all.js`. See [`docs/dashboard.md`](docs/dashboard.md).

## 7. Where to find things

- [`docs/README.md`](docs/README.md): documentation index (architecture, configuration, utils, features, events, audit logs, settings service, error reporting, dashboard).
- [`docs/known-issues.md`](docs/known-issues.md) and the GitHub issues: what is still broken, ranked by severity. Check them before "fixing" something that is a known, accepted limitation.
- [`CHANGELOG.md`](CHANGELOG.md): what changed and the deploy notes.
- Questions: the owner on Discord, **kayoshiii_**.
