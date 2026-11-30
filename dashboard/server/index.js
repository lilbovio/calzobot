/**
 * @file Application entry point. Builds the Express app (security, session, /auth, /api, static SPA fallback),
 * starts the HTTP listener immediately and connects to MongoDB in the background. start() only runs when this file
 * is the entry point, so tests can import createApp() without opening a port.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import { config } from './env.js';
import { applyMongoDnsServers, connectWithRetry } from './db.js';
import { HttpError, logServerError, newRequestId, runInRequest } from './errors.js';
import { install as installErrorReporter } from './errorReporter.js';
import {
    securityHeaders, sessionMiddleware, apiRateLimit, JSON_BODY_LIMIT, closeSessionStore, ensureSessionIndex
} from './security.js';
import { authRouter } from './auth.js';
import meRouter from './routes/me.js';
import overviewRouter from './routes/overview.js';
import guildRouter from './routes/guild.js';
import settingsRouter from './routes/settings.js';
import moderationRouter from './routes/moderation.js';
import activityRouter from './routes/activity.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST = path.resolve(here, '../web/dist');
const SHUTDOWN_GRACE_MS = 5000;

/**
 * Maps any thrown value to an HTTP status, a stable code and a Spanish message that is safe to show.
 * @param {unknown} err - Error passed to the error handler.
 * @returns {{status: number, code: string, message: string}} Client-facing error.
 */
export function toClientError(err) {
    if (err instanceof HttpError) return { status: err.status, code: err.code, message: err.message };
    if (err?.type === 'entity.too.large') return { status: 413, code: 'payload_too_large', message: 'La petición es demasiado grande.' };
    if (err?.type === 'entity.parse.failed') return { status: 400, code: 'invalid_json', message: 'El cuerpo de la petición no es JSON válido.' };
    if (err?.name === 'DiscordApiError' || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        return { status: 503, code: 'discord_unavailable', message: 'No se pudo contactar con Discord. Inténtalo de nuevo.' };
    }
    if (typeof err?.name === 'string' && /^Mongo/.test(err.name)) {
        return { status: 503, code: 'db_unavailable', message: 'La base de datos no está disponible. Inténtalo de nuevo en unos segundos.' };
    }
    const status = Number(err?.status ?? err?.statusCode);
    if (Number.isInteger(status) && status >= 400 && status < 500) {
        return { status, code: 'bad_request', message: 'La petición no es válida.' };
    }
    return { status: 500, code: 'internal_error', message: 'Error interno del servidor.' };
}

/**
 * Builds the Express application. Exported for tests; the listener is started by start().
 * @param {{sessionStore?: import('express-session').Store}} [options] - sessionStore replaces the MongoDB store (tests).
 * @returns {import('express').Express} Configured app.
 */
export function createApp({ sessionStore } = {}) {
    const app = express();
    const sessions = sessionMiddleware(sessionStore);

    app.disable('x-powered-by');
    /**
     * TRUST_PROXY (default 1): the host's HTTPS proxy is the only hop in front of the app, so req.ip is the address
     * that proxy appended to X-Forwarded-For and req.secure follows its X-Forwarded-Proto. If the container port is
     * also reachable directly, a client can pick its own req.ip; set TRUST_PROXY to the proxy's IP/CIDR list then.
     * Rate limits of logged-in users are keyed by user ID and do not depend on it.
     */
    app.set('trust proxy', config.TRUST_PROXY);
    /* Plain query strings only (no qs nesting), so ?a[b]=c can never become an object. */
    app.set('query parser', 'simple');

    app.use((req, res, next) => {
        req.requestId = newRequestId();
        res.setHeader('X-Request-Id', req.requestId);
        runInRequest(req, next);
    });
    app.use(securityHeaders());
    app.use('/api', (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    app.use(express.json({ limit: JSON_BODY_LIMIT }));
    app.use(['/api', '/auth'], sessions);
    app.use('/api', apiRateLimit);

    app.use('/auth', authRouter());

    const api = express.Router();
    api.use(meRouter, overviewRouter, guildRouter, settingsRouter, moderationRouter, activityRouter);
    app.use('/api', api);
    app.use('/api', (req, res) => {
        res.status(404).json({ error: { code: 'not_found', message: 'Ruta no encontrada.' } });
    });
    app.use('/auth', (req, res) => {
        res.status(404).json({ error: { code: 'not_found', message: 'Ruta no encontrada.' } });
    });

    app.use(express.static(WEB_DIST, { index: 'index.html', dotfiles: 'deny', redirect: false }));
    app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        if (!req.accepts('html')) {
            res.status(404).type('text/plain').send('No encontrado.');
            return;
        }
        const indexFile = path.join(WEB_DIST, 'index.html');
        if (!fs.existsSync(indexFile)) {
            res.status(404).type('text/plain').send('La interfaz no está compilada. Ejecuta npm run build.');
            return;
        }
        res.sendFile(indexFile, (err) => {
            if (err) next(err);
        });
    });

    app.use((err, req, res, next) => {
        if (res.headersSent) {
            next(err);
            return;
        }
        const client = toClientError(err);
        if (client.status >= 500) logServerError(req.requestId, err, { status: client.status, req });
        res.status(client.status).json({ error: { code: client.code, message: client.message } });
    });

    return app;
}

/**
 * Starts the HTTP listener on 0.0.0.0 and begins the background MongoDB connection.
 * @returns {import('node:http').Server} The listening server.
 */
export function start() {
    installErrorReporter();
    applyMongoDnsServers();
    const app = createApp();
    const server = app.listen(config.SERVER_PORT, '0.0.0.0', () => {
        console.log(`Dashboard escuchando en el puerto ${config.SERVER_PORT}.`);
    });
    connectWithRetry().then(ensureSessionIndex);

    let shuttingDown = false;
    /**
     * Stops accepting connections, closes idle keep-alive sockets and both MongoDB clients, then exits.
     * Exits with code 1 if that takes longer than SHUTDOWN_GRACE_MS.
     * @returns {void}
     */
    const shutdown = () => {
        if (shuttingDown) return;
        shuttingDown = true;
        setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
        server.close(() => {
            Promise.allSettled([mongoose.disconnect(), closeSessionStore()]).finally(() => process.exit(0));
        });
        server.closeIdleConnections();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start();
