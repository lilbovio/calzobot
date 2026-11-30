/**
 * @file Security regression tests for the dashboard backend (run with `npm test` in dashboard/).
 *
 * Starts the real Express app (createApp() from server/index.js) on a random local port and checks OAuth,
 * CSRF, security headers, role computation, input validation and the REST rate budget. Discord REST is answered by
 * a stub installed on globalThis.fetch, and the Mongoose models are replaced by in-memory stubs, so no network,
 * Discord account or MongoDB server is needed. Every check prints ok/FAIL; the process exits 1 if any check fails.
 */
const DASH = new URL('../', import.meta.url).href;
const G = '100000000000000001', OWNER = '100000000000000002', ADMIN = '100000000000000003', NOBODY = '100000000000000004';
/* Set before the server modules are imported (they validate env at load). dotenv never overrides these, so a
   developer's local dashboard/.env cannot change the results. */
Object.assign(process.env, {
    SERVER_PORT: '3999', PUBLIC_URL: 'http://localhost', MONGO_URI: 'mongodb://127.0.0.1:1/x',
    DISCORD_CLIENT_ID: '100000000000000009', DISCORD_CLIENT_SECRET: 's', DISCORD_BOT_TOKEN: 'TOKEN',
    GUILD_ID: G, OWNER_ID: OWNER, SESSION_SECRET: 'x'.repeat(40), TRUST_PROXY: '1', DEFAULT_PREFIX: 'c!'
});
const { createRequire } = await import('node:module');
const req = createRequire(DASH + 'package.json');
const session = req('express-session');
const mongoose = (await import(DASH + 'node_modules/mongoose/index.js')).default;

const state = {
    loginUser: ADMIN,
    memberRoles: { [ADMIN]: ['200000000000000001'], [NOBODY]: [] },
    channels: [{ id: '300000000000000001', type: 0, name: 'log' }, { id: '300000000000000002', type: 4, name: 'cat' }],
    pendingChannel: { id: '300000000000000003', type: 0, name: 'new' },
    channelFetches: 0,
    settings: { guildId: G, LOG_CHANNEL_ID: '300000000000000001', REPORT_CHANNEL_ID: '300000000000000001', MOD_ROLES: [] },
    discordCalls: []
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://discord.com')) return realFetch(url, init);
    state.discordCalls.push(u);
    const path = u.replace('https://discord.com/api/v10', '');
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/oauth2/token') return json({ access_token: 'AT' });
    if (path === '/oauth2/token/revoke') { state.revoked = (state.revoked ?? 0) + 1; return json({}); }
    if (path === '/users/@me') return json({ id: state.loginUser, username: 'u', global_name: null, avatar: null });
    if (path === `/guilds/${G}`) return json({ id: G, name: 'Guild', icon: null, owner_id: OWNER });
    if (path === `/guilds/${G}/roles`) return json([{ id: G, permissions: '0' }, { id: '200000000000000001', permissions: String(0x20), managed: false, name: 'adm' }]);
    if (path === `/guilds/${G}/channels`) {
        state.channelFetches += 1;
        const list = [...state.channels];
        if (state.channelFetches >= 2) list.push(state.pendingChannel);
        return json(list);
    }
    const m = path.match(/^\/guilds\/\d+\/members\/(\d+)$/);
    if (m) return state.memberRoles[m[1]] ? json({ roles: state.memberRoles[m[1]] }) : json({}, 404);
    if (path.startsWith('/users/')) return json({ id: path.slice(7), username: 'x', avatar: null });
    if (path.includes('/messages')) return new Response(null, { status: 204 });
    return json({}, 404);
};

const db = await import(DASH + 'server/db.js');
Object.defineProperty(mongoose.connection, 'readyState', { get: () => 1 });
const q = (val) => { const p = { lean: async () => val, sort: () => p, limit: () => p }; return p; };
db.GuildSettings.findOne = () => q(state.settings);
db.GuildSettings.findOneAndUpdate = (f, u) => { Object.assign(state.settings, u.$set); return q(state.settings); };
db.Prefix.findOne = () => q(null);
db.Welcome.findOne = () => q(null);
db.SettingsChange.insertMany = async () => [];
db.Warn.find = (filter) => { state.lastWarnFilter = filter; return q([]); };

const { createApp } = await import(DASH + 'server/index.js');
const store = new session.MemoryStore();
const app = createApp({ sessionStore: store });
const sessionCount = () => Object.keys(store.sessions).length;
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const B = `http://127.0.0.1:${server.address().port}`;

let fails = 0;
const check = (name, cond, extra = '') => { if (!cond) fails += 1; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name} ${cond ? '' : extra}`); };
/* Each /auth call gets its own X-Forwarded-For (trust proxy 1), so the 10/min/IP auth limit does not interfere. */
let ipCounter = 0;
const call = async (path, { method = 'GET', cookie, body, csrf, headers = {} } = {}) => {
    ipCounter += 1;
    const res = await realFetch(B + path, {
        method, redirect: 'manual',
        headers: { 'x-forwarded-for': `10.0.${ipCounter >> 8 & 255}.${ipCounter & 255}`, ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const setCookies = res.headers.getSetCookie();
    const live = setCookies.filter((c) => !/Expires=Thu, 01 Jan 1970/i.test(c)).map((c) => c.split(';')[0]);
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, location: res.headers.get('location'), cookie: live.length ? live.join('; ') : null, setCookies, headers: res.headers, data };
};

async function login(user) {
    state.loginUser = user;
    const a = await call('/auth/login');
    const loc = new URL(a.location);
    const st = loc.searchParams.get('state');
    const b = await call(`/auth/callback?state=${encodeURIComponent(st)}&code=abc`, { cookie: a.cookie });
    return { a, loc, st, b };
}

/* OAuth */
const a = await call('/auth/login');
const loc = new URL(a.location);
check('login redirects to discord', loc.host === 'discord.com' && loc.searchParams.get('code_challenge_method') === 'S256');
check('no prompt param', !loc.searchParams.has('prompt'));
check('scope identify only', loc.searchParams.get('scope') === 'identify', loc.searchParams.get('scope'));
check('login creates no session', sessionCount() === 0 && /^calzbot\.oauth=/.test(a.cookie ?? ''), `${sessionCount()} ${a.cookie}`);
check('state cookie HttpOnly Lax', /HttpOnly/i.test(a.setCookies[0]) && /SameSite=Lax/i.test(a.setCookies[0]));
check('redirect_uri fixed from env', loc.searchParams.get('redirect_uri') === 'http://localhost/auth/callback');
const forged = await call(`/auth/callback?state=${loc.searchParams.get('state')}&code=abc`, { cookie: 'calzbot.oauth=' + 'A'.repeat(80) });
check('forged state cookie -> /?error=state', forged.location === '/?error=state');
const noCookie = await call(`/auth/callback?state=${loc.searchParams.get('state')}&code=abc`);
check('no state cookie -> /?error=state', noCookie.location === '/?error=state');
const reflect = await call('/auth/callback?error=%3Cscript%3E');
check('?error= never reflected', reflect.location === '/?error=oauth', reflect.location);
const wrong = await call('/auth/callback?state=nope&code=abc', { cookie: a.cookie });
check('callback clears state cookie', wrong.setCookies.some((c) => /^calzbot\.oauth=;/.test(c)));
check('bad state -> /?error=state', wrong.location === '/?error=state', JSON.stringify(wrong));
const replay = await call(`/auth/callback?state=${loc.searchParams.get('state')}&code=abc`, { cookie: a.cookie });
check('state single-use after failed attempt', replay.location === '/?error=state', JSON.stringify(replay));

const L = await login(ADMIN);
check('callback -> /', L.b.location === '/', JSON.stringify(L.b));
check('session cookie set on callback', /^calzbot\.sid=/.test(L.b.cookie ?? ''), L.b.cookie);
check('access token revoked, not stored', state.revoked >= 1 && !JSON.stringify(store.sessions).includes('AT"') && !JSON.stringify(store.sessions).includes('codeVerifier'));
const a2 = await call('/auth/login');
const st2 = new URL(a2.location).searchParams.get('state');
const weird = await call(`/auth/callback?state=${st2}&code=${encodeURIComponent('a/../b')}`, { cookie: a2.cookie });
check('malformed code rejected before Discord', weird.location === '/?error=oauth');
const pre = await call('/api/me', { cookie: 'calzbot.sid=s%3Afake.sig' });
check('fixated/forged sid 401', pre.status === 401);
const replay2 = await call(`/auth/callback?state=${L.st}&code=abc`, { cookie: `${L.a.cookie}; ${L.b.cookie}` });
check('state single-use after success', replay2.location === '/?error=state');
const sidBefore = L.b.cookie;
const L2 = await login(ADMIN);
const oldMe = await call('/api/me', { cookie: sidBefore });
check('re-login with existing session regenerates sid', L2.b.cookie !== sidBefore);
check('previous sid still valid only for its own session', oldMe.status === 200);
const cookie = L.b.cookie;
const me = await call('/api/me', { cookie });
check('/api/me admin', me.status === 200 && me.data.role === 'admin' && me.data.csrfToken && me.data.user.id === ADMIN && me.data.guild.name === 'Guild', JSON.stringify(me.data));
const csrf = me.data.csrfToken;

/* CSRF */
check('PATCH no csrf 403', (await call('/api/settings', { method: 'PATCH', cookie, body: { REPORT_CHANNEL_ID: null } })).status === 403);
check('PATCH short csrf 403', (await call('/api/settings', { method: 'PATCH', cookie, csrf: 'abc', body: { REPORT_CHANNEL_ID: null } })).status === 403);
check('PATCH same-length wrong csrf 403', (await call('/api/settings', { method: 'PATCH', cookie, csrf: 'A'.repeat(csrf.length), body: { REPORT_CHANNEL_ID: null } })).status === 403);
check('logout no csrf 403', (await call('/auth/logout', { method: 'POST', cookie })).status === 403);

/* Headers */
const hdr = (await call('/')).headers;
const csp = hdr.get('content-security-policy') ?? '';
check('CSP has no unsafe-inline', !csp.includes('unsafe-inline') && /style-src 'self' 'sha256-47DEQ/.test(csp), csp);
check('CSP script-src self only', /script-src 'self'(;|$)/.test(csp));
check('no HSTS on http', !hdr.get('strict-transport-security'));
check('X-Powered-By hidden', !hdr.get('x-powered-by'));
const mapFile = await call('/assets/index.js.map');
check('no source maps served', mapFile.status === 404 || (typeof mapFile.data === 'string' && !mapFile.data.includes('"mappings"')));
check('/api no-store', (await call('/api/me', { cookie })).headers.get('cache-control') === 'no-store');

/* MOD_ROLES hardening */
const roles = await import(DASH + 'server/roles.js');
check('modRoleSet ignores string', roles.modRoleSet('200000000000000001x').size === 0);
check('modRoleSet drops @everyone', !roles.modRoleSet([G, '200000000000000005']).has(G) && roles.modRoleSet([G, '200000000000000005']).has('200000000000000005'));
check('modRoleSet drops non-snowflakes', roles.modRoleSet([{ $ne: null }, 5, 'abc']).size === 0);
const savedMods = state.settings.MOD_ROLES;
state.memberRoles[NOBODY] = [G, '200000000000000005'];
state.settings.MOD_ROLES = [G];
check('MOD_ROLES=[guildId] grants nothing', (await roles.computeRole(NOBODY, { fresh: true })) === null);
state.settings.MOD_ROLES = 'x200000000000000005x';
check('MOD_ROLES string substring grants nothing', (await roles.computeRole(NOBODY, { fresh: true })) === null);
state.settings.MOD_ROLES = ['200000000000000005'];
check('MOD_ROLES real role -> mod', (await roles.computeRole(NOBODY, { fresh: true })) === 'mod');
state.settings.MOD_ROLES = savedMods;
state.memberRoles[NOBODY] = [];
await roles.computeRole(NOBODY, { fresh: true });

/* Settings validation */
const s1 = await call('/api/settings', { cookie });
check('GET settings defaultPrefix', s1.status === 200 && s1.data.defaultPrefix === 'c!' && s1.data.prefix === null && 'MOD_ROLES' in s1.data.settings, JSON.stringify(s1.data));
let r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { LOG_CHANNEL_ID: null } });
check('LOG_CHANNEL_ID null rejected', r.status === 400, JSON.stringify(r.data));
console.log('     msg:', r.data.error?.message);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { JAIL_ROLE_ID: null } });
check('JAIL_ROLE_ID null rejected', r.status === 400);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { REPORT_CHANNEL_ID: null, youtubeChannelId: null } });
check('REPORT null accepted', r.status === 200 && r.data.settings.REPORT_CHANNEL_ID === null, JSON.stringify(r.data));
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { foo: 1 } });
check('unknown key rejected', r.status === 400); console.log('     msg:', r.data.error?.message);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { MOD_ROLES: 'x' } });
check('wrong type rejected (spanish)', r.status === 400); console.log('     msg:', r.data.error?.message);
const before = state.channelFetches;
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { videosChannel: '300000000000000003' } });
check('cache miss refetches then accepts', r.status === 200 && state.channelFetches === before + 2 && r.data.settings.videosChannel === '300000000000000003', `${r.status} ${JSON.stringify(r.data)} fetches=${state.channelFetches - before}`);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { videosChannel: '399999999999999999' } });
check('unknown channel 400', r.status === 400 && r.data.error.code === 'invalid_channel');
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { TICKETS_CATEGORY_ID: '300000000000000001' } });
check('text channel as category 400', r.status === 400);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { MOD_ROLES: [G] } });
check('PATCH MOD_ROLES @everyone 400', r.status === 400 && r.data.error.code === 'invalid_role', JSON.stringify(r.data));
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { MOD_ROLES: [{ $gt: '' }] } });
check('PATCH operator object 400', r.status === 400);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: JSON.parse('{"__proto__":{"x":1}}') });
check('PATCH __proto__ 400', r.status === 400);
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, headers: { 'content-type': 'text/plain' } });
check('PATCH text/plain body 400', r.status === 400);
r = await call('/api/welcome', { method: 'PUT', cookie, csrf, body: { channelId: '300000000000000001', message: 'hola {usuario}', image: true, guildId: 'x' } });
check('PUT welcome extra key 400', r.status === 400);

/* Query validation */
r = await call('/api/moderation/warns?userId=abc', { cookie });
check('warns bad userId 400', r.status === 400);
r = await call('/api/moderation/warns?cursor[$gt]=a', { cookie });
check('warns nested cursor 400', r.status === 400, JSON.stringify(r.data));
r = await call('/api/moderation/warns?userId=&cursor=', { cookie });
check('warns empty params ok', r.status === 200 && JSON.stringify(state.lastWarnFilter) === JSON.stringify({ guildId: G }), JSON.stringify(r.data));
r = await call('/api/moderation/warns?extra=1', { cookie });
check('warns extra param 400', r.status === 400);
r = await call('/api/activity?cursor=zzz', { cookie });
check('activity bad cursor 400', r.status === 400);

/* Demotion */
state.memberRoles[ADMIN] = [];
r = await call('/api/settings', { method: 'PATCH', cookie, csrf, body: { REPORT_CHANNEL_ID: null } });
check('demoted admin write -> 403 no_access (fresh)', r.status === 403 && r.data.error.code === 'no_access', JSON.stringify(r.data));
r = await call('/api/me', { cookie });
check('/api/me role null after demotion, csrf present', r.status === 200 && r.data.role === null && r.data.csrfToken === csrf && r.data.user && r.data.guild, JSON.stringify(r.data));
r = await call('/api/overview', { cookie });
check('no-role read 403 no_access', r.status === 403 && r.data.error.code === 'no_access');
r = await call('/auth/logout', { method: 'POST', cookie, csrf });
check('logout 204', r.status === 204);
check('after logout 401', (await call('/api/me', { cookie })).status === 401);

/* Process-wide REST bucket: 20 burst + 20/s */
await new Promise((r) => setTimeout(r, 1100));
const { lookupUsers } = await import(DASH + 'server/serialize.js');
const ids = Array.from({ length: 60 }, (_, i) => String(500000000000000000n + BigInt(i)));
const t0 = Date.now();
const callsBefore = state.discordCalls.length;
const looked = await lookupUsers(ids);
const dt = Date.now() - t0;
check('REST bucket paces 60 lookups (~2 s)', dt >= 1700 && dt < 4500 && looked.size === 60 && state.discordCalls.length - callsBefore === 60, `${dt} ms`);
console.log(`     60 lookups took ${dt} ms`);

/* Auth limiter still applies per IP */
let last;
for (let i = 0; i < 11; i += 1) last = await call('/auth/login', { headers: { 'x-forwarded-for': '10.9.9.9' } });
check('auth limiter 429 after 10/min/IP', last.status === 429);

console.log(fails ? `${fails} FAILED` : 'ALL OK');
server.close();
process.exit(fails ? 1 : 0);
