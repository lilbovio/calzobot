# Changelog

All notable changes to Calzbot are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Dates use `YYYY-MM-DD`. The bot has no version numbers yet, so entries are grouped by date until the first tagged release.

## How to add an entry

Every pull request must add a line under **[Unreleased]** (CI fails otherwise). Use the `skip-changelog` label only for changes with no effect on the bot or the team, such as fixing a typo in a comment.

Put each line under the matching heading:

- **Added**: new commands, features, files.
- **Changed**: changes to existing behaviour.
- **Fixed**: bug fixes. Link the entry in `docs/known-issues.md` when there is one.
- **Removed**: removed commands or features.
- **Security**: permission fixes, vulnerability fixes, secret handling.

Write each entry for a person on the team, not for git: say what changed for users or moderators, name the command or file, and keep it to one line when possible.

## [Unreleased]

### Fixed

- Automatic jail releases in `services/moderationScheduler.js` now stop retrying after 3 consecutive `roles.set` failures (`releaseFailed` on `Jail`) and post a one-time warning to `LOG_CHANNEL_ID` instead of retrying silently every minute forever (N2).

- YouTube notifier: it now uses about 288 API quota units a day instead of 28,800, so it no longer stops with quota errors after some hours (H8, #17).
- YouTube notifier: a restart no longer repeats the latest video, and an announcement that fails to send is retried (H9, #18). The last announced video is stored in the new `youtubestates` collection. The first start after this change records the newest video without announcing it, and after a long gap only the 3 newest videos are announced.

### Security

- Local development now uses its own database, `calzbot_test`, so testing no longer writes into production data (F1, #67). Documented in `.env.example`, `dashboard/.env.example`, `docs/configuration.md` and `AGENTS.md`. Developers: change the database name in the `MONGO_URI` of your local `.env` and `dashboard/.env`; the host keeps `calzbot`.

### Added

- `AGENTS.md` with the rules for AI coding agents (secrets, test vs production, workflow, conventions, architecture pointers), and `CLAUDE.md` importing it. The open items from `docs/known-issues.md` and the session follow-ups are now GitHub issues.
- `.env.example` with the three required variables, for new developers.
- Persisted moderation scheduler (`services/moderationScheduler.js`, started by `events/moderationScheduler.js` when the bot is ready). Once a minute it releases jails whose `liberacion` has passed and lifts temporary bans whose `expiresAt` has passed, so both survive restarts. Temporary bans are stored in the new `TempBan` collection (`models/tempBanSchema.js`). See C4.
- A `process.on('unhandledRejection')` logger in `index.js`, so a failed Discord call that nobody awaited is logged instead of stopping the bot (H1).
- `events/jailRejoin.js`: when a member with an active jail rejoins the server, the jail roles are put back and a notice is posted to `LOG_CHANNEL_ID` (a warning notice if the roles could not be set). A second check 15 s later removes roles another bot added after the join. See N3.
- MongoDB `disconnected` / `reconnected` events are logged after startup, so an outage is visible in the console (H12).
- `MONGO_DNS_SERVERS` (optional, comma-separated IPs) sets the DNS servers used for the MongoDB `mongodb+srv://` lookup, for networks whose router DNS refuses SRV queries. See `docs/configuration.md`.
- Editable settings in MongoDB with live reload (`services/settingsService.js`, collection `guildsettings`): `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId` and `MOD_ROLES`. A change made by a command or the web dashboard applies without a restart (change stream, or polling every 30 s without one). Per-guild prefix changes made by another process refresh the prefix cache the same way. See `docs/settings-service.md`.
- Activity log of settings changes (collection `settingschanges`, kept 180 days): who changed which key, from where (`command`, `dashboard`, `import`), old and new value.
- Bot heartbeat: the bot writes its status (ping, member count, version, last seen) to `botstatuses` every 30 s, so the dashboard can show whether it is online.

- Web dashboard in `dashboard/`, a separate app for staff, signed in with Discord (see `docs/dashboard.md`). Pages: Resumen (bot status and counts), Moderación (jails, temporary bans, warnings), Canales y roles, Tickets, Bienvenida, Prefijo y YouTube (admins edit these settings and the bot applies them without a restart) and Actividad (log of every settings change). Moderators have read-only access.
- CI job "Dashboard" (Node 22 and 24): `npx tsc -p web --noEmit`, `npm run build`, `npm test` (security tests, no network or MongoDB) and `npm audit --omit=dev --audit-level=high`, which blocks on high or critical advisories. `npm run check:syntax` also checks `.mjs` files and skips `dashboard/web`.
- `docs/dashboard.md`: pages and roles, architecture, local development (including `VITE_MOCK=1` for UI work without a backend), Discord Developer Portal setup, deployment on bot-hosting.net, security notes and troubleshooting.
- Deploy: the dashboard is a new app on bot-hosting.net. Set the variables from `dashboard/.env.example` (`PUBLIC_URL=https://calzobot-dashboard.apps.bot-hosting.cloud`, `TRUST_PROXY`, and the `SERVER_PORT` the host gives). In the Discord Developer Portal add both OAuth2 redirect URIs: `https://calzobot-dashboard.apps.bot-hosting.cloud/auth/callback` and `http://localhost:3000/auth/callback`.
- Deploy order: deploy the bot's settings-in-MongoDB change (`feat/guild-settings-mongo`) before the dashboard. Until the bot has started with it, saving a setting in the dashboard answers 409 `settings_not_initialized`.
- `scripts/start-all.js` (`npm run start:all`): runs the bot and the web dashboard in one hosting container. The bot's exit stops the container as before, and a dashboard crash only restarts the dashboard. See the section "Running the dashboard in the bot's deployment" in `docs/dashboard.md`.
- `/bugreport` (slash and prefix): any member reports a bug in the bot or the web dashboard (`area`, `descripcion`, optional `pasos`, optional `captura` in slash mode). The report goes to `BUG_REPORT_CHANNEL_ID` and by DM to the owner; one delivered report per user every 5 minutes. Listed in `/help`. See `docs/utility-commands.md`.
- Error DMs to the owner (`OWNER_ID`) for the bot (`services/errorReporter.js`) and the dashboard (`dashboard/server/errorReporter.js`): every `console.error`, unhandled rejection, uncaught exception, discord.js client error, failed command and dashboard 5xx is sent with the stack, context, process info and commit. Secrets are removed first; repeats are grouped for 60 minutes ("Se repitió N veces"), and at most 10 DMs per hour are sent, then one summary. See `docs/error-reporting.md`.

### Changed

- `/lock` and `/unlock` now target `config.LOCK_ROLE_ID` when set, falling back to `@everyone` (`guild.id`). *(Future proposal: expose `LOCK_ROLE_ID` in `guildsettings` and the web dashboard.)*

- The `unhandledRejection` logger moved from `index.js` to `services/errorReporter.js` (installed by `index.js`); the bot still keeps running after an unhandled rejection. An uncaught exception is now reported and the bot exits with code 1 after at most 3 seconds, as before. The dashboard's handlers moved to `dashboard/server/errorReporter.js` the same way.
- `/set_auditory_channel` and `/set_tickets_config` save to MongoDB instead of `config.json`. `config.json` is no longer written at runtime. While MongoDB is down they answer at once with an error instead of timing out.
- `/jail` refuses with an error when no jail role is configured, and the YouTube notifier reads its channels on every poll (a channel set later starts working without a restart; nothing is queried while either is unset).

- Rewrote `README.md` as an onboarding guide for new developers: test vs production bot rules, setup, project structure, documentation index, workflow (branch → CHANGELOG → `npm run ci` → PR) and CI.
- `docs/configuration.md`: local setup now uses `.env.example` and `npm start`.
- `/jail` and `/ban tiempo` accept at most 365 days; `/jail 0m` and zero or negative ban durations are rejected (C5).
- `/ban borrar_mensajes` is now a choice of history to delete: none, last hour, last 24 hours, last 7 days (H3). The prefix version accepts the same values in seconds (0, 3600, 86400, 604800).
- If `/ban` bans the user but cannot save (or clear) the temporary-ban record, the reply now says so, so the moderator can unban by hand instead of the ban silently becoming permanent.
- `razon` on `/jail`, `/ban`, `/kick` and `/warn` is limited to 500 characters, and embeds truncate longer reasons. `/seewarns` shows at most 24 warnings and an "…y N más" line when the list does not fit in one embed (H11).
- `/jail` checks the input and builds the reply before changing roles or the database, and undoes the database change if the role change fails.
- Ticket creation (`events/selectMenuInteraction.js`) defers the reply first, so slow channel creation no longer times out, and failures are reported to the user. Ticket buttons report errors instead of failing silently.
- `/say`, `/report` and `/set_tickets_config` only confirm after the message or panel was actually sent.
- A failed `client.login()` at startup (for example an invalid token) now exits with code 1, so a process manager restarts the bot. A failed MongoDB connection now also stops the bot, after retries (next entry, H12).
- Startup retries the MongoDB connection 5 times (waits of 5, 10, 20 and 40 s; about 2 minutes at most) and then exits with code 1 instead of logging in without a database. The `querySrv` hint is logged once (H12).
- The moderation scheduler skips its ticks while MongoDB is disconnected and logs one line when it pauses and one when it resumes, instead of an error every minute.
- `/jail`, `/ban` and `/kick` look the target up with `members.fetch()` (cache first, then the API), so a raw user ID of an uncached member works in prefix mode. Only Unknown Member / Unknown User count as "not in the server"; any other lookup error gives the generic error reply (M13, partly).
- `ms` is now declared in `package.json` (it was used by `/ban` but only installed as a dependency of other packages).
- While MongoDB is down, `/jail`, `/free`, `/warn`, `/seejail`, `/jailhistory`, `/seewarns` and `/removewarn` answer at once that the database is not available, instead of "The application did not respond" (`utils/dbReady.js`, N8).
- `/ban` refuses a temporary ban before banning while MongoDB is down; a permanent ban still works and the reply warns that an older temporary ban could not be cleared (N8).
- Message audit logs now cover messages that are not in the bot's cache (sent before the last restart, or evicted): `index.js` enables `Partials.Message` and `Partials.Channel`, and the delete and edit listeners read the text and author from the stored copy (M10). Deletes and edits with no stored copy (bot messages, messages older than 14 days) are not logged, to avoid "contenido no disponible" noise. Bulk deletes now count and clean up every deleted message.
- The `messages` collection has an index on `messageID`, so the audit lookups no longer scan the whole collection.
- Prefix commands now validate options like slash commands do (`utils/interactionCompat.js`, N1): integer and number options with choices accept only those choices (by value or by name; the error lists `name (value)`), string options enforce `min_length` / `max_length` (also when the last option takes the rest of the message), numbers must be plain decimals (`0x10`, `1e3` are rejected), and an empty numeric value such as `monto:` counts as missing instead of `0`.

### Fixed

- `/unlock` now clears `SendMessages` (`null`, inherit) instead of setting an explicit allow (`true`), so it no longer opens channels that were closed at the category level (M9).

- Re-jailing someone who is already jailed keeps their original saved roles and only updates the release time and reason. If staff had given the roles back by hand, the jail roles are applied again. Before, the original roles were lost and the old timer released the user early (C3).
- Jail releases and temporary bans are no longer lost on restart, and durations over about 24.8 days no longer end immediately (C4, C5).
- `/free` and automatic releases restore the roles before deleting the jail record, so a failed restore is retried instead of losing the saved roles. Saved roles that were deleted or that the bot cannot assign are skipped (C6).
- The unban notice for expired temporary bans is posted to `LOG_CHANNEL_ID` again (H2).
- Discord calls in `index.js`, `events/errorCreate.js`, `events/guildMemberAdd.js`, `events/interactionCreate.js`, the ticket events and the moderation commands are awaited or caught, so a closed DM, deleted channel or missing permission no longer crashes the bot (H1).
- A jailed member can no longer escape the jail by leaving and rejoining: the jail roles are re-applied on join while the sentence is still running (N3).
- A failed `mongodb+srv://` lookup (`querySrv` error) now logs a hint pointing to `MONGO_DNS_SERVERS` and `docs/configuration.md`.
- Roles added to a jailed member in the first 10 minutes after they rejoin (auto-role bots, Discord onboarding) are removed again by the new `events/jailRoleGuard.js` (N6 b).
- `/say` in prefix mode no longer throws when the channel argument is a role or an uncached ID; it replies that it cannot send there.
- `/report` truncates reasons longer than 1,024 characters instead of failing to send.
- `/set_tickets_config` saves the ticket category to the project `config.json` (it used to write a copy of the whole config two folders above the repo), so the category survives restarts. Only the changed key is written; the rest of the file is kept as it is on disk (H4).
- `/set_auditory_channel` takes effect at once, without a restart (H5). Both commands save through the new `utils/configStore.js` (`updateConfig()`), which re-reads `config.json`, writes it atomically and updates the in-memory config.
- `/set_tickets_config`: the category check used `|` where `||` was meant, which would throw on a missing category instead of answering (not reachable today, since the option is required). If the category cannot be saved, nothing is posted and the error is reported; if the panel cannot be sent, the reply says the category was saved.
- `/set_auditory_channel` in prefix mode rejects a role, a non-text channel or an unknown ID instead of crashing or saving it.

### Security

- Fixed the 3 high-severity `npm audit` advisories by updating the lockfile (no `package.json` change): `undici` 6.29.0 → 6.29.1 (used by discord.js), `follow-redirects` → 1.16.3 (used by axios), `mongoose` → 8.24.11. `npm audit` now reports 0 vulnerabilities.
- `/set_auditory_channel`, `/set_tickets_config` and `/setwelcome` now require Manage Server (or the owner), both as a Discord default permission and in code. Before, any member could change the audit channel, the ticket category and the welcome message.
- `/jail` now checks staff in code (the owner or a `MOD_ROLES` role). Before, Discord's Moderate Members permission was the only check, and prefix mode did not apply that either. It now needs both, so a member with Moderate Members (or Administrator) but no staff role can no longer jail.
- Prefix commands (`<prefix>command`) now apply each command's default member permissions, as slash commands already did.
- `/say` only lets callers with Mention Everyone ping `@everyone`, `@here` and roles through the bot. Other staff get user mentions only.
- `/jail`, `/ban` and `/kick` check role hierarchy before doing anything (`checkModerationTarget()` in `utils/permissions.js`): no self-targeting, the server owner can never be targeted, and the target's highest role must be strictly below the caller's (the server owner and `OWNER_ID` skip this comparison). The bot also refuses up front when its own role cannot act on the target. Before, any staff member could act on someone ranked above them (P1).
- Moderation commands use one staff check (`isStaff`, owner included). The `/warn` and `/removewarn` denials are now ephemeral. `/seejail` checks before deferring, so a non-staff member gets the denial instead of an error (slash only; prefix `/seejail` still fails, see H7).
- `/free` and `/warn` now check role hierarchy too: staff can no longer free or warn someone ranked at or above them (N7).
- `/jail`, `/free` and `/warn` ignore the jail role in the hierarchy check and count the roles saved when the member was jailed, so a moderator below the jail role can still act on a jailed member, and a junior moderator cannot extend or end the jail of (or warn) someone who outranked them (N7, N9).
- `/say` checks that the caller can view and write in the target channel (`OWNER_ID` skips the check), and every use is posted to `LOG_CHANNEL_ID` with the caller, the channel and the first 200 characters, without pings (P2).
- Ticket buttons: only staff (`isStaff`, owner included) can claim; only staff or the member who opened the ticket can close it. New tickets store the opener in the channel topic (`ticket-owner:<userId>`); tickets opened before this deploy can only be closed by staff (P3).
- `/report` posts to `REPORT_CHANNEL_ID` and pings the `MOD_ROLES` roles instead of a hardcoded channel and user. Mentions in the reason cannot ping anyone. If the channel is not configured, the reporter gets an ephemeral error (P4).
- Stored message copies (used by the audit log) are kept for 14 days and then removed by a MongoDB TTL index, instead of being kept indefinitely up to an approximate 50,000-document cap (C7).

### Deploy notes

- Temporary bans made before this deploy have no `TempBan` record and will not be lifted automatically. Unban them by hand.
- Jails made before this deploy are released by the scheduler on its first pass if their time has already passed.
- The bot now exits (code 1) if MongoDB is unreachable at startup, after about 2 minutes of retries. Run it under a process manager on the host (pm2, a systemd unit with `Restart=always`, or a Docker restart policy) so it is started again; without one it stays down.
- `/jail`, `/ban`, `/kick` and `/warn` options changed. `index.js` re-registers the slash commands in `GUILD_ID` on every start, so no manual step is needed.
- Set `REPORT_CHANNEL_ID` in the production `config.json` to the staff reports channel before deploying; without it `/report` refuses with an error. Check that `MOD_ROLES` holds the roles that should be pinged.
- Old stored messages: on startup the bot gives every stored message without `createdAt` a date taken from its `_id` (MongoDB 4.2 or newer), and the TTL index then removes the ones older than 14 days within about a minute. It runs once and does nothing on later starts. If the console shows the "No se pudo asignar createdAt" warning, run `db.messages.deleteMany({ createdAt: { $exists: false } })` in mongosh.
- Mongoose creates the TTL index (`createdAt_1`) and the `messageID_1` index on startup; no manual step. If the retention is changed later, the existing TTL index must be changed by hand (see `models/messageSchema.js`).
- Intents are unchanged (Message Content was already enabled; no change in the Developer Portal). Only partials were added.
- Add `"BUG_REPORT_CHANNEL_ID": "<channel id>"` to `config.json` on the host (the staff channel for `/bugreport`). Without it, reports only reach the owner by DM.
- The owner (`OWNER_ID`) must allow direct messages from the bot (a shared server with "Allow direct messages from server members" on), or the error DMs and `/bugreport` DMs cannot be delivered. When Discord refuses a DM the reporter pauses for one hour and only logs to the console.
- Tickets opened before this deploy have no opener marker in their topic; only staff can close them.
- `TICKETS_CATEGORY_ID` is now persisted (it was never persisted before), in MongoDB (see the settings note below). Run `/set_tickets_config` once after deploying if `config.json` has no `TICKETS_CATEGORY_ID` to import. The bot no longer needs write access to `config.json`.
- The old `/set_tickets_config` left a full copy of the config (all server IDs) in `config.json` two folders above the folder the bot was started from. Check the production host for that stray file and delete it.
- Settings in MongoDB: on the first start after this deploy the bot imports `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId` and `MOD_ROLES` from `config.json` into the `guildsettings` collection (console line `[settings] Ajustes del servidor ... importados`). Check `config.json` holds the right production values before that first start. After the import, change these settings only with the commands or the dashboard: editing them in `config.json` has no effect any more (a key missing from the MongoDB document is the only case where `config.json` is still used).
- Live reload of settings needs MongoDB as a replica set (Atlas always is). On a standalone server the bot falls back to reading the settings every 30 s, and prefix changes made from the dashboard apply after a restart.
- Bot and dashboard in one container (optional): the host start command becomes `cd /home/container && npm install --no-fund --no-audit && (npm --prefix dashboard install --include=dev --no-fund --no-audit && npm --prefix dashboard run build || echo "Dashboard build failed; starting the bot without a new build") && exec node scripts/start-all.js`. Add `DISCORD_CLIENT_SECRET`, `SESSION_SECRET` (at least 32 characters) and `PUBLIC_URL` to the container's variables; when one is missing or invalid (the launcher checks them with the dashboard's own rules) the dashboard does not start and the bot runs alone. If the dashboard stops with an invalid configuration (exit code 78, now used by `dashboard/server/env.js` instead of 1) the launcher does not restart it until the next server start. Set `DASHBOARD_ENABLED=false` to turn the dashboard off. See `docs/dashboard.md`.

## 2026-11-29

### Added

- GitHub Actions CI (`.github/workflows/ci.yml`), run on every push and pull request to `master`:
  - syntax check of every `.js` file;
  - smoke test that loads every command, event and module and validates each slash command definition, without connecting to Discord or MongoDB;
  - check that no secrets or archives (`.env`, `tokens.txt`, `.zip`, keys) are tracked by git;
  - dependency audit (reports only, does not block yet);
  - on pull requests, a check that `CHANGELOG.md` was updated.
- CI scripts in `scripts/ci/`, and npm scripts `start`, `check:syntax`, `check:files`, `test:smoke` and `ci` in `package.json`. Run `npm run ci` locally before pushing.
- This `CHANGELOG.md`.
- Full documentation in `docs/`: architecture, configuration, utilities, moderation, economy, betting, utility commands, events, audit logs, and a prioritized list of known bugs and missing features (`docs/known-issues.md`).
- JSDoc comments (`/** */`) on every JavaScript file: a file header, every function, and the fields of every mongoose model. Comments only; no code was changed.

### Security

- `npm audit` reports 3 high-severity advisories in `undici` (used by discord.js). Not fixed yet; tracked by the CI audit job.

## 2026-09-27

### Added

- Virtual-coin economy (`/balance`, `/work`, `/steal`, `/transfer`) with a transaction ledger, and staff-run betting markets (`/bet`). See `PLAN.md`.

### Fixed

- `/unlock` now clears `SendMessages` (`null`, inherit) instead of setting an explicit allow (`true`), so it no longer opens channels that were closed at the category level (M9).

- Audit log system.
- YouTube API key handling.

### Security

- `tokens.txt` added to `.gitignore`; removed a committed `.git.zip` backup.

## 2026-09-26

### Fixed

- `/unlock` now clears `SendMessages` (`null`, inherit) instead of setting an explicit allow (`true`), so it no longer opens channels that were closed at the category level (M9).

- First round of fixes across the bot.

## 2025-03-20 to 2025-05-06

History from before this changelog existed, summarized from the git log:

- YouTube new-video announcements.
- `/say` command.
- Ticket system with a select menu and a "Claim" button.
- Audit logs for channel create/delete/update and message create/delete/update.
- Jail, seejail, warn, seewarns and removewarn commands, with several fixes.
- `setAuditoryChannel` command.
- discord.js version update.
