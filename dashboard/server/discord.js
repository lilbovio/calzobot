/**
 * @file Discord REST helpers using the bot token (server-side only) with small in-memory TTL caches.
 * Errors never include the token. A 429 is retried once after retry_after when the wait is short (bounded).
 * Caches are bounded in size. Every ID interpolated into a REST path is checked to be a snowflake first.
 * Every bot-token request takes a slot from a process-wide token bucket (BUCKET_RATE_PER_S), and a global 429 pauses
 * all of them, so the dashboard can never use more than a fraction of the bot's global REST limit (50 requests/s).
 */
import { config } from './env.js';

const API = 'https://discord.com/api/v10';
const USER_AGENT = 'calzobot-dashboard (https://calzobot-dashboard.apps.bot-hosting.cloud, 1.0)';
const GUILD_TTL_MS = 60000;
const USER_TTL_MS = 600000;
const MEMBER_TTL_MS = 60000;
const MAX_RETRY_AFTER_MS = 5000;
const REQUEST_TIMEOUT_MS = 10000;
const CACHE_MAX_ENTRIES = 2000;
const SNOWFLAKE = /^\d{17,20}$/;
/** Bot-token requests per second allowed for the whole dashboard process, and the burst size. */
const BUCKET_RATE_PER_S = 20;
const BUCKET_CAPACITY = 20;
/** Longest wait for a bucket slot before the request fails with a local 429 (callers map it to 503 or null). */
const MAX_SLOT_WAIT_MS = 5000;

/** Discord channel type numbers mapped to the names used by the contract. */
const CHANNEL_TYPES = { 0: 'text', 2: 'voice', 4: 'category', 5: 'announcement', 15: 'forum' };

/** Error raised when Discord answers with an unexpected status. Carries no token. */
export class DiscordApiError extends Error {
    /**
     * @param {number} status - HTTP status returned by Discord.
     * @param {string} path - API path (contains IDs only, never the token).
     * @param {number} [code] - Discord JSON error code from the response body (for example 50007), when present.
     */
    constructor(status, path, code) {
        super(`Discord respondió con estado ${status}${code ? ` (código ${code})` : ''} al consultar ${path}`);
        this.name = 'DiscordApiError';
        this.status = status;
        this.code = code;
    }
}

/**
 * Whether a value is a Discord snowflake (17-20 digits).
 * @param {unknown} value - Candidate ID.
 * @returns {boolean} True for a snowflake string.
 */
export function isSnowflake(value) {
    return typeof value === 'string' && SNOWFLAKE.test(value);
}

/**
 * Small Map-based cache with per-entry expiry and a maximum number of entries (oldest inserted entry is evicted
 * first). Values are stored even when null (for example unknown users).
 */
class TtlCache {
    /**
     * Creates an empty cache.
     * @param {number} maxEntries - Maximum number of entries kept at once.
     */
    constructor(maxEntries) {
        /** @type {Map<string, {value: unknown, expires: number}>} */
        this.entries = new Map();
        this.maxEntries = maxEntries;
    }

    /**
     * Returns a cached value when it has not expired.
     * @param {string} key - Cache key.
     * @returns {{value: unknown}|undefined} Wrapper with the value, or undefined when missing or expired.
     */
    get(key) {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (entry.expires < Date.now()) {
            this.entries.delete(key);
            return undefined;
        }
        return { value: entry.value };
    }

    /**
     * Stores a value for ttlMs milliseconds.
     * @param {string} key - Cache key.
     * @param {unknown} value - Value to store.
     * @param {number} ttlMs - Time to live in milliseconds.
     * @returns {void}
     */
    set(key, value, ttlMs) {
        this.entries.delete(key);
        while (this.entries.size >= this.maxEntries) {
            this.entries.delete(this.entries.keys().next().value);
        }
        this.entries.set(key, { value, expires: Date.now() + ttlMs });
    }
}

const cache = new TtlCache(CACHE_MAX_ENTRIES);

const bucket = { tokens: BUCKET_CAPACITY, refilledAt: Date.now(), blockedUntil: 0 };

/**
 * Waits for the given number of milliseconds.
 * @param {number} ms - Delay in milliseconds.
 * @returns {Promise<void>} Resolves after the delay.
 */
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Waits for a slot in the process-wide bucket. Fails fast when the wait would exceed MAX_SLOT_WAIT_MS.
 * @returns {Promise<void>} Resolves when a slot was taken.
 * @throws {DiscordApiError} 429 (local) when no slot is available in time.
 */
async function takeSlot() {
    const deadline = Date.now() + MAX_SLOT_WAIT_MS;
    for (;;) {
        const now = Date.now();
        bucket.tokens = Math.min(BUCKET_CAPACITY, bucket.tokens + ((now - bucket.refilledAt) * BUCKET_RATE_PER_S) / 1000);
        bucket.refilledAt = now;
        if (now >= bucket.blockedUntil && bucket.tokens >= 1) {
            bucket.tokens -= 1;
            return;
        }
        const waitMs = Math.max(bucket.blockedUntil - now, ((1 - bucket.tokens) * 1000) / BUCKET_RATE_PER_S, 5);
        if (now + waitMs > deadline) throw new DiscordApiError(429, '(límite local del panel)');
        await sleep(waitMs);
    }
}

/**
 * Performs a bot-authenticated request against the Discord REST API.
 * A FormData body is sent as multipart/form-data (fetch sets the boundary); any other body is sent as JSON.
 * @param {string} path - Path starting with a slash, relative to /api/v10.
 * @param {{method?: string, body?: unknown, allow404?: boolean, retried?: boolean}} [options] - Request options.
 * @returns {Promise<any|null>} Parsed JSON, or null for 204 and for 404 when allow404 is set.
 * @throws {DiscordApiError} When Discord answers with an error status (after one 429 retry).
 */
async function botRequest(path, { method = 'GET', body, allow404 = false, retried = false } = {}) {
    await takeSlot();
    const isForm = body instanceof FormData;
    const response = await fetch(`${API}${path}`, {
        method,
        headers: {
            Authorization: `Bot ${config.DISCORD_BOT_TOKEN}`,
            'User-Agent': USER_AGENT,
            ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {})
        },
        body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        const bodySeconds = Number(data?.retry_after);
        const headerSeconds = Number(response.headers.get('retry-after'));
        const seconds = Number.isFinite(bodySeconds) ? bodySeconds : Number.isFinite(headerSeconds) ? headerSeconds : 1;
        const waitMs = Math.max(seconds, 0) * 1000;
        if (data?.global === true || response.headers.get('x-ratelimit-global') || response.headers.get('x-ratelimit-scope') === 'shared') {
            bucket.blockedUntil = Math.max(bucket.blockedUntil, Date.now() + waitMs);
        }
        if (retried || waitMs > MAX_RETRY_AFTER_MS) throw new DiscordApiError(429, path.split('?')[0]);
        await sleep(waitMs);
        return botRequest(path, { method, body, allow404, retried: true });
    }
    if (response.status === 404 && allow404) return null;
    if (response.status === 204) return null;
    if (!response.ok) {
        /** Discord's JSON error code (for example 50007 "cannot send messages to this user"); only the number is kept. */
        const data = await response.json().catch(() => null);
        const code = Number.isInteger(data?.code) ? data.code : undefined;
        throw new DiscordApiError(response.status, path.split('?')[0], code);
    }
    return response.json();
}

/**
 * Returns the guild this dashboard manages (name, icon, owner_id). Cached 60 s.
 * @param {{fresh?: boolean}} [options] - fresh bypasses the cache (the new result is cached).
 * @returns {Promise<{id: string, name: string, icon: string|null, owner_id: string}>} Guild object.
 */
export async function getGuild({ fresh = false } = {}) {
    const key = `guild:${config.GUILD_ID}`;
    const hit = fresh ? undefined : cache.get(key);
    if (hit) return hit.value;
    const guild = await botRequest(`/guilds/${config.GUILD_ID}`);
    cache.set(key, guild, GUILD_TTL_MS);
    return guild;
}

/**
 * Returns the raw role list of the managed guild. Cached 60 s.
 * @param {{fresh?: boolean}} [options] - fresh bypasses the cache (the new result is cached).
 * @returns {Promise<Array<{id: string, name: string, color: number, position: number, managed: boolean, permissions: string}>>} Roles.
 */
export async function getGuildRoles({ fresh = false } = {}) {
    const key = `roles:${config.GUILD_ID}`;
    const hit = fresh ? undefined : cache.get(key);
    if (hit) return hit.value;
    const roles = await botRequest(`/guilds/${config.GUILD_ID}/roles`);
    cache.set(key, roles, GUILD_TTL_MS);
    return roles;
}

/**
 * Returns the raw channel list of the managed guild. Cached 60 s.
 * @param {{fresh?: boolean}} [options] - fresh bypasses the cache (the new result is cached).
 * @returns {Promise<Array<object>>} Channel objects as returned by Discord.
 */
export async function getGuildChannels({ fresh = false } = {}) {
    const key = `channels:${config.GUILD_ID}`;
    const hit = fresh ? undefined : cache.get(key);
    if (hit) return hit.value;
    const channels = await botRequest(`/guilds/${config.GUILD_ID}/channels`);
    cache.set(key, channels, GUILD_TTL_MS);
    return channels;
}

/**
 * Returns a guild member, or null when the user is not in the guild. Cached 60 s.
 * @param {string} userId - Discord user ID (anything that is not a snowflake answers null without a request).
 * @param {{fresh?: boolean}} [options] - fresh bypasses the cache (the new result is cached).
 * @returns {Promise<{roles: string[], user?: object}|null>} Member object or null.
 */
export async function getGuildMember(userId, { fresh = false } = {}) {
    if (!isSnowflake(userId)) return null;
    const key = `member:${config.GUILD_ID}:${userId}`;
    const hit = fresh ? undefined : cache.get(key);
    if (hit) return hit.value;
    const member = await botRequest(`/guilds/${config.GUILD_ID}/members/${userId}`, { allow404: true });
    cache.set(key, member, MEMBER_TTL_MS);
    return member;
}

/**
 * Returns a Discord user as a UserLite object (id, username, globalName, avatarUrl), or null when unknown. Cached 10 min.
 * @param {string|null|undefined} userId - Discord user ID.
 * @returns {Promise<{id: string, username: string, globalName: string|null, avatarUrl: string}|null>} User or null.
 */
export async function getUserLite(userId) {
    if (!isSnowflake(userId)) return null;
    const key = `user:${userId}`;
    const hit = cache.get(key);
    if (hit) return hit.value;
    const user = await botRequest(`/users/${userId}`, { allow404: true });
    const lite = user ? toUserLite(user) : null;
    cache.set(key, lite, USER_TTL_MS);
    return lite;
}

/**
 * Converts a Discord user object into the UserLite shape and builds its avatar URL.
 * @param {{id: string, username: string, global_name?: string|null, avatar?: string|null}} user - Discord user.
 * @returns {{id: string, username: string, globalName: string|null, avatarUrl: string}} UserLite.
 */
export function toUserLite(user) {
    return {
        id: user.id,
        username: user.username,
        globalName: user.global_name ?? null,
        avatarUrl: avatarUrl(user.id, user.avatar)
    };
}

/**
 * Builds a user avatar URL, falling back to Discord's default avatar when none is set.
 * @param {string} userId - Discord user ID.
 * @param {string|null|undefined} avatar - Avatar hash.
 * @returns {string} Absolute CDN URL.
 */
export function avatarUrl(userId, avatar) {
    if (avatar && /^(a_)?[a-f\d]{32}$/.test(avatar)) return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.png?size=128`;
    const index = isSnowflake(userId) ? Number((BigInt(userId) >> 22n) % 6n) : 0;
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

/**
 * Returns the guild icon URL, or null when the guild has no icon.
 * @param {{id: string, icon: string|null}} guild - Guild object.
 * @returns {string|null} CDN URL or null.
 */
export function guildIconUrl(guild) {
    return guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128` : null;
}

/**
 * Maps a Discord channel type number to the contract's channel type name.
 * @param {number} type - Discord channel type.
 * @returns {'text'|'voice'|'category'|'announcement'|'forum'|'other'} Contract type name.
 */
export function channelTypeName(type) {
    return CHANNEL_TYPES[type] ?? 'other';
}

/**
 * Posts a message to a channel through the bot. Mentions are disabled. Callers decide whether failures matter.
 * @param {string} channelId - Target channel ID.
 * @param {object} payload - Message payload (content and/or embeds).
 * @returns {Promise<void>} Resolves when Discord accepted the message.
 */
export async function postChannelMessage(channelId, payload) {
    if (!isSnowflake(channelId)) return;
    await botRequest(`/channels/${channelId}/messages`, {
        method: 'POST',
        body: { ...payload, allowed_mentions: { parse: [] } }
    });
}

/**
 * Opens (or reuses on Discord's side) the bot's direct-message channel with a user.
 * @param {string} userId - Recipient user ID (snowflake).
 * @returns {Promise<string>} The DM channel ID.
 * @throws {Error} When the ID is not a snowflake or Discord rejects the request.
 */
export async function createDmChannel(userId) {
    if (!isSnowflake(userId)) throw new Error('El destinatario de la DM no es un ID válido');
    const channel = await botRequest('/users/@me/channels', { method: 'POST', body: { recipient_id: userId } });
    return channel.id;
}

/**
 * Posts a message with one text attachment to a channel through the bot. Mentions are disabled.
 * Sent as multipart/form-data: payload_json carries the message and files[0] carries the attachment.
 * @param {string} channelId - Target channel ID.
 * @param {object} payload - Message payload (content and/or embeds). allowed_mentions is forced to parse nothing.
 * @param {{filename: string, content: string}} file - Attachment name and UTF-8 text content.
 * @returns {Promise<void>} Resolves when Discord accepted the message.
 */
export async function postChannelMessageWithFile(channelId, payload, file) {
    if (!isSnowflake(channelId)) throw new Error('El canal del mensaje no es un ID válido');
    const form = new FormData();
    form.append('payload_json', JSON.stringify({
        ...payload,
        allowed_mentions: { parse: [] },
        attachments: [{ id: 0, filename: file.filename }]
    }));
    form.append('files[0]', new Blob([file.content], { type: 'text/plain; charset=utf-8' }), file.filename);
    await botRequest(`/channels/${channelId}/messages`, { method: 'POST', body: form });
}

/**
 * Exchanges an OAuth2 authorization code for an access token. Used only by the login callback.
 * @param {{code: string, redirectUri: string, codeVerifier: string}} params - Exchange parameters.
 * @returns {Promise<string>} The user's access token.
 * @throws {Error} When Discord rejects the exchange.
 */
export async function exchangeCode({ code, redirectUri, codeVerifier }) {
    const response = await fetch(`${API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
        body: new URLSearchParams({
            client_id: config.DISCORD_CLIENT_ID,
            client_secret: config.DISCORD_CLIENT_SECRET,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            code_verifier: codeVerifier
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`Intercambio de código OAuth rechazado (estado ${response.status})`);
    const data = await response.json();
    if (!data.access_token) throw new Error('Discord no devolvió access_token');
    return data.access_token;
}

/**
 * Revokes a user access token once the login no longer needs it (the dashboard keeps no user tokens).
 * Best effort: failures are ignored because the token also expires on its own.
 * @param {string} accessToken - User access token from exchangeCode().
 * @returns {Promise<void>} Resolves when the attempt finished.
 */
export async function revokeToken(accessToken) {
    try {
        await fetch(`${API}/oauth2/token/revoke`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
            body: new URLSearchParams({
                client_id: config.DISCORD_CLIENT_ID,
                client_secret: config.DISCORD_CLIENT_SECRET,
                token: accessToken,
                token_type_hint: 'access_token'
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch {
        /** Ignored: best effort. */
    }
}

/**
 * Fetches the authenticated user's own profile with their OAuth access token.
 * @param {string} accessToken - User access token from exchangeCode().
 * @returns {Promise<{id: string, username: string, global_name?: string|null, avatar?: string|null}>} Discord user.
 * @throws {Error} When Discord does not answer 200.
 */
export async function fetchCurrentUser(accessToken) {
    const response = await fetch(`${API}/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`No se pudo leer /users/@me (estado ${response.status})`);
    return response.json();
}
