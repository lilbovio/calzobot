/**
 * @file Launcher that runs the bot and the web dashboard in one hosting container (see docs/dashboard.md).
 *
 * The bot (index.js) is the main process. It is started first, with the launcher's environment unchanged and the
 * launcher's stdin, stdout and stderr, exactly as `node index.js` would run it. If it exits, the launcher stops the
 * dashboard and exits with the bot's exit code (1 when the bot was ended by a signal), so the host restarts the
 * container as it did before. Nothing the dashboard does can stop or delay the start of the bot.
 *
 * The dashboard (dashboard/server/index.js) is supervised: whenever it exits, it is restarted after a backoff (5 s,
 * doubling, at most 5 min), reset once it has run for 10 min. Exit code 78 is the exception: dashboard/server/env.js
 * uses it for an invalid configuration, which a restart cannot fix, so the launcher then stops restarting it and the
 * bot keeps running alone until the next container start.
 *
 * The dashboard environment is built only for the dashboard process, never written to process.env. Precedence:
 * variables set by the host, then dashboard/.env, then the root .env, then values filled from the bot's settings
 * (DISCORD_BOT_TOKEN from DISCORD_TOKEN; DISCORD_CLIENT_ID, GUILD_ID, OWNER_ID and DEFAULT_PREFIX from config.json).
 * Before the first start the launcher checks that environment with the same rules as dashboard/server/env.js; when
 * a variable is missing or invalid, or dashboard/web/dist/index.html does not exist, or DASHBOARD_ENABLED is "false",
 * the dashboard is not started and the bot runs alone. Log lines name variables, never their values.
 *
 * Signals: on the first SIGTERM or SIGINT the launcher sends SIGTERM to both children, waits for them (6 s at most,
 * then SIGKILL) and exits with code 0. A second signal during that wait kills both children at once.
 *
 * Usage: `node scripts/start-all.js` or `npm run start:all`.
 *
 * Test-only overrides, do not set them in production: START_ALL_BOT_SCRIPT and START_ALL_DASHBOARD_SCRIPT replace
 * the script that each child runs (defaults: index.js in the repo root, and server/index.js in dashboard/).
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
const DASHBOARD_DIR = path.join(ROOT, 'dashboard');
const DASHBOARD_INDEX_HTML = path.join(DASHBOARD_DIR, 'web', 'dist', 'index.html');
/** Exit code of dashboard/server/env.js for an invalid configuration (EX_CONFIG from sysexits.h). */
const DASHBOARD_CONFIG_ERROR_CODE = 78;
const RESTART_BACKOFF_START_MS = 5 * 1000;
const RESTART_BACKOFF_MAX_MS = 5 * 60 * 1000;
const STABLE_RUN_MS = 10 * 60 * 1000;
/** Longer than the dashboard's own shutdown grace (5 s), short so a bot restart is not held up. */
const STOP_TIMEOUT_MS = 6 * 1000;
/** Time allowed after a child's exit for its last output to be read before the launcher exits. */
const OUTPUT_DRAIN_MS = 500;
/** A dashboard output line longer than this is printed in pieces, so a line without a newline never grows a buffer. */
const MAX_LINE_CHARS = 16 * 1024;

const SNOWFLAKE = /^\d{17,20}$/;
const PREFIX_RULE = /^\S{1,5}$/;
const TRUST_PROXY_RULE = /^(\d{1,2}|[\w.:/,\s-]+)$/;

/**
 * Reads the bot's config.json, which provides the values the dashboard reuses. Returns an empty object when it cannot
 * be read, so the fallbacks apply.
 * @returns {Record<string, any>} The parsed config.json, or {}.
 */
function readBotConfig() {
    try {
        return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    } catch (err) {
        return {};
    }
}

/**
 * Parses a .env file without touching process.env.
 * @param {string} file Path of the .env file.
 * @returns {Record<string, string>} The variables in the file, or {} when it does not exist or cannot be read.
 */
function readEnvFile(file) {
    try {
        return dotenv.parse(fs.readFileSync(file));
    } catch (err) {
        return {};
    }
}

/**
 * Builds the dashboard environment as a new object (process.env, and so the bot's environment, is not changed).
 * A variable the host sets, even to an empty string, is kept, as dotenv in dashboard/server/env.js would keep it;
 * only missing or empty values are filled from the bot's settings.
 * @param {Record<string, any>} botConfig Contents of the bot's config.json.
 * @returns {NodeJS.ProcessEnv} Environment for the dashboard process.
 */
function buildDashboardEnv(botConfig) {
    const env = { ...process.env };
    for (const file of [path.join(DASHBOARD_DIR, '.env'), path.join(ROOT, '.env')]) {
        for (const [name, value] of Object.entries(readEnvFile(file))) {
            if (!Object.prototype.hasOwnProperty.call(env, name)) env[name] = value;
        }
    }
    const firstPrefix = Array.isArray(botConfig.PREFIX) ? botConfig.PREFIX[0] : botConfig.PREFIX;
    const fills = {
        DISCORD_BOT_TOKEN: env.DISCORD_TOKEN,
        DISCORD_CLIENT_ID: botConfig.CLIENT_ID,
        GUILD_ID: botConfig.GUILD_ID,
        OWNER_ID: botConfig.OWNER_ID,
        /* A bot prefix the dashboard would reject (over 5 characters or with spaces) is left out: env.js uses c!. */
        DEFAULT_PREFIX: PREFIX_RULE.test(String(firstPrefix ?? '')) ? firstPrefix : undefined
    };
    for (const [name, value] of Object.entries(fills)) {
        if (!env[name] && value !== undefined && value !== null && value !== '') env[name] = String(value);
    }
    return env;
}

/**
 * Tells whether a string is an absolute http or https URL.
 * @param {string} value Value to check.
 * @returns {boolean} True for http:// or https:// URLs.
 */
function isHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:';
    } catch (err) {
        return false;
    }
}

/**
 * Checks the dashboard environment with the rules of dashboard/server/env.js, so a configuration the dashboard would
 * reject is reported once here instead of starting a process that exits at once.
 * @param {NodeJS.ProcessEnv} env Dashboard environment from buildDashboardEnv().
 * @returns {string[]} One entry per problem, "NAME (reason)", without values. Empty when the configuration is valid.
 */
function dashboardEnvProblems(env) {
    const problems = [];
    /**
     * Records a problem for a variable when its check fails.
     * @param {string} name Variable name.
     * @param {boolean} ok Result of the check.
     * @param {string} reason Short reason in Spanish.
     * @returns {void}
     */
    const check = (name, ok, reason) => {
        if (!ok) problems.push(`${name} (${env[name] ? reason : 'falta'})`);
    };
    const has = (name) => Boolean(env[name]);
    check('PUBLIC_URL', has('PUBLIC_URL') && isHttpUrl(env.PUBLIC_URL), 'debe ser una URL http(s) absoluta');
    check('MONGO_URI', /^mongodb(\+srv)?:\/\//.test(env.MONGO_URI || ''), 'debe empezar por mongodb:// o mongodb+srv://');
    check('DISCORD_CLIENT_ID', SNOWFLAKE.test(env.DISCORD_CLIENT_ID || ''), 'debe ser un ID de Discord');
    check('DISCORD_CLIENT_SECRET', has('DISCORD_CLIENT_SECRET'), 'vacío');
    check('DISCORD_BOT_TOKEN', has('DISCORD_BOT_TOKEN'), 'vacío');
    check('GUILD_ID', SNOWFLAKE.test(env.GUILD_ID || ''), 'debe ser un ID de Discord');
    check('OWNER_ID', SNOWFLAKE.test(env.OWNER_ID || ''), 'debe ser un ID de Discord');
    check('SESSION_SECRET', (env.SESSION_SECRET || '').length >= 32, 'menos de 32 caracteres');
    if (has('SERVER_PORT')) {
        const port = Number(env.SERVER_PORT);
        check('SERVER_PORT', Number.isInteger(port) && port >= 1 && port <= 65535, 'debe ser un puerto 1-65535');
    }
    if (has('TRUST_PROXY')) check('TRUST_PROXY', TRUST_PROXY_RULE.test(env.TRUST_PROXY), 'formato no válido');
    if (has('DEFAULT_PREFIX')) check('DEFAULT_PREFIX', PREFIX_RULE.test(env.DEFAULT_PREFIX), '1-5 caracteres sin espacios');
    return problems;
}

/**
 * Decides whether the dashboard can start.
 * @param {NodeJS.ProcessEnv} env Dashboard environment from buildDashboardEnv().
 * @returns {string|null} null when the dashboard should start, otherwise the reason in Spanish (names only).
 */
function dashboardSkipReason(env) {
    if (env.DASHBOARD_ENABLED === 'false') return 'DASHBOARD_ENABLED=false';
    const problems = dashboardEnvProblems(env);
    if (problems.length) return `variables ausentes o no válidas: ${problems.join(', ')}`;
    if (!process.env.START_ALL_DASHBOARD_SCRIPT && !fs.existsSync(DASHBOARD_INDEX_HTML)) {
        return 'no existe dashboard/web/dist/index.html (ejecuta npm --prefix dashboard run build)';
    }
    return null;
}

/**
 * Tells whether a child process is still running.
 * @param {import('child_process').ChildProcess|null} child Child process, or null.
 * @returns {boolean} True when the child was spawned and has not exited yet.
 */
function isRunning(child) {
    return Boolean(child) && child.pid !== undefined && child.exitCode === null && child.signalCode === null;
}

/**
 * Stops a child process: SIGTERM first, SIGKILL when it has not exited after STOP_TIMEOUT_MS. After the exit it
 * waits up to OUTPUT_DRAIN_MS for the child's output pipes to close, so its last lines are printed.
 * @param {import('child_process').ChildProcess|null} child Child process, or null.
 * @returns {Promise<void>} Resolves once the child has exited (immediately when it is not running).
 */
function stopChild(child) {
    return new Promise((resolve) => {
        if (!isRunning(child)) return resolve();
        const killTimer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
        child.once('exit', () => {
            clearTimeout(killTimer);
            const drainTimer = setTimeout(resolve, OUTPUT_DRAIN_MS);
            child.once('close', () => {
                clearTimeout(drainTimer);
                resolve();
            });
        });
        child.kill('SIGTERM');
    });
}

/**
 * Copies a child's output to the launcher's output line by line, each line prefixed. Handles lines split across
 * chunks, CRLF endings and multi-byte characters split across chunks, prints a last line without a newline when the
 * stream ends, and never buffers more than MAX_LINE_CHARS.
 * @param {NodeJS.ReadableStream} stream The child's stdout or stderr.
 * @param {NodeJS.WritableStream} target process.stdout or process.stderr.
 * @param {string} prefix Text put before each line.
 * @returns {void}
 */
function prefixLines(stream, target, prefix) {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    /**
     * Writes one line with the prefix, without its trailing carriage return.
     * @param {string} line Line without its newline.
     * @returns {void}
     */
    const emit = (line) => target.write(`${prefix}${line.endsWith('\r') ? line.slice(0, -1) : line}\n`);
    stream.on('data', (chunk) => {
        const lines = (pending + decoder.write(chunk)).split('\n');
        pending = lines.pop();
        lines.forEach(emit);
        while (pending.length > MAX_LINE_CHARS) {
            emit(pending.slice(0, MAX_LINE_CHARS));
            pending = pending.slice(MAX_LINE_CHARS);
        }
    });
    stream.on('end', () => {
        pending += decoder.end();
        if (pending) emit(pending);
        pending = '';
    });
    stream.on('error', () => {});
}

/**
 * Starts the dashboard and keeps it running: each time it exits it is restarted after a backoff, except after a
 * configuration error (exit code 78), which a restart cannot fix.
 * @param {NodeJS.ProcessEnv} env Environment for the dashboard process.
 * @returns {{ stop: () => Promise<void>, kill: () => void }} stop() cancels a pending restart and stops the running
 *     dashboard; kill() does the same with SIGKILL, without waiting.
 */
function superviseDashboard(env) {
    const script = process.env.START_ALL_DASHBOARD_SCRIPT || path.join(DASHBOARD_DIR, 'server', 'index.js');
    let child = null;
    let startedAt = 0;
    let backoffMs = RESTART_BACKOFF_START_MS;
    let restarts = 0;
    let restartTimer = null;
    let stopping = false;

    /**
     * Schedules the next start after the current backoff, unless the launcher is stopping.
     * @param {string} reason Short description of how the last process ended.
     * @returns {void}
     */
    function scheduleRestart(reason) {
        if (stopping) return;
        if (Date.now() - startedAt >= STABLE_RUN_MS) backoffMs = RESTART_BACKOFF_START_MS;
        const delay = backoffMs;
        backoffMs = Math.min(backoffMs * 2, RESTART_BACKOFF_MAX_MS);
        restarts++;
        console.error(`[launcher] El dashboard terminó (${reason}). Se reinicia en ${delay / 1000} s (reinicio nº ${restarts}).`);
        restartTimer = setTimeout(() => {
            restartTimer = null;
            start();
        }, delay);
    }

    /**
     * Starts one dashboard process and wires its output and its end.
     * @returns {void}
     */
    function start() {
        if (stopping) return;
        startedAt = Date.now();
        let proc;
        try {
            proc = spawn(process.execPath, [script], { cwd: DASHBOARD_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (err) {
            scheduleRestart(`error al iniciar: ${err.message}`);
            return;
        }
        child = proc;
        prefixLines(proc.stdout, process.stdout, '[dashboard] ');
        prefixLines(proc.stderr, process.stderr, '[dashboard] ');

        let gone = false;
        /**
         * Handles the end of this process. Runs once, whether the end comes from 'exit' or from a spawn 'error'.
         * @param {number|null} code Exit code, or null.
         * @param {string} reason Short description of how the process ended.
         * @returns {void}
         */
        const onGone = (code, reason) => {
            if (gone) return;
            gone = true;
            if (child === proc) child = null;
            if (stopping) return;
            if (code === DASHBOARD_CONFIG_ERROR_CODE) {
                console.error(`[launcher] El dashboard terminó por una configuración no válida (código ${code}; ver las líneas [dashboard] anteriores). No se reinicia: corrige las variables y reinicia el servidor. El bot sigue funcionando.`);
                return;
            }
            scheduleRestart(reason);
        };
        proc.on('error', (err) => onGone(null, `error: ${err.message}`));
        proc.on('exit', (code, signal) => onGone(code, `código ${code ?? signal}`));
    }

    start();
    return {
        /**
         * Cancels a pending restart and stops the running dashboard process.
         * @returns {Promise<void>} Resolves once the dashboard has exited.
         */
        stop: () => {
            stopping = true;
            clearTimeout(restartTimer);
            restartTimer = null;
            return stopChild(child);
        },
        /**
         * Cancels a pending restart and kills the running dashboard process at once.
         * @returns {void}
         */
        kill: () => {
            stopping = true;
            clearTimeout(restartTimer);
            restartTimer = null;
            if (isRunning(child)) child.kill('SIGKILL');
        }
    };
}

/**
 * Entry point. Starts the bot, then, when it is configured, the dashboard. Stops both as described at the top of
 * this file.
 * @returns {void}
 */
function main() {
    const botScript = process.env.START_ALL_BOT_SCRIPT || path.join(ROOT, 'index.js');
    const bot = spawn(process.execPath, [botScript], { cwd: ROOT, stdio: 'inherit' });

    let dashboard = null;
    let shuttingDown = false;
    /**
     * Stops the dashboard and the bot, then exits the launcher with the given code. Runs once.
     * @param {number} exitCode Exit code of the launcher.
     * @returns {Promise<void>} Never resolves: the process exits.
     */
    const exitAll = async (exitCode) => {
        if (shuttingDown) return;
        shuttingDown = true;
        await Promise.all([dashboard ? dashboard.stop() : Promise.resolve(), stopChild(bot)]);
        process.exit(exitCode);
    };

    let botExitHandled = false;
    /**
     * Handles the end of the bot: stops the dashboard and exits with the bot's exit code, so the host restarts the
     * container. During a shutdown started by a signal, the launcher's exit code stays 0.
     * @param {number|null} code Exit code of the bot, or null when it was ended by a signal.
     * @param {string} detail Short description of how the bot ended.
     * @returns {void}
     */
    const onBotExit = (code, detail) => {
        if (botExitHandled) return;
        botExitHandled = true;
        if (shuttingDown) return;
        const exitCode = typeof code === 'number' ? code : 1;
        console.error(`[launcher] El bot terminó (${detail}). Se detiene el dashboard y el lanzador sale con código ${exitCode}.`);
        exitAll(exitCode);
    };
    bot.on('error', (err) => onBotExit(1, `error: ${err.message}`));
    bot.on('exit', (code, signal) => onBotExit(code, `código ${code ?? signal}`));

    /**
     * First SIGTERM or SIGINT: stops both children and exits with code 0. A second one kills both at once.
     * @param {string} signal Name of the signal received.
     * @returns {void}
     */
    const onSignal = (signal) => {
        if (!shuttingDown) {
            console.error(`[launcher] ${signal} recibido. Se detienen el bot y el dashboard.`);
            exitAll(0);
            return;
        }
        console.error(`[launcher] ${signal} recibido de nuevo. Se fuerza la salida.`);
        if (dashboard) dashboard.kill();
        if (isRunning(bot)) bot.kill('SIGKILL');
        process.exit(0);
    };
    process.on('SIGTERM', onSignal);
    process.on('SIGINT', onSignal);

    try {
        const dashboardEnv = buildDashboardEnv(readBotConfig());
        const skipReason = dashboardSkipReason(dashboardEnv);
        if (skipReason) {
            console.log(`[launcher] Dashboard no iniciado: ${skipReason}. Se ejecuta solo el bot.`);
        } else {
            dashboard = superviseDashboard(dashboardEnv);
        }
    } catch (err) {
        console.error(`[launcher] Dashboard no iniciado por un error del lanzador: ${err.message}. Se ejecuta solo el bot.`);
    }
}

if (require.main === module) {
    main();
}
