/**
 * @file HTTP security: helmet CSP and headers, rate limiters, session guard, CSRF check, session store and cookie options.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { config } from './env.js';
import { HttpError } from './errors.js';

const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_COLLECTION = 'dashboard_sessions';
const SECURE_COOKIES = config.PUBLIC_URL.startsWith('https://');

/**
 * Session cookie name. With HTTPS the __Host- prefix makes the browser require Secure, Path=/ and no Domain.
 */
export const SESSION_COOKIE_NAME = SECURE_COOKIES ? '__Host-calzbot.sid' : 'calzbot.sid';

/**
 * MongoDB client used only by the session store. It is created unconnected: the driver connects on the first
 * operation and tries again on later operations, so a database that is down at startup does not break sessions
 * for the life of the process (connect-mongo's own mongoUrl option connects once and never retries).
 */
const sessionClient = new mongoose.mongo.MongoClient(config.MONGO_URI, { serverSelectionTimeoutMS: 5000 });

/**
 * Cookie flags shared by the session middleware and logout's clearCookie: HttpOnly, SameSite=Lax, Path=/, and
 * Secure when PUBLIC_URL is https (req.secure is correct behind the proxy because of trust proxy).
 * @returns {{httpOnly: boolean, secure: boolean, sameSite: 'lax', path: string}} Cookie options.
 */
export function sessionCookieOptions() {
    return { httpOnly: true, secure: SECURE_COOKIES, sameSite: 'lax', path: '/' };
}

/**
 * Creates the TTL index of the session collection. Called once MongoDB is reachable; failures are only logged.
 * @returns {Promise<void>} Resolves when the index exists or the attempt failed.
 */
export async function ensureSessionIndex() {
    try {
        await sessionClient.db().collection(SESSION_COLLECTION).createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
    } catch (err) {
        console.warn(`No se pudo crear el índice TTL de sesiones (${err.name}).`);
    }
}

/**
 * Closes the session store's MongoDB client (graceful shutdown).
 * @returns {Promise<void>} Resolves when closed.
 */
export function closeSessionStore() {
    return sessionClient.close();
}

/**
 * CSP hash of the empty string. framer-motion's AnimatePresence mode="popLayout" appends an empty <style> element and
 * fills it through CSSOM insertRule (which CSP does not restrict). Allowing only this hash lets that empty element
 * apply while every <style> element with content and every style="" attribute stays blocked, so 'unsafe-inline'
 * is not needed. React and framer-motion set inline styles through element.style (CSSOM), which CSP allows.
 */
const EMPTY_STYLE_HASH = "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='";

/** Maximum JSON body accepted by the API. */
export const JSON_BODY_LIMIT = '16kb';

/**
 * Helmet middleware with the strict CSP from CONTRACT.md: same-origin everything, Discord CDN images,
 * no inline scripts or styles, no framing, no-referrer, and HSTS only when PUBLIC_URL is https.
 * @returns {import('express').RequestHandler} Middleware.
 */
export function securityHeaders() {
    return helmet({
        contentSecurityPolicy: {
            useDefaults: true,
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", EMPTY_STYLE_HASH],
                imgSrc: ["'self'", 'data:', 'https://cdn.discordapp.com'],
                connectSrc: ["'self'"],
                fontSrc: ["'self'", 'data:'],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                upgradeInsecureRequests: null
            }
        },
        hsts: SECURE_COOKIES ? { maxAge: 31536000, includeSubDomains: true } : false,
        frameguard: { action: 'deny' },
        referrerPolicy: { policy: 'no-referrer' }
    });
}

/**
 * Builds the rate-limit key: the user ID when logged in, otherwise the client IP.
 * @param {import('express').Request} req - Request.
 * @returns {string} Key prefixed by its scope.
 */
function rateKey(req) {
    const userId = req.session?.user?.id;
    return userId ? `user:${userId}` : `ip:${req.ip}`;
}

/**
 * Builds a JSON 429 handler with the standard error shape.
 * @returns {import('express').RequestHandler} Handler.
 */
function tooManyRequests() {
    return (req, res) => {
        res.status(429).json({ error: { code: 'rate_limited', message: 'Demasiadas peticiones. Espera un momento e inténtalo de nuevo.' } });
    };
}

/** Auth routes: 10 requests per minute per IP. */
export const authLimiter = rateLimit({
    windowMs: 60000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `ip:${req.ip}`,
    handler: tooManyRequests()
});

/**
 * Process-wide ceiling for /auth/callback (each call costs a token exchange with Discord). The per-IP limit relies on
 * req.ip, which a client can choose through X-Forwarded-For if it reaches the port without going through the proxy;
 * this ceiling bounds the calls to Discord in that case. Legitimate logins (a few dozen staff) never reach it.
 */
export const callbackCeiling = rateLimit({
    windowMs: 60000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: () => 'global',
    handler: tooManyRequests()
});

/** Read API requests: 120 per minute per user. */
export const readLimiter = rateLimit({
    windowMs: 60000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateKey,
    handler: tooManyRequests()
});

/** Write API requests: 30 per minute per user. */
export const writeLimiter = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: rateKey,
    handler: tooManyRequests()
});

/**
 * Applies the read or write limiter depending on the HTTP method.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {void}
 */
export function apiRateLimit(req, res, next) {
    const limiter = req.method === 'GET' || req.method === 'HEAD' ? readLimiter : writeLimiter;
    limiter(req, res, next);
}

/**
 * Ensures the request has a logged-in session and enforces the 8 h absolute lifetime.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {void}
 */
export function requireSession(req, res, next) {
    const user = req.session?.user;
    if (!user) {
        next(new HttpError(401, 'unauthenticated', 'Debes iniciar sesión.'));
        return;
    }
    if (Date.now() - (req.session.loginAt ?? 0) > SESSION_ABSOLUTE_MS) {
        req.session.destroy(() => next(new HttpError(401, 'session_expired', 'Tu sesión ha caducado. Vuelve a iniciar sesión.')));
        return;
    }
    next();
}

/**
 * Verifies that the X-CSRF-Token header equals the session's CSRF token, in constant time.
 * Runs after requireSession semantics: a missing session answers 401, a mismatch answers 403.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {void}
 */
export function requireCsrf(req, res, next) {
    requireSession(req, res, (sessionError) => {
        if (sessionError) {
            next(sessionError);
            return;
        }
        const expected = Buffer.from(String(req.session.csrfToken ?? ''));
        const received = Buffer.from(String(req.get('X-CSRF-Token') ?? ''));
        if (expected.length === 0 || expected.length !== received.length || !timingSafeEqual(expected, received)) {
            next(new HttpError(403, 'csrf_invalid', 'La petición no es válida. Recarga la página e inténtalo de nuevo.'));
            return;
        }
        next();
    });
}

/**
 * Creates a new random CSRF token for a session.
 * @returns {string} URL-safe random token.
 */
export function newCsrfToken() {
    return randomBytes(32).toString('base64url');
}

/**
 * Express session middleware backed by MongoDB (collection dashboard_sessions). The store connects lazily,
 * so a database outage never blocks startup; requests that need the store fail with a 503 mapped by the error handler.
 * @param {import('express-session').Store} [store] - Store override for tests; defaults to the MongoDB store.
 * @returns {import('express').RequestHandler} Session middleware.
 */
export function sessionMiddleware(store) {
    return session({
        name: SESSION_COOKIE_NAME,
        secret: config.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        rolling: true,
        store: store ?? MongoStore.create({
            client: sessionClient,
            collectionName: SESSION_COLLECTION,
            ttl: SESSION_ABSOLUTE_MS / 1000,
            autoRemove: 'disabled',
            touchAfter: 60
        }),
        cookie: { ...sessionCookieOptions(), maxAge: SESSION_IDLE_MS }
    });
}
