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

### Added

- `.env.example` with the three required variables, for new developers.

### Changed

- Rewrote `README.md` as an onboarding guide for new developers: test vs production bot rules, setup, project structure, documentation index, workflow (branch → CHANGELOG → `npm run ci` → PR) and CI.
- `docs/configuration.md`: local setup now uses `.env.example` and `npm start`.

### Security

- Fixed the 3 high-severity `npm audit` advisories by updating the lockfile (no `package.json` change): `undici` 6.29.0 → 6.29.1 (used by discord.js), `follow-redirects` → 1.16.3 (used by axios), `mongoose` → 8.24.11. `npm audit` now reports 0 vulnerabilities.
- `/set_auditory_channel`, `/set_tickets_config` and `/setwelcome` now require Manage Server (or the owner), both as a Discord default permission and in code. Before, any member could change the audit channel, the ticket category and the welcome message.
- `/jail` now checks staff in code (the owner or a `MOD_ROLES` role). Before, Discord's Moderate Members permission was the only check, and prefix mode did not apply that either. It now needs both, so a member with Moderate Members (or Administrator) but no staff role can no longer jail.
- Prefix commands (`<prefix>command`) now apply each command's default member permissions, as slash commands already did.
- `/say` only lets callers with Mention Everyone ping `@everyone`, `@here` and roles through the bot. Other staff get user mentions only.
- Moderation commands use one staff check (`isStaff`, owner included). The `/warn` and `/removewarn` denials are now ephemeral. `/seejail` checks before deferring, so a non-staff member gets the denial instead of an error (slash only; prefix `/seejail` still fails, see H7).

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

- Audit log system.
- YouTube API key handling.

### Security

- `tokens.txt` added to `.gitignore`; removed a committed `.git.zip` backup.

## 2026-09-26

### Fixed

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
