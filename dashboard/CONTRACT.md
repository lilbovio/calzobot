# Dashboard contract

Shared by the dashboard backend (`dashboard/server/`) and frontend (`dashboard/web/`). The dashboard is a separate deployment that shares MongoDB with the bot. Change this file first when the contract changes.

## Deployment

- One Node app: Express serves the API under `/api`, OAuth under `/auth`, and the Vite build (`dashboard/web/dist`) for every other path (SPA fallback to `index.html`).
- Listens on `process.env.SERVER_PORT` (fallback `3000` for local dev), bound to `0.0.0.0`.
- Public URL: `https://calzobot-dashboard.apps.bot-hosting.cloud`. Behind the host's HTTPS proxy: `app.set('trust proxy', TRUST_PROXY)` (default `1`, one hop).

## Environment variables (`dashboard/.env`, never committed)

| Variable | Purpose |
| --- | --- |
| `SERVER_PORT` | Port, given by the host. |
| `PUBLIC_URL` | Base URL, e.g. `https://calzobot-dashboard.apps.bot-hosting.cloud` or `http://localhost:3000`. OAuth redirect is `${PUBLIC_URL}/auth/callback`. |
| `MONGO_URI` | Same database as the bot. |
| `MONGO_DNS_SERVERS` | Optional, same meaning as the bot's. |
| `DISCORD_CLIENT_ID` | Application ID (same app as the bot). |
| `DISCORD_CLIENT_SECRET` | OAuth2 client secret. |
| `DISCORD_BOT_TOKEN` | Bot token, used only server-side for REST reads (guild roles, channels, members). |
| `GUILD_ID` | The one guild this dashboard manages. |
| `OWNER_ID` | Bot owner; always admin. |
| `SESSION_SECRET` | At least 32 random characters. |
| `TRUST_PROXY` | Optional, default `1`. Number of proxy hops, or a comma-separated list of the proxy's IPs/CIDRs. With a hop count, a client that reaches the port directly (bypassing the proxy) can choose its own `req.ip` through `X-Forwarded-For`; set the proxy's addresses here if the host exposes the raw port. |
| `DEFAULT_PREFIX` | Optional, default `c!`. Prefix the bot uses when the guild has no custom prefix (same as the bot's `config.json` `PREFIX`); only shown in the UI. |

## MongoDB collections (explicit names; the bot owns the schemas in `models/`)

| Collection | Fields used | Dashboard access |
| --- | --- | --- |
| `guildsettings` | `guildId`, `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `REPORT_CHANNEL_ID`, `JAIL_ROLE_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId` (string or null; null means cleared), `MOD_ROLES` (string[]), `updatedAt`, `updatedBy` | read, write (`$set` only these keys + `updatedAt`, `updatedBy`) |
| `settingschanges` | `guildId`, `key`, `oldValue`, `newValue`, `actorId`, `actorTag`, `source` (`command`/`dashboard`/`import`), `createdAt` | read, insert |
| `botstatuses` | single document `_id: 'bot'`: `startedAt`, `lastSeen`, `ping`, `guildCount`, `memberCount`, `version` | read |
| `jails` | `userId`, `guildId`, `razon`, `liberacion` (Date), `activo`, `timesJailed` | read |
| `tempbans` | `guildId`, `userId`, `expiresAt`, `reason`, `moderatorId` | read |
| `warns` | `userId`, `guildId`, `reason`, `moderatorId`, `timestamp` | read |
| `welcomes` | `guildId`, `channelId`, `message`, `image` (bool) | read, upsert |
| `prefixes` | `guildId`, `prefix` (1-5 chars) | read, upsert |
| `dashboard_sessions` | session store (connect-mongo) | dashboard only |

The bot applies `guildsettings` and `prefixes` changes live through a change stream. `welcomes` is read by the bot on each member join.

## Roles

- `admin`: `OWNER_ID`, the guild owner, or a member whose roles grant Administrator or Manage Server.
- `mod`: a member with a role listed in `guildsettings.MOD_ROLES`. The stored value is treated as untrusted: only an array of snowflakes counts, and the guild ID (`@everyone`) never matches.
- Anyone else (role `null`): the session is kept; `GET /api/me` answers 200 with `role: null` (plus `user`, `csrfToken`, `guild`) so the frontend shows a "no access" screen with a logout button; every other `/api` route answers 403 `no_access`. `POST /auth/logout` works as usual.
- Computed server-side on every request from the member's roles (bot-token REST), cached 60 s per user for reads. Write routes (`PATCH /api/settings`, `PUT /api/prefix`, `PUT /api/welcome`) recompute without any cache, so a demotion applies to writes immediately.

## Auth

- `GET /auth/login` → redirect to Discord authorize (scope `identify` only, `state` + PKCE S256, no `prompt` parameter: Discord shows consent on the first login and skips it afterwards). `state` and the PKCE verifier are kept in a 10-minute HttpOnly, SameSite=Lax cookie sealed with AES-256-GCM (`__Host-calzbot.oauth` on https, else `calzbot.oauth`); no session is created. Each state is single-use (cookie cleared on the callback, state remembered server-side until it expires).
- `GET /auth/callback` → verify state, exchange code, fetch `/users/@me`, revoke the user's access token (never stored), regenerate the session (new session ID and new CSRF token), redirect to `/`. There is no return/`next` parameter. On failure redirect to `/?error=<code>` where `code` is one of `access_denied`, `state`, `oauth`, `unavailable`, `server`; the SPA maps these through a fixed table (own keys only) and shows a generic message for any other value.
- `POST /auth/logout` (CSRF) → destroy session, 204.
- Session cookie: `HttpOnly`, `Secure` when `PUBLIC_URL` is https (then named `__Host-calzbot.sid`, else `calzbot.sid`), `SameSite=Lax`, 8 h absolute, 30 min idle (rolling).

## API (JSON, all under `/api`, all require a session unless noted)

Every write requires header `X-CSRF-Token` equal to the session's token. Errors: `{ "error": { "code": string, "message": string } }` with 400/401/403/404/409/413/429/500/503; `message` is always Spanish and safe to show as-is. IDs are strings (snowflakes).

| Method and path | Role | Response / body |
| --- | --- | --- |
| `GET /api/me` | any logged-in user, including role `null` (401 if no session) | `{ user: { id, username, globalName, avatarUrl }, role: 'admin'\|'mod'\|null, csrfToken, guild: { id, name, iconUrl } }`. `csrfToken` is always present, also with `role: null`, so the "no access" screen can call `POST /auth/logout`. |
| `GET /api/overview` | mod | `{ bot: { online: bool, lastSeen, startedAt, ping, version, memberCount }, counts: { activeJails, tempBans, warns7d, openTickets }, recent: Activity[] (last 5) }`. `online` = `lastSeen` within 90 s. |
| `GET /api/guild/meta` | mod | `{ channels: [{ id, name, type: 'text'\|'voice'\|'category'\|'announcement'\|'forum'\|'other', parentId, position }], roles: [{ id, name, color, position, managed }] }` (cached 60 s) |
| `GET /api/settings` | mod | `{ settings: { LOG_CHANNEL_ID, AUDITORY_CHANNEL_ID, REPORT_CHANNEL_ID, JAIL_ROLE_ID, TICKETS_CATEGORY_ID, videosChannel, youtubeChannelId, MOD_ROLES }, prefix: string\|null, defaultPrefix: string, welcome: { channelId, message, image } \| null, updatedAt, updatedBy }`. `prefix` null means the bot uses `defaultPrefix`. |
| `PATCH /api/settings` | admin | body: any subset of the settings keys. Channel keys must be text/announcement channels of the guild (`TICKETS_CATEGORY_ID` a category), role keys existing non-managed roles that are not `@everyone`, `youtubeChannelId` `^UC[\w-]{22}$`, `MOD_ROLES` max 25 (`[]` empties it). `null` clears a key, allowed only for `REPORT_CHANNEL_ID`, `TICKETS_CATEGORY_ID`, `videosChannel`, `youtubeChannelId`; `LOG_CHANNEL_ID`, `AUDITORY_CHANNEL_ID`, `JAIL_ROLE_ID` must be set (null is 400). An ID not found in the cached guild channels/roles triggers one uncached refetch before 400. 409 `settings_not_initialized` if the bot has not created the document yet. Returns the `GET /api/settings` shape. |
| `PUT /api/prefix` | admin | `{ prefix }` 1-5 chars, no whitespace. Returns `{ prefix }`. |
| `PUT /api/welcome` | admin | `{ channelId, message (1-1500 chars), image: bool }`. Returns the welcome object. |
| `GET /api/moderation/jails` | mod | `{ items: [{ userId, user: UserLite\|null, razon, liberacion, timesJailed }] }` active only, soonest release first |
| `GET /api/moderation/tempbans` | mod | `{ items: [{ userId, user: UserLite\|null, reason, moderatorId, expiresAt }] }` |
| `GET /api/moderation/warns?userId=&cursor=` (both optional; empty means absent; `userId` a snowflake, `cursor` a 24-hex `nextCursor`) | mod | `{ items: [{ id, userId, user: UserLite\|null, reason, moderatorId, moderator: UserLite\|null, timestamp }], nextCursor }` newest first, 25 per page |
| `GET /api/activity?cursor=` | mod | `{ items: Activity[], nextCursor }` newest first, 25 per page |

`UserLite` = `{ id, username, globalName, avatarUrl }` (bot-token REST, cached 10 min, null if unknown).
`Activity` = `{ id, key, oldValue, newValue, actorId, actor: UserLite\|null, source, createdAt }`.

Every successful write inserts one `settingschanges` document per changed key (`source: 'dashboard'`; prefix and welcome use keys `prefix` and `welcome`) and posts a short embed to the log channel through bot-token REST (failures ignored).

## Security baseline

helmet with a strict CSP (`default-src 'self'`, images also from `https://cdn.discordapp.com`, no inline scripts, no inline styles: `style-src 'self'` plus only the hash of the empty string, for framer-motion's `popLayout` style element filled through CSSOM; `style=""` attributes and `<style>` with content are blocked, so the frontend must not rely on them), HSTS only when `PUBLIC_URL` is https, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`; zod validation on every body and query; rate limits: `/auth/*` 10/min/IP, `/auth/callback` 60/min for the whole process, writes 30/min/user, reads 120/min/user; bot-token REST calls share a process-wide budget of 20/s (burst 20, a request that cannot get a slot within 5 s fails with 503 or a `null` UserLite) and a global 429 from Discord pauses them all; production builds have no source maps; JSON body limit 16 kB; generic 500 messages, details only in server logs; no secrets or tokens ever sent to the browser.
