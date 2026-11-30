/**
 * @file Error reporter for the dashboard. Sends the bot owner (OWNER_ID) a Discord DM with a full report whenever the
 * dashboard logs a server error (logServerError), a console.error, an unhandled rejection or an uncaught exception.
 * Every string is scrubbed of secrets before it leaves the process. Repeats are deduplicated per hour, and at most
 * MAX_DMS_PER_HOUR DMs are sent per rolling hour; the omitted ones are counted and summarized in one DM, sent by a timer
 * as soon as a slot is free (or before the next report). When Discord answers 50007 (the owner does not accept DMs)
 * sending pauses for one hour, one minute after a 429; reports made meanwhile go into the summary. The rules match the
 * bot's reporter (services/errorReporter.js). Sending goes through the shared bot-token REST budget (discord.js).
 * Nothing is installed on import: install() must be called explicitly (server/index.js start()). Reporting failures
 * are only written to the original console.error and never throw.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import util from 'node:util';
import { config } from './env.js';
import { createDmChannel, postChannelMessage, postChannelMessageWithFile } from './discord.js';

/** Console method captured before any wrapping. Used for every reporter-internal message, so it never reports itself. */
export const originalError = console.error.bind(console);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEDUPE_WINDOW_MS = 60 * 60 * 1000;
const MAX_DMS_PER_HOUR = 10;
const MAX_INLINE_CHARS = 1000;
const FLUSH_TIMEOUT_MS = 3000;
const EMBED_TITLE = '🚨 Error en el panel web';
const EMBED_COLOR = 0xe74c3c;
const REDACTED = '[REDACTADO]';
const EXPLICIT_SECRET_KEYS = ['DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_SECRET', 'SESSION_SECRET', 'MONGO_URI'];
/** Environment keys whose values are secret. Keep in sync with services/errorReporter.js (bot). */
const SECRET_KEY_PATTERN = /TOKEN|SECRET|PASSWORD|KEY|URI/i;
/** How long sending stops after Discord says the owner does not accept DMs (50007) or is unknown (10013). */
const DM_CLOSED_PAUSE_MS = 60 * 60 * 1000;
/** How long sending stops after a rate limit (429). */
const RATE_LIMIT_PAUSE_MS = 60 * 1000;
/** Shortest delay of the summary timer. */
const MIN_SUMMARY_DELAY_MS = 1000;
/** Most fingerprints kept for deduplication. */
const MAX_SEEN_ENTRIES = 500;
/** U+200B, inserted between backticks so a report cannot close its own code block. */
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const CONTEXT_LABELS = { requestId: 'ID de petición', method: 'Método', route: 'Ruta', status: 'Estado', userId: 'Usuario' };

/** Marks code that runs inside a reporter send. Errors raised there are not reported again (no recursion). */
const senderScope = new AsyncLocalStorage();
let quietDepth = 0;
let installed = false;
let defaultReporter = null;

/**
 * Truncates text to a maximum length, adding an ellipsis when cut.
 * @param {string} text - Text to shorten.
 * @param {number} max - Maximum length in characters.
 * @returns {string} The same text, or a shortened copy ending in an ellipsis.
 */
function truncate(text, max) {
    const value = String(text ?? '');
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * Collects the values that must never appear in a report: the four named secrets, plus every env value whose key
 * matches /TOKEN|SECRET|PASSWORD|KEY|URI/ and is at least 8 characters long.
 * @param {Record<string, string|undefined>} [env] - Environment to read (process.env by default).
 * @returns {string[]} Secret values, longest first.
 */
export function collectSecrets(env = process.env) {
    const values = new Set();
    /**
     * Adds a secret value and its URL-encoded form (when different).
     * @param {string} value - Secret value.
     * @returns {void}
     */
    const add = (value) => {
        values.add(value);
        const encoded = encodeURIComponent(value);
        if (encoded !== value) values.add(encoded);
    };
    for (const [key, value] of Object.entries(env)) {
        if (typeof value !== 'string' || value.length === 0) continue;
        const named = EXPLICIT_SECRET_KEYS.includes(key);
        const pattern = SECRET_KEY_PATTERN.test(key) && value.length >= 8;
        if (named || pattern) add(value);
    }
    for (const host of mongoHosts(env.MONGO_URI)) values.add(host);
    return [...values].sort((a, b) => b.length - a.length);
}

/**
 * Extracts the host names of a MongoDB URI (several for a replica-set URI), so a host printed alone in a driver
 * error is scrubbed too. Hosts shorter than 8 characters and localhost are left out.
 * @param {string|undefined} uri - MongoDB connection string.
 * @returns {string[]} Host names without ports.
 */
function mongoHosts(uri) {
    const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(String(uri ?? ''));
    if (!match) return [];
    return match[1].split(',')
        .map((host) => host.replace(/:\d+$/, '').trim())
        .filter((host) => host.length >= 8 && host !== 'localhost' && host !== '127.0.0.1');
}

/**
 * Patterns applied by scrubText(), in order. Keep in sync with SCRUB_RULES in services/errorReporter.js (bot).
 * @type {Array<[RegExp, string]>}
 */
const SCRUB_RULES = [
    /** Whole MongoDB URIs, also URL-encoded (mongodb%3A%2F%2F...): credentials, hosts and options. */
    [/mongodb(?:(?:\+|%2B)srv)?(?::|%3A)(?:\/\/|%2F%2F)[^\s'"<>`]+/gi, `mongodb://${REDACTED}`],
    /** MongoDB Atlas host names (the driver puts them in server selection errors and topology descriptions). */
    [/\b[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}\.mongodb\.net(?::\d+)?/gi, REDACTED],
    /** user:password@ in any other URL. */
    [/([a-z][a-z\d+.-]*:\/\/)[^\s:@/'"]+:[^\s@/'"]*@/gi, `$1${REDACTED}@`],
    /** Header values, as "Name: value", "name=value", JSON, util.inspect "Name: 'value'" and undici header arrays. */
    [/\b(authorization|proxy-authorization|cookie|set-cookie|x-api-key)(["']?\s*[:=,]\s*["']?)[^\r\n'"}]*/gi, `$1$2${REDACTED}`],
    /** Session and OAuth cookies of the dashboard, wherever they appear. */
    [/((?:__Host-)?calzbot\.(?:sid|oauth))=[^;\s'",]+/g, `$1=${REDACTED}`],
    /** Bot, Bearer and Basic credentials anywhere. */
    [/\b(Bot|Bearer|Basic)\s+[\w.~+/=-]{16,}/g, `$1 ${REDACTED}`],
    /** Discord tokens, old and new formats (user ID in base64, timestamp, HMAC). */
    [/(?<![\w-])[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}/g, REDACTED],
    /** Secret query parameters (?key=, &token=, &code=...). */
    [/([?&;](?:key|api_key|apikey|token|access_token|refresh_token|client_secret|secret|password|code|code_verifier)=)[^&\s'"#]+/gi, `$1${REDACTED}`],
    /** Secret-looking keys in objects, JSON and "KEY=value" lines (token: 'x', "password":"x", SESSION_SECRET=x). */
    [/\b([\w-]{0,40}(?:token|secret|password|passwd|api[_-]?key)[\w-]{0,40})(["']?\s*[:=]\s*["']?)[^\s'",}&]+/gi, `$1$2${REDACTED}`]
];

/**
 * Removes secrets from a text: known secret values (and their URL-encoded forms), then every rule of SCRUB_RULES
 * (MongoDB URIs and Atlas hosts, URL credentials, auth and cookie header values, dashboard cookies, Bot/Bearer
 * credentials, Discord tokens, secret query parameters and secret-looking keys).
 * @param {unknown} text - Text to scrub (non-strings are converted with String()).
 * @param {string[]} [secrets] - Secret values to remove (collectSecrets() by default).
 * @returns {string} Scrubbed text.
 */
export function scrubText(text, secrets = collectSecrets()) {
    let out = String(text ?? '');
    for (const value of secrets) {
        if (value) out = out.split(value).join(REDACTED);
    }
    for (const [pattern, replacement] of SCRUB_RULES) {
        out = out.replace(pattern, replacement);
    }
    return out;
}

/**
 * Builds the deduplication key of an event: kind, first message line and first stack frame, with numbers and
 * snowflakes normalized so that the same failure with different IDs counts as one.
 * @param {{kind: string, message: string, stack: string}} event - Scrubbed event.
 * @returns {string} Fingerprint.
 */
function fingerprint(event) {
    const firstLine = String(event.message ?? '').split('\n')[0].replace(/\d+/g, '#');
    const frame = (String(event.stack ?? '').split('\n').find((line) => /^\s+at\s/.test(line)) ?? '').trim().replace(/\d+/g, '#');
    return `${event.kind}|${firstLine}|${frame}`;
}

/**
 * Reads the package.json version once. Returns a readable placeholder when it cannot be read.
 * @returns {string} Version text.
 */
function packageVersion() {
    try {
        const pkg = JSON.parse(readFileSync(path.resolve(HERE, '../package.json'), 'utf8'));
        return `versión ${pkg.version}`;
    } catch {
        return 'versión desconocida';
    }
}

/** Git commit or package version, read once with a try/catch. */
let buildLabel;

/**
 * Returns the short git commit of the running checkout, or the package version when git is not available.
 * The value is read once and then kept for the life of the process.
 * @returns {string} Build label such as "commit abc1234".
 */
function buildInfo() {
    if (buildLabel === undefined) {
        try {
            const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
                cwd: HERE,
                encoding: 'utf8',
                timeout: 3000,
                stdio: ['ignore', 'pipe', 'ignore'],
                windowsHide: true
            }).trim();
            buildLabel = commit ? `commit ${commit}` : packageVersion();
        } catch {
            buildLabel = packageVersion();
        }
    }
    return buildLabel;
}

/**
 * Describes the running dashboard process: uptime, memory, Node version and build label.
 * @returns {{uptimeS: number, rssMb: string, heapMb: string, node: string, build: string}} Process info.
 */
export function describeProcess() {
    const { rss, heapUsed } = process.memoryUsage();
    return {
        uptimeS: Math.round(process.uptime()),
        rssMb: (rss / 1048576).toFixed(1),
        heapMb: (heapUsed / 1048576).toFixed(1),
        node: process.version,
        build: buildInfo()
    };
}

/**
 * Formats the process description as one line.
 * @param {{uptimeS: number, rssMb: string, heapMb: string, node: string, build: string}} info - Process info.
 * @returns {string} Line such as "proceso dashboard, uptime 120 s, RSS 80.1 MB, heap 20.3 MB, Node v24, commit abc1234".
 */
function formatProcess(info) {
    return `proceso dashboard, uptime ${info.uptimeS} s, RSS ${info.rssMb} MB, heap ${info.heapMb} MB, Node ${info.node}, ${info.build}`;
}

/**
 * Formats the request context with Spanish labels. Empty or missing values are left out.
 * @param {Record<string, unknown>|undefined} context - Context values (requestId, method, route, status, userId...).
 * @returns {string} One "label: value" per line, or a placeholder when there is nothing.
 */
function formatContext(context) {
    const lines = Object.entries(context ?? {})
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `${CONTEXT_LABELS[key] ?? key}: ${value}`);
    return lines.length ? lines.join('\n') : '(sin contexto de petición)';
}

/**
 * Builds the Discord message for one error: a red embed with the fields, and either the full report as a code block
 * (when it is short enough) or the full report as a .txt attachment.
 * @param {{kind: string, message: string, stack?: string, details?: string, context?: object}} event - Event (raw).
 * @param {{now: number, repeats: number, info: object, scrub: (text: unknown) => string}} options - Build options.
 * @returns {{embeds: object[], file: {filename: string, content: string}|null}} Message to send.
 */
function buildErrorMessage(event, { now, repeats, info, scrub }) {
    const stamp = new Date(now).toISOString();
    const message = scrub(event.message ?? '');
    const stack = scrub(event.stack ?? '');
    const details = scrub(event.details ?? '');
    const context = scrub(formatContext(event.context));
    const processLine = scrub(formatProcess(info));
    const lines = [
        `Tipo: ${event.kind}`,
        `Fecha: ${stamp}`,
        `Mensaje: ${message || '(vacío)'}`,
        `Contexto:\n${context}`,
        `Proceso: ${processLine}`
    ];
    if (repeats) lines.push(`Repetición: Se repitió ${repeats} veces en la última hora.`);
    if (stack) lines.push(`Pila:\n${stack}`);
    if (details && details !== message) lines.push(`Detalles:\n${details}`);
    const fullText = scrub(lines.join('\n'));

    const fields = [
        { name: 'Tipo', value: truncate(scrub(event.kind), 1024) || 'desconocido', inline: true },
        { name: 'Mensaje', value: truncate(message.split('\n')[0], 300) || '(sin mensaje)' },
        { name: 'Contexto', value: truncate(context, 1024) },
        { name: 'Proceso', value: truncate(processLine, 1024) }
    ];
    if (repeats) fields.push({ name: 'Repetición', value: `Se repitió ${repeats} veces en la última hora` });

    let file = null;
    if (fullText.length <= MAX_INLINE_CHARS) {
        /** Backtick runs are broken with a zero-width space so they cannot close the code block early. */
        fields.push({ name: 'Detalle', value: `\`\`\`\n${truncate(fullText.replace(/```/g, `\`${ZERO_WIDTH_SPACE}\`\``), 1012)}\n\`\`\`` });
    } else {
        const filename = `error-${stamp.replace(/[:.]/g, '-')}.txt`;
        file = { filename, content: fullText };
        fields.push({ name: 'Detalle', value: `Informe completo en el archivo adjunto \`${filename}\`.` });
    }
    return {
        embeds: [{ title: EMBED_TITLE, color: EMBED_COLOR, fields, timestamp: stamp }],
        file
    };
}

/**
 * Builds the summary message sent after errors were omitted because of the hourly cap.
 * @param {number} omitted - Number of errors omitted since the last DM.
 * @param {number} now - Current time in milliseconds.
 * @param {object} info - Process info.
 * @param {(text: unknown) => string} scrub - Scrubber.
 * @returns {{embeds: object[], file: null}} Message to send.
 */
function buildSummaryMessage(omitted, now, info, scrub) {
    /** Same sentence as summaryText() in services/errorReporter.js (bot). */
    const description = `Se omitieron ${omitted} errores por superar el límite de ${MAX_DMS_PER_HOUR} avisos por hora o porque no se pudo enviar el MD; revisa la consola.`;
    return {
        embeds: [{
            title: EMBED_TITLE,
            color: EMBED_COLOR,
            description: scrub(description),
            fields: [{ name: 'Proceso', value: truncate(scrub(formatProcess(info)), 1024) }],
            timestamp: new Date(now).toISOString()
        }],
        file: null
    };
}

/**
 * Creates a reporter with injectable sender, clock, logger, environment and process info. Used by install() and tests.
 * @param {object} options - Reporter options.
 * @param {(message: {embeds: object[], file: object|null}) => Promise<void>} options.send - Delivers one message to the owner.
 * @param {() => number} [options.clock] - Returns the current time in milliseconds.
 * @param {(...args: unknown[]) => void} [options.log] - Logger for reporter failures (never the wrapped console).
 * @param {Record<string, string|undefined>} [options.env] - Environment used to collect secrets.
 * @param {() => object} [options.processInfo] - Returns the process description.
 * @param {(fn: () => void, ms: number) => unknown} [options.setTimer] - Arms the summary timer (unref'd setTimeout by default).
 * @returns {{report: (event: object) => Promise<void>, flushSummary: () => Promise<void>, scrub: (text: unknown) => string, state: () => object}} Reporter.
 */
export function createErrorReporter({
    send,
    clock = Date.now,
    log = originalError,
    env = process.env,
    processInfo = describeProcess,
    setTimer = (fn, ms) => setTimeout(fn, ms).unref()
}) {
    /** @type {Map<string, {sentAt: number, repeats: number}>} */
    const seen = new Map();
    /** @type {number[]} Times at which a DM was sent, inside the rolling hour. */
    let sentAt = [];
    let omitted = 0;
    /** No DM is attempted before this time: set after a 50007/10013 (one hour) or a 429 (one minute). */
    let pausedUntil = 0;
    let summaryArmed = false;

    /**
     * Scrubs a value with the secrets of the current environment.
     * @param {unknown} text - Text to scrub.
     * @returns {string} Scrubbed text.
     */
    const scrub = (text) => scrubText(text, collectSecrets(env));

    /**
     * How long sending must pause after a failed DM.
     * @param {any} err - Error thrown by the sender (DiscordApiError carries status and Discord's code).
     * @returns {number} Pause in ms: one hour for 50007 (DMs closed) and 10013 (unknown user), one minute for 429, else 0.
     */
    const pauseFor = (err) => {
        if (err?.code === 50007 || err?.code === 10013) return DM_CLOSED_PAUSE_MS;
        if (err?.status === 429) return RATE_LIMIT_PAUSE_MS;
        return 0;
    };

    /**
     * Sends one message. Runs inside the sender scope so that errors raised by the sender are not reported again.
     * Failures are written to the original logger only, and a failure that pauses sending (see pauseFor) sets pausedUntil.
     * @param {{embeds: object[], file: object|null}} message - Message to send.
     * @returns {Promise<boolean>} True when the message was sent (never rejects).
     */
    const dispatch = (message) => Promise.resolve()
        .then(() => senderScope.run(true, () => send(message)))
        .then(() => true)
        .catch((err) => {
            const pause = pauseFor(err);
            if (pause > 0) pausedUntil = Math.max(pausedUntil, clock() + pause);
            const note = pause > 0 ? ` (envíos en pausa ${Math.round(pause / 60000)} min)` : '';
            log(`[errorReporter] No se pudo enviar el aviso al propietario${note}: ${scrub(err?.message ?? err)}`);
            return false;
        });

    /**
     * Time at which the next DM may be sent: after the pause, and after the oldest DM of the hour leaves the window
     * when the cap is full.
     * @param {number} now - Current time (sentAt already pruned).
     * @returns {number} Time in milliseconds, never earlier than now.
     */
    const nextSlotAt = (now) => {
        const capFreeAt = sentAt.length >= MAX_DMS_PER_HOUR ? sentAt[0] + DEDUPE_WINDOW_MS : now;
        return Math.max(now, pausedUntil, capFreeAt);
    };

    /**
     * Arms the summary timer for the next free slot. Only one timer is armed at a time.
     * @param {number} now - Current time in milliseconds.
     * @returns {void}
     */
    const scheduleSummary = (now) => {
        if (summaryArmed || omitted === 0) return;
        summaryArmed = true;
        setTimer(() => {
            summaryArmed = false;
            void flushSummary();
        }, Math.max(nextSlotAt(now) - now, MIN_SUMMARY_DELAY_MS));
    };

    /**
     * Counts one report that could not be sent now and arms the summary timer.
     * @returns {void}
     */
    const countOmitted = () => {
        omitted += 1;
        scheduleSummary(clock());
    };

    /**
     * Sends the summary of the omitted reports when a slot is free; otherwise re-arms the timer. If the send fails
     * with a pause, the count is kept for the next attempt. The slot is taken synchronously, before the first await.
     * Never rejects.
     * @returns {Promise<void>} Resolves when the summary was sent, failed, or was not needed.
     */
    function flushSummary() {
        try {
            const now = clock();
            sentAt = sentAt.filter((time) => now - time < DEDUPE_WINDOW_MS);
            if (omitted === 0) return Promise.resolve();
            if (nextSlotAt(now) > now) {
                scheduleSummary(now);
                return Promise.resolve();
            }
            const count = omitted;
            omitted = 0;
            sentAt.push(now);
            return dispatch(buildSummaryMessage(count, now, processInfo(), scrub)).then((sent) => {
                if (!sent && pausedUntil > clock()) {
                    omitted += count;
                    scheduleSummary(clock());
                }
            });
        } catch (err) {
            log(`[errorReporter] Fallo interno al preparar el resumen: ${err?.message ?? err}`);
            return Promise.resolve();
        }
    }

    /**
     * Reports one error. Deduplicates by fingerprint, applies the pause and the hourly cap, and sends a pending summary
     * first when a slot is free. Never throws and never resolves with an error.
     * @param {{kind: string, message: string, stack?: string, details?: string, context?: object}} event - Error event.
     * @returns {Promise<void>} Resolves when the DM (if any) was delivered or failed.
     */
    function report(event) {
        try {
            if (senderScope.getStore()) return Promise.resolve();
            const now = clock();
            const scrubbed = { kind: event.kind, message: scrub(event.message ?? ''), stack: scrub(event.stack ?? '') };
            const key = fingerprint(scrubbed);

            const previous = seen.get(key);
            if (previous && now - previous.sentAt < DEDUPE_WINDOW_MS) {
                previous.repeats += 1;
                return Promise.resolve();
            }
            sentAt = sentAt.filter((time) => now - time < DEDUPE_WINDOW_MS);

            const summaryJob = omitted > 0 && nextSlotAt(now) <= now ? flushSummary() : Promise.resolve();
            if (nextSlotAt(now) > now) {
                countOmitted();
                return summaryJob;
            }

            const repeats = previous?.repeats ?? 0;
            sentAt.push(now);
            seen.delete(key);
            seen.set(key, { sentAt: now, repeats: 0 });
            if (seen.size > MAX_SEEN_ENTRIES) {
                for (const [entryKey, entry] of seen) {
                    if (now - entry.sentAt >= DEDUPE_WINDOW_MS) seen.delete(entryKey);
                }
                /** Hard cap: insertion order is send order, so the first key is the oldest. */
                while (seen.size > MAX_SEEN_ENTRIES) seen.delete(seen.keys().next().value);
            }
            const job = dispatch(buildErrorMessage(event, { now, repeats, info: processInfo(), scrub })).then((sent) => {
                if (!sent && pausedUntil > clock()) countOmitted();
            });
            return Promise.all([job, summaryJob]).then(() => undefined);
        } catch (err) {
            try {
                log(`[errorReporter] Fallo interno al preparar el aviso: ${err?.message ?? err}`);
            } catch {
                /** Ignored: the logger itself failed; nothing else can be done without throwing. */
            }
            return Promise.resolve();
        }
    }

    /**
     * Current counters, for tests.
     * @returns {{sent: number, omitted: number, seen: number, pausedUntil: number, summaryArmed: boolean}} Counters.
     */
    const state = () => ({ sent: sentAt.length, omitted, seen: seen.size, pausedUntil, summaryArmed });

    return { report, flushSummary, scrub, state };
}

/** DM channel with the bot owner, cached after the first successful creation. */
const ownerChannel = { id: null };

/**
 * Sends one message to the bot owner as a DM. The DM channel ID is cached after the first success, and forgotten when
 * Discord answers 403 or 404 for it (the next DM opens the channel again).
 * @param {{embeds: object[], file: {filename: string, content: string}|null}} message - Message to send.
 * @returns {Promise<void>} Resolves when Discord accepted the message.
 * @throws {import('./discord.js').DiscordApiError} When Discord refuses the request (status and Discord code attached).
 */
async function sendOwnerDm(message) {
    if (!ownerChannel.id) ownerChannel.id = await createDmChannel(config.OWNER_ID);
    const channelId = ownerChannel.id;
    const payload = { embeds: message.embeds };
    try {
        if (message.file) {
            await postChannelMessageWithFile(channelId, payload, message.file);
        } else {
            await postChannelMessage(channelId, payload);
        }
    } catch (err) {
        if ((err?.status === 403 || err?.status === 404) && ownerChannel.id === channelId) ownerChannel.id = null;
        throw err;
    }
}

/**
 * Converts any thrown value into an event part (name, message and stack).
 * @param {unknown} value - Error or any other value.
 * @returns {{message: string, stack: string}} Message and stack text.
 */
function errorParts(value) {
    if (value instanceof Error) return { message: `${value.name}: ${value.message}`, stack: value.stack ?? '' };
    return { message: util.inspect(value).slice(0, 2000), stack: '' };
}

/**
 * Reports an event through the installed reporter. Does nothing before install(), so tests never send DMs.
 * @param {{kind: string, message: string, stack?: string, details?: string, context?: object}} event - Error event.
 * @returns {Promise<void>} Resolves when the attempt finished (never rejects).
 */
export function reportError(event) {
    try {
        return defaultReporter ? defaultReporter.report(event) : Promise.resolve();
    } catch {
        return Promise.resolve();
    }
}

/**
 * Writes a line to the original console.error without reporting it. Used by logServerError, which reports on its own
 * with the request context, so the same failure is not sent twice.
 * @param {...unknown} args - Arguments for console.error.
 * @returns {void}
 */
export function logWithoutReport(...args) {
    quietDepth += 1;
    try {
        console.error(...args);
    } finally {
        quietDepth -= 1;
    }
}

/**
 * Installs the reporter: wraps console.error (the original is called first, then the error is reported), and listens
 * for unhandledRejection and uncaughtException. An uncaught exception is reported, then the process waits up to 3 s
 * for the DM and exits with code 1. Calling it twice has no effect.
 * @returns {void}
 */
export function install() {
    if (installed) return;
    installed = true;
    defaultReporter = createErrorReporter({ send: sendOwnerDm, clock: Date.now, log: originalError, env: process.env, processInfo: describeProcess });

    console.error = (...args) => {
        originalError(...args);
        try {
            if (quietDepth > 0 || senderScope.getStore()) return;
            const error = args.find((arg) => arg instanceof Error);
            const parts = error ? errorParts(error) : { message: util.format(...args), stack: '' };
            reportError({ kind: 'console.error', message: parts.message, stack: parts.stack, details: util.format(...args) });
        } catch {
            /** Ignored: reporting must never break the caller. */
        }
    };

    process.on('unhandledRejection', (reason) => {
        originalError('Promesa rechazada sin capturar:', reason);
        const parts = errorParts(reason);
        void reportError({ kind: 'unhandledRejection', message: parts.message, stack: parts.stack });
    });

    process.on('uncaughtException', (err) => {
        originalError('Excepción no controlada:', err);
        const parts = errorParts(err);
        let timer;
        const timeout = new Promise((resolve) => {
            timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
        });
        Promise.race([reportError({ kind: 'uncaughtException', message: parts.message, stack: parts.stack }), timeout])
            .catch(() => {
                /** Ignored: the process exits either way. */
            })
            .finally(() => {
                clearTimeout(timer);
                process.exit(1);
            });
    });
}
