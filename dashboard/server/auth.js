/**
 * @file OAuth2 login with Discord (authorization code + PKCE S256 + state), logout, and the /auth router.
 * No `prompt` parameter: Discord shows the consent screen on the first login and skips it afterwards. Scope is
 * `identify` only: the role is computed with the bot token, so the user's token is needed just to learn who they are.
 * The pending state and PKCE verifier travel in a short-lived HttpOnly cookie sealed with AES-256-GCM (key derived from
 * SESSION_SECRET), so GET /auth/login never creates a session document. Each state is single-use: the cookie is
 * cleared on the callback and the state is remembered in memory until it expires. The user's access token is used
 * once to read /users/@me and is then revoked; it is never stored. Login regenerates the session (fixation protection,
 * new CSRF token). Failures redirect to /?error=<code> with a fixed set of codes (see CALLBACK_ERRORS).
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { config } from './env.js';
import { exchangeCode, fetchCurrentUser, revokeToken, toUserLite } from './discord.js';
import { logServerError } from './errors.js';
import {
    SESSION_COOKIE_NAME, authLimiter, callbackCeiling, newCsrfToken, requireCsrf, sessionCookieOptions
} from './security.js';

const DISCORD_AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const OAUTH_STATE_MAX_AGE_MS = 10 * 60 * 1000;
const OAUTH_SCOPES = 'identify';
const STATE_COOKIE_NAME = sessionCookieOptions().secure ? '__Host-calzbot.oauth' : 'calzbot.oauth';
const STATE_KEY = Buffer.from(hkdfSync('sha256', config.SESSION_SECRET, '', 'calzbot-dashboard oauth state v1', 32));
const USED_STATES_MAX = 10000;
/** Authorization codes from Discord are short URL-safe strings; anything else is rejected before calling Discord. */
const CODE_FORMAT = /^[\w-]{1,256}$/;

/**
 * Every value the callback may put in /?error=. The SPA must map these through a fixed table and show a generic
 * message for anything else; the parameter is never echoed from Discord or user input.
 */
export const CALLBACK_ERRORS = Object.freeze(['access_denied', 'oauth', 'state', 'unavailable', 'server']);

/** States already consumed, with their expiry time (single-use without a server-side session). */
const usedStates = new Map();

/**
 * Compares two strings in constant time.
 * @param {string} a - First value.
 * @param {string} b - Second value.
 * @returns {boolean} True when equal.
 */
function safeEqual(a, b) {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Builds the redirect URI registered in the Discord application.
 * @returns {string} `${PUBLIC_URL}/auth/callback`.
 */
function redirectUri() {
    return `${config.PUBLIC_URL}/auth/callback`;
}

/**
 * Options for the pending-state cookie: HttpOnly, SameSite=Lax (sent on the top-level redirect back from Discord),
 * Path=/ (required by the __Host- prefix), Secure on https.
 * @returns {import('express').CookieOptions} Cookie options.
 */
function stateCookieOptions() {
    return { ...sessionCookieOptions(), maxAge: OAUTH_STATE_MAX_AGE_MS };
}

/**
 * Encrypts and authenticates the pending OAuth data.
 * @param {{state: string, codeVerifier: string, issuedAt: number}} pending - Data to seal.
 * @returns {string} base64url(iv | tag | ciphertext).
 */
function sealPending(pending) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', STATE_KEY, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(pending), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

/**
 * Decrypts the pending OAuth data from the cookie value.
 * @param {string|undefined} sealed - Cookie value.
 * @returns {{state: string, codeVerifier: string, issuedAt: number}|null} Data, or null when missing, forged or malformed.
 */
function openPending(sealed) {
    if (typeof sealed !== 'string' || sealed.length > 512 || !/^[\w-]+$/.test(sealed)) return null;
    try {
        const raw = Buffer.from(sealed, 'base64url');
        if (raw.length < 29) return null;
        const decipher = createDecipheriv('aes-256-gcm', STATE_KEY, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        const data = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
        if (typeof data?.state !== 'string' || typeof data.codeVerifier !== 'string' || typeof data.issuedAt !== 'number') return null;
        return data;
    } catch {
        return null;
    }
}

/**
 * Reads one cookie from the Cookie header (no cookie-parser dependency).
 * @param {import('express').Request} req - Request.
 * @param {string} name - Cookie name.
 * @returns {string|undefined} Raw value.
 */
function readCookie(req, name) {
    for (const part of String(req.headers.cookie ?? '').split(';')) {
        const index = part.indexOf('=');
        if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
    }
    return undefined;
}

/**
 * Marks a state as consumed. Returns false when it was already used (replay).
 * @param {string} state - State value.
 * @param {number} expiresAt - When the state stops being valid anyway.
 * @returns {boolean} True on first use.
 */
function consumeState(state, expiresAt) {
    const now = Date.now();
    for (const [key, expiry] of usedStates) {
        if (expiry > now && usedStates.size < USED_STATES_MAX) break;
        usedStates.delete(key);
    }
    if (usedStates.has(state)) return false;
    usedStates.set(state, expiresAt);
    return true;
}

/**
 * GET /auth/login: puts the sealed state and PKCE verifier in a short-lived cookie and redirects to Discord.
 * No session is created here.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @returns {void}
 */
function login(req, res) {
    const state = randomBytes(32).toString('base64url');
    const codeVerifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');

    res.cookie(STATE_COOKIE_NAME, sealPending({ state, codeVerifier, issuedAt: Date.now() }), stateCookieOptions());
    const url = new URL(DISCORD_AUTHORIZE_URL);
    url.search = new URLSearchParams({
        client_id: config.DISCORD_CLIENT_ID,
        redirect_uri: redirectUri(),
        response_type: 'code',
        scope: OAUTH_SCOPES,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256'
    }).toString();
    res.redirect(302, url.toString());
}

/**
 * Validates the OAuth callback, exchanges the code, reads the user and regenerates the session.
 * The role is not computed here: every /api request computes it.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @returns {Promise<void>} Resolves after the response is sent.
 */
async function callback(req, res) {
    const pending = openPending(readCookie(req, STATE_COOKIE_NAME));
    /* Single use: the cookie is cleared on every callback, whatever the outcome. */
    res.clearCookie(STATE_COOKIE_NAME, sessionCookieOptions());
    /**
     * Redirects to the SPA with one of CALLBACK_ERRORS.
     * @param {string} code - Error code.
     * @returns {void}
     */
    const fail = (code) => {
        res.redirect(302, `/?error=${CALLBACK_ERRORS.includes(code) ? code : 'oauth'}`);
    };

    if (typeof req.query.error === 'string') {
        fail(req.query.error === 'access_denied' ? 'access_denied' : 'oauth');
        return;
    }

    const expiresAt = (pending?.issuedAt ?? 0) + OAUTH_STATE_MAX_AGE_MS;
    /* The state is consumed by any callback that presents its cookie, even one that fails, like the cookie itself. */
    const validState = pending
        && Date.now() <= expiresAt
        && consumeState(pending.state, expiresAt)
        && typeof req.query.state === 'string'
        && safeEqual(req.query.state, pending.state);
    if (!validState) {
        fail('state');
        return;
    }
    if (typeof req.query.code !== 'string' || !CODE_FORMAT.test(req.query.code)) {
        fail('oauth');
        return;
    }

    try {
        const accessToken = await exchangeCode({
            code: req.query.code,
            redirectUri: redirectUri(),
            codeVerifier: pending.codeVerifier
        });
        let discordUser;
        try {
            discordUser = await fetchCurrentUser(accessToken);
        } finally {
            revokeToken(accessToken);
        }
        const user = toUserLite(discordUser);

        req.session.regenerate((regenerateError) => {
            if (regenerateError) {
                logServerError(req.requestId, regenerateError);
                fail('server');
                return;
            }
            req.session.user = user;
            req.session.loginAt = Date.now();
            req.session.csrfToken = newCsrfToken();
            req.session.save((saveError) => {
                if (saveError) {
                    logServerError(req.requestId, saveError);
                    fail('server');
                    return;
                }
                res.redirect(302, '/');
            });
        });
    } catch (err) {
        logServerError(req.requestId, err);
        fail(err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.status >= 500 ? 'unavailable' : 'oauth');
    }
}

/**
 * Builds the /auth router: login, callback (GET) and logout (POST, CSRF protected).
 * @returns {import('express').Router} Router mounted at /auth.
 */
export function authRouter() {
    const router = express.Router();
    router.use(authLimiter);
    router.get('/login', login);
    router.get('/callback', callbackCeiling, (req, res, next) => {
        callback(req, res).catch(next);
    });
    router.post('/logout', requireCsrf, (req, res, next) => {
        req.session.destroy((err) => {
            if (err) {
                next(err);
                return;
            }
            res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions());
            res.status(204).end();
        });
    });
    return router;
}
