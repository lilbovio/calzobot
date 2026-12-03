# Web dashboard

The dashboard lets the staff of the community view moderation data and change the bot's editable settings from a browser, without slash commands. It lives in [`dashboard/`](../dashboard) and is a **separate app** from the bot: its own `package.json`, its own deployment, and its own `.env`. The full specification (API, collections, roles, security baseline) is [`dashboard/CONTRACT.md`](../dashboard/CONTRACT.md). Change that file first when the contract changes.

Public URL: `https://calzobot-dashboard.apps.bot-hosting.cloud`

## What it does

Pages (sidebar on desktop, tab bar on phones):

| Page | Path | Who | What |
| --- | --- | --- | --- |
| Resumen | `/` | mod, admin | Bot status (online, ping, members, version), active jails, temporary bans, warnings of the last 7 days, open tickets, last 5 settings changes |
| Moderación | `/moderacion` | mod, admin | Active jails (soonest release first), temporary bans, warnings per user with pagination |
| Canales y roles | `/canales` | admin edits, mod reads | Log, audit, report and videos channels, YouTube channel, jail role, moderator roles |
| Tickets | `/tickets` | admin edits, mod reads | Category where ticket channels are created |
| Bienvenida | `/bienvenida` | admin edits, mod reads | Welcome channel, message (up to 1500 characters) and whether to attach the image |
| Prefijo y YouTube | `/prefijo` | admin edits, mod reads | Guild prefix (1 to 5 characters, no spaces) and the YouTube channel |
| Actividad | `/actividad` | mod, admin | Log of every settings change: key, old and new value, who made it and from where (`command`, `dashboard`, `import`) |

Roles:

- **admin** can read everything and change settings. Admins are the bot owner (`OWNER_ID`), the guild owner, and members with the Administrator or Manage Server permission.
- **mod** can read everything but cannot change anything. Mods are members with a role listed in the bot's `MOD_ROLES` setting.
- **No access**: a logged-in user with neither role sees a "no access" screen and can only log out.

Roles are computed on the server from the member's Discord roles on every request. Read routes cache the result for 60 seconds; write routes always recompute it, so a demotion stops writes at once.

## Architecture

- **One Node app.** Express serves the API under `/api`, the OAuth routes under `/auth`, and the built frontend (`dashboard/web/dist`) for every other path.
- **Shared MongoDB.** The dashboard uses the same database as the bot. It reads the bot's collections (warnings, jails, temporary bans, bot heartbeat) and writes `guildsettings`, `prefixes` and `welcomes`, plus `settingschanges` for the activity log. Its own sessions live in `dashboard_sessions`. The collection list with the fields used is in the contract.
- **Live reload in the bot.** A change saved from the dashboard reaches the bot through MongoDB, not through an HTTP call. The bot watches `guildsettings` and `prefixes` with a change stream and applies the new values without a restart. Without a replica set the bot polls every 30 seconds instead. Details: [settings-service.md](settings-service.md).
- **Bot heartbeat.** The bot writes its status to `botstatuses` every 30 seconds. The dashboard shows the bot as online when the last heartbeat is less than 90 seconds old.
- **Discord REST.** The dashboard calls the Discord API with the bot token only for reads (roles, channels, members, usernames), to post settings changes to the log channel and to send error DMs to the owner (see [error-reporting.md](error-reporting.md)). Those calls share one budget of 20 requests per second for the whole process.
- **Login.** Discord OAuth2 with the `identify` scope only, PKCE and `state`. The dashboard never stores the user's Discord access token; it revokes it after reading the user.

### Dependency on the bot

The dashboard needs the bot's **settings in MongoDB** change (branch `feat/guild-settings-mongo`, see [settings-service.md](settings-service.md)). Deploy the bot first. Without that change the bot does not read `guildsettings`, so settings saved from the dashboard would have no effect. The dashboard answers `409 settings_not_initialized` until the bot has created the settings document.

## Local development

Requirements: Node.js 22 or 24, and a MongoDB server. The dashboard itself works on a standalone server; the bot's live reload needs a replica set (without one the bot polls every 30 seconds).

```bash
cd dashboard
npm install
cp .env.example .env        # on Windows: copy .env.example .env
```

Fill in `.env` (see [Environment variables](#environment-variables)). Never commit it. Its `MONGO_URI` must name the same database as your local bot, `calzbot_test`, never the production one (see [configuration.md](configuration.md#test-and-production-databases)).

Run the backend and the frontend in two terminals:

```bash
npm run dev:server          # Express on SERVER_PORT (default 3000), restarts on change
npm run dev:web             # Vite on http://localhost:5173, proxies /api and /auth to localhost:3000
```

Log in through the Vite page. Discord sends the browser back to `http://localhost:3000/auth/callback` (the redirect URI in `PUBLIC_URL`), so after the login the browser is on port 3000. Open `http://localhost:5173` to continue: cookies are shared between ports of the same host. Port 3000 serves the built frontend only if `npm run build` has been run; otherwise it answers with a short text message, which is expected.

### UI work without a backend

To work on the screens without MongoDB, Discord or `.env`, run the frontend with mock data:

```bash
# bash
VITE_MOCK=1 VITE_MOCK_ROLE=admin npm run dev:web
# PowerShell
$env:VITE_MOCK="1"; $env:VITE_MOCK_ROLE="admin"; npm run dev:web
```

`VITE_MOCK_ROLE` takes `admin` (default), `mod` or `none` (signed in without access). Every API call is answered by `web/src/lib/mock.ts`. Mock mode is for development only and is never in a production build.

### Checks

```bash
npx tsc -p web --noEmit     # TypeScript check of the frontend
npm run build               # production build into web/dist
npm test                    # security regression tests (no network, no MongoDB)
```

CI runs these on Node 22 and 24 (job "Dashboard" in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)), plus `npm audit --omit=dev --audit-level=high`, which blocks on high or critical advisories.

## Discord Developer Portal setup

Use the same application as the bot (its application ID and bot token are reused).

1. **OAuth2 → General → Redirects.** Add both URIs, exactly:
   - `https://calzobot-dashboard.apps.bot-hosting.cloud/auth/callback`
   - `http://localhost:3000/auth/callback`

   A URI that does not match `PUBLIC_URL` + `/auth/callback` makes Discord refuse the login.
2. **OAuth2 → General → Client Secret.** Reset it if needed and copy it into `DISCORD_CLIENT_SECRET`. Never paste it into the repository or a chat.
3. **Scope.** The dashboard asks for `identify` only. It needs no bot scope and no extra permissions.
4. The bot must be a member of the guild in `GUILD_ID`, because the dashboard reads its roles and channels with the bot token.

## Deployment (bot-hosting.net)

The dashboard is a separate app on the host, next to the bot's app.

1. Create a new app on bot-hosting.net for the dashboard. Upload the `dashboard/` folder, or clone the repository and point the app at `dashboard/`. Do not upload `node_modules/` or `.env` from your machine.
2. Set the environment variables from [`dashboard/.env.example`](../dashboard/.env.example) in the host's panel. `SERVER_PORT` is the port the host gives the app; do not choose one yourself. Set at least:
   - `PUBLIC_URL=https://calzobot-dashboard.apps.bot-hosting.cloud`
   - `TRUST_PROXY=1` (the host's HTTPS proxy is one hop in front of the app)
   - `MONGO_URI`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `GUILD_ID`, `OWNER_ID`, `SESSION_SECRET` (at least 32 random characters)
3. Build and start:
   ```bash
   npm ci && npm run build
   npm start
   ```
   Do not set `NODE_ENV=production` for the build step: `npm ci` then skips the build tools (Vite, TypeScript) that `npm run build` needs.
4. The app listens on `0.0.0.0:SERVER_PORT`, so the host can route its public URL to it.
5. Check that `https://calzobot-dashboard.apps.bot-hosting.cloud` shows the login page and that the Discord redirect works.

If the host cannot run a build step, build on your machine with `npm ci && npm run build`, then upload `dashboard/web/dist/` together with the server files and `package.json`, and install only the production dependencies on the host (`npm ci --omit=dev`). Keep the same folder layout: the server looks for `web/dist` next to `server/`.

The bot is deployed separately, as described in the root [README](../README.md#deployment).

## Running the dashboard in the bot's deployment

Instead of a separate app, the bot and the dashboard can run in the same hosting container with [`scripts/start-all.js`](../scripts/start-all.js) (`npm run start:all`). The launcher:

- starts the bot first with `index.js`, with the same environment, console input and logs as before;
- builds a separate environment for the dashboard only (the bot does not see it): the container's variables, then `dashboard/.env`, then the root `.env`, then the missing values filled from the bot's own settings: `DISCORD_BOT_TOKEN` from `DISCORD_TOKEN`, and `DISCORD_CLIENT_ID`, `GUILD_ID`, `OWNER_ID` and `DEFAULT_PREFIX` from `config.json` (`CLIENT_ID`, `GUILD_ID`, `OWNER_ID` and the first `PREFIX`, if it is 1-5 characters without spaces). `MONGO_URI` and `MONGO_DNS_SERVERS` are shared as they are;
- starts the dashboard only when `DASHBOARD_ENABLED` is not `false`, every variable passes the same checks as `dashboard/server/env.js` (for example `SESSION_SECRET` of at least 32 characters, `PUBLIC_URL` an absolute http(s) URL, `MONGO_URI` starting with `mongodb://` or `mongodb+srv://`, Discord IDs of 17-20 digits), and `dashboard/web/dist/index.html` exists. Otherwise it logs one line with the reason (variable names only) and runs the bot alone. Dashboard output is printed with a `[dashboard]` prefix;
- restarts the dashboard whenever it exits, with a backoff of 5 s, doubling up to 5 min. The backoff resets after the dashboard has run for 10 min. If the dashboard exits with code 78 (invalid configuration, from `dashboard/server/env.js`), it is not restarted until the next server start, since a restart cannot fix it. A dashboard failure never affects the bot;
- when the bot exits, stops the dashboard (6 s at most) and exits with the bot's exit code (1 if the bot was ended by a signal), so the host restarts the container as it did before. On SIGTERM or SIGINT it stops both processes (6 s at most, then kills them) and exits with code 0; a second signal kills both at once.

Host start command (replaces the bot's usual start command):

```bash
cd /home/container && npm install --no-fund --no-audit && (npm --prefix dashboard install --include=dev --no-fund --no-audit && npm --prefix dashboard run build || echo "Dashboard build failed; starting the bot without a new build") && exec node scripts/start-all.js
```

If the build step fails, the launcher still starts; the dashboard then starts only if an earlier build is in `dashboard/web/dist`.

Add these variables to the container, next to the bot's own variables:

- `DISCORD_CLIENT_SECRET`: the OAuth2 client secret (see the Developer Portal setup above).
- `SESSION_SECRET`: at least 32 random characters.
- `PUBLIC_URL`: the public address of the dashboard, with `https://` in production (session cookies are marked Secure only for https), for example `https://calzobot-dashboard.apps.bot-hosting.cloud`. The OAuth redirect is `${PUBLIC_URL}/auth/callback`.

Optional overrides: any variable from [`dashboard/.env.example`](../dashboard/.env.example) (for example `DEFAULT_PREFIX`, `TRUST_PROXY`, or `DISCORD_BOT_TOKEN`) can be set in the container to replace the value the launcher would fill in. Set `DASHBOARD_ENABLED=false` to run the bot alone.

The container has 256 MB of RAM. If the dashboard build runs out of memory, raise the deployment's RAM to 512 MB.

## Environment variables

Names and meaning. The values go only in the host panel or in your local `.env`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SERVER_PORT` | yes on the host (default 3000 locally) | Port to listen on, given by the host |
| `PUBLIC_URL` | yes | Public base URL. The OAuth redirect is `${PUBLIC_URL}/auth/callback`. A `https://` value turns on secure cookies and HSTS |
| `MONGO_URI` | yes | Same database as the bot |
| `MONGO_DNS_SERVERS` | no | Same meaning as in the bot (see [configuration.md](configuration.md)) |
| `DISCORD_CLIENT_ID` | yes | Application ID |
| `DISCORD_CLIENT_SECRET` | yes | OAuth2 client secret |
| `DISCORD_BOT_TOKEN` | yes | Bot token, used only on the server |
| `GUILD_ID` | yes | The one guild the dashboard manages |
| `OWNER_ID` | yes | Bot owner, always admin |
| `SESSION_SECRET` | yes | At least 32 random characters |
| `TRUST_PROXY` | no (default `1`) | Number of proxy hops, or a comma-separated list of the proxy's IPs and CIDRs |
| `DEFAULT_PREFIX` | no (default `c!`) | Prefix shown when the guild has no custom prefix; same as `PREFIX` in the bot's `config.json` |

The server refuses to start, and lists the variable names (never their values), when a value is missing or invalid.

## Security notes

The full baseline is in [CONTRACT.md](../dashboard/CONTRACT.md#security-baseline). In short:

- **Login.** OAuth2 with PKCE and a single-use `state`, kept in a sealed 10-minute cookie. The session is regenerated at login (new ID and new CSRF token) and lasts at most 8 hours, or 30 minutes without activity.
- **CSRF.** Every write needs the `X-CSRF-Token` header, equal to the token from `GET /api/me`. Logout is a write too.
- **Headers.** Helmet with a strict Content Security Policy: no inline scripts and no inline styles, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, HSTS only over https. Production builds have no source maps.
- **Input.** Every body and query string is validated with zod. Unknown keys and nested query objects are rejected. Role IDs are checked against the guild's roles; `@everyone` is never accepted as a moderator role.
- **Rate limits.** Login routes 10 per minute per IP; the OAuth callback 60 per minute for the whole process; writes 30 per minute per user; reads 120 per minute per user. Bot-token REST calls share the 20 per second budget above.
- **Secrets.** The client secret, bot token and session secret are never sent to the browser or written to logs. Error responses use fixed Spanish messages; details go only to the server log.
- **What is logged.** Every settings change is stored in `settingschanges` (kept 180 days) with who made it and from which source, and a short embed is posted to the log channel. Server errors are logged with a request ID and the error message and stack; the client only gets a generic message.
- **Error DMs.** `dashboard/server/errorReporter.js` (installed by `start()`) sends the owner (`OWNER_ID`) a DM for every server error, `console.error`, unhandled rejection and uncaught exception, through the bot token and the same REST budget. Server-error reports carry the request ID, method, route path (no query string), status and user ID, never cookies or bodies. Secrets are scrubbed, repeats are grouped for an hour, at most 10 DMs per hour are sent and then one summary, and sending pauses for an hour when the owner does not accept DMs. An uncaught exception is reported and the process exits with code 1 after at most 3 seconds, so the launcher restarts it. Details: [error-reporting.md](error-reporting.md).

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Login loops back to the login page, or `/?error=state` | `PUBLIC_URL` does not match the address in the browser, or the redirect URI is not registered in the Developer Portal. Check both match `${PUBLIC_URL}/auth/callback`. Also check that the browser accepts cookies from the site. With `https://` in `PUBLIC_URL` the cookies are `Secure`, so the page must be opened over https. |
| `/?error=oauth` after Discord | The code exchange failed: wrong `DISCORD_CLIENT_SECRET` or a redirect URI mismatch. |
| `/?error=unavailable` or `503` | Discord or MongoDB could not be reached. Check the host's logs. |
| `409` with `settings_not_initialized` | The bot has not created the settings document yet. Start the bot once (on the current `feat/guild-settings-mongo` branch) and reload the page. |
| Settings saved but the bot does not change | The bot is not running a version that reads `guildsettings` from MongoDB, or it cannot reach the database. Without a replica set the change is picked up by the bot's 30-second poll, so wait a little before assuming it failed. |
| Bot shows offline | The bot has not written its heartbeat for 90 seconds. Check that the bot is running and connected to the same MongoDB (`botstatuses` collection, `_id: "bot"`). |
| "Sin acceso" after login | The account has neither the admin nor the mod role. Give it a role listed in `MOD_ROLES`, or check `OWNER_ID`. |
| Blank page or "La interfaz no está compilada" | `web/dist` is missing. Run `npm run build` in `dashboard/` (or upload the built folder). |
| App fails at start with "Configuración inválida" | The listed variables are missing or malformed. Compare with `.env.example`. |
| Client IP in the logs is always the proxy | `TRUST_PROXY` is set to `0` or missing behind the proxy. The default `1` fits the bot-hosting proxy. |
