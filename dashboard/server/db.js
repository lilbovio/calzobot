/**
 * @file MongoDB connection (non-blocking, retried in the background) and read models.
 * Collection names are explicit and follow CONTRACT.md. The bot owns these schemas, so models use strict: false
 * and only declare the fields the dashboard touches. Writes to guildsettings are always $set on listed keys.
 */
import dns from 'node:dns';
import net from 'node:net';
import mongoose from 'mongoose';
import { config } from './env.js';
import { HttpError } from './errors.js';

/** Delay in milliseconds before retry attempt n (n starts at 1), capped at 30 s. */
const MAX_RETRY_DELAY_MS = 30000;

mongoose.set('bufferCommands', false);

/**
 * Applies MONGO_DNS_SERVERS (same behavior as the bot): only valid IPs are used; invalid entries are ignored with a warning.
 * @returns {void}
 */
export function applyMongoDnsServers() {
    const raw = config.MONGO_DNS_SERVERS;
    if (!raw || !raw.trim()) return;

    const entries = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
    const valid = entries.filter((entry) => net.isIP(entry) !== 0);
    const invalid = entries.filter((entry) => net.isIP(entry) === 0);

    if (invalid.length) {
        console.warn(`MONGO_DNS_SERVERS tiene valores que no son IP y se ignoran: ${invalid.join(', ')}`);
    }
    if (!valid.length) {
        console.warn('MONGO_DNS_SERVERS no contiene ninguna IP válida. Se usa la configuración DNS del sistema.');
        return;
    }
    try {
        dns.setServers(valid);
        console.log(`Servidores DNS para MongoDB: ${valid.join(', ')}`);
    } catch (err) {
        console.warn(`No se pudo aplicar MONGO_DNS_SERVERS (${err.message}). Se usa la configuración DNS del sistema.`);
    }
}

/**
 * Connects to MongoDB and retries forever with exponential backoff. Never throws; the HTTP server keeps running.
 * Connection errors are logged without the URI (it contains credentials).
 * @returns {Promise<void>} Resolves once connected.
 */
export async function connectWithRetry() {
    let attempt = 0;
    for (;;) {
        attempt += 1;
        try {
            await mongoose.connect(config.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
            console.log('Conectado a MongoDB.');
            return;
        } catch (err) {
            const delay = Math.min(1000 * 2 ** Math.min(attempt, 5), MAX_RETRY_DELAY_MS);
            console.error(`Intento ${attempt} de conexión a MongoDB falló (${err.name}: ${err.message}). Reintento en ${delay / 1000} s.`);
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
    }
}

/**
 * Whether the mongoose connection is open right now. Used to answer 503 instead of waiting on a dead database.
 * @returns {boolean} True when connected.
 */
export function isDbReady() {
    return mongoose.connection.readyState === 1;
}

const explicit = { strict: false, versionKey: false };

/** guildsettings: one document per guild, owned by the bot. */
export const GuildSettings = mongoose.model(
    'DashGuildSettings',
    new mongoose.Schema({ guildId: String, MOD_ROLES: [String], updatedAt: Date, updatedBy: String }, { ...explicit, collection: 'guildsettings' })
);

/** settingschanges: audit log of configuration changes. */
export const SettingsChange = mongoose.model(
    'DashSettingsChange',
    new mongoose.Schema({ guildId: String, key: String, actorId: String, source: String, createdAt: Date }, { ...explicit, collection: 'settingschanges' })
);

/** botstatuses: heartbeat written by the bot; a single document with the string _id 'bot'. */
export const BotStatus = mongoose.model(
    'DashBotStatus',
    new mongoose.Schema({ _id: String, startedAt: Date, lastSeen: Date, ping: Number, guildCount: Number, memberCount: Number, version: String }, { ...explicit, collection: 'botstatuses' })
);

/** jails: active jail sentences (documents are deleted on release). */
export const Jail = mongoose.model(
    'DashJail',
    new mongoose.Schema({ userId: String, guildId: String, razon: String, liberacion: Date, timesJailed: Number }, { ...explicit, collection: 'jails' })
);

/** tempbans: active temporary bans. */
export const TempBan = mongoose.model(
    'DashTempBan',
    new mongoose.Schema({ guildId: String, userId: String, expiresAt: Date, reason: String, moderatorId: String }, { ...explicit, collection: 'tempbans' })
);

/** warns: warnings issued with /warn. */
export const Warn = mongoose.model(
    'DashWarn',
    new mongoose.Schema({ userId: String, guildId: String, reason: String, moderatorId: String, timestamp: Date }, { ...explicit, collection: 'warns' })
);

/** welcomes: one welcome configuration per guild. */
export const Welcome = mongoose.model(
    'DashWelcome',
    new mongoose.Schema({ guildId: String, channelId: String, message: String, image: Boolean }, { ...explicit, collection: 'welcomes' })
);

/** prefixes: custom text-command prefix per guild. */
export const Prefix = mongoose.model(
    'DashPrefix',
    new mongoose.Schema({ guildId: String, prefix: String }, { ...explicit, collection: 'prefixes' })
);

/**
 * Express middleware that answers 503 while MongoDB is not connected, instead of letting queries buffer.
 * @param {import('express').Request} req - Request.
 * @param {import('express').Response} res - Response.
 * @param {import('express').NextFunction} next - Next middleware.
 * @returns {void}
 */
export function requireDb(req, res, next) {
    if (isDbReady()) {
        next();
        return;
    }
    next(new HttpError(503, 'db_unavailable', 'La base de datos no está disponible. Inténtalo de nuevo en unos segundos.'));
}
