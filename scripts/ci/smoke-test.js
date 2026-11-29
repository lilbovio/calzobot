/**
 * @file CI step: load every bot module without connecting to Discord or MongoDB.
 *
 * Mirrors the loading rules of index.js and handlers/eventHandler.js, so a file that
 * would be skipped or crash at startup fails CI instead:
 * - every module in models/, services/, utils/ and handlers/ must load;
 * - every command in commands/<category>/ must load, have a slash `data` builder (or be
 *   a legacy function/executeMessage command that index.js wraps), and its
 *   `data.toJSON()` must succeed (this validates names, descriptions and options the
 *   same way Discord's builders do at registration time);
 * - command names must be unique (a duplicate silently overwrites another command);
 * - every file in events/ and events/auditored/ must export `name` and `execute()`.
 *
 * Nothing here logs in, opens a database connection or starts a timer: commands and
 * events only run inside execute(), which is never called.
 *
 * Usage: `npm run test:smoke`
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const errors = [];

/**
 * Lists the .js files directly inside a directory (non-recursive).
 * @param {string} rel Directory path relative to the project root.
 * @returns {string[]} Absolute file paths; empty if the directory does not exist.
 */
function jsFilesIn(rel) {
    const dir = path.join(ROOT, rel);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => path.join(dir, f));
}

/**
 * Requires a module and records a failure instead of throwing.
 * @param {string} file Absolute path of the module.
 * @returns {*} The module's exports, or undefined if loading failed.
 */
function tryRequire(file) {
    try {
        return require(file);
    } catch (err) {
        errors.push(`${path.relative(ROOT, file)}: failed to load (${err.message})`);
        return undefined;
    }
}

/* Shared modules: these are required by commands/events, but check them on their own
   so a broken helper is reported against the right file. */
for (const dir of ['models', 'services', 'utils', 'handlers']) {
    jsFilesIn(dir).forEach(tryRequire);
}

/* Commands: same folder layout and acceptance rules as index.js. */
const commandNames = new Map();
let commandCount = 0;
for (const category of fs.readdirSync(path.join(ROOT, 'commands'))) {
    for (const file of jsFilesIn(path.join('commands', category))) {
        const rel = path.relative(ROOT, file);
        const cmd = tryRequire(file);
        if (cmd === undefined) continue;
        commandCount++;

        /* index.js wraps legacy exports (a bare function, or an object with only
           executeMessage) and gives them a generated slash definition. */
        const isLegacy = typeof cmd === 'function' || (!cmd.data && typeof cmd.executeMessage === 'function');
        let name;
        if (isLegacy) {
            name = (cmd.name || path.basename(file, '.js')).toLowerCase();
        } else if (!cmd.data || typeof cmd.execute !== 'function') {
            errors.push(`${rel}: command must export data (slash builder) and execute()`);
            continue;
        } else {
            try {
                name = cmd.data.toJSON().name;
            } catch (err) {
                errors.push(`${rel}: invalid slash command definition (${err.message})`);
                continue;
            }
        }

        if (commandNames.has(name)) {
            errors.push(`${rel}: duplicate command name "${name}" (also in ${commandNames.get(name)})`);
        } else {
            commandNames.set(name, rel);
        }
    }
}

/* Events: same acceptance rule as handlers/eventHandler.js. */
const eventFiles = [...jsFilesIn('events'), ...jsFilesIn(path.join('events', 'auditored'))];
for (const file of eventFiles) {
    const event = tryRequire(file);
    if (event === undefined) continue;
    if (!event || !event.name || typeof event.execute !== 'function') {
        errors.push(`${path.relative(ROOT, file)}: event must export name and execute()`);
    }
}

if (errors.length) {
    console.error(`Smoke test failed with ${errors.length} problem(s):`);
    errors.forEach(e => console.error(`  ✗ ${e}`));
    process.exit(1);
}

console.log(`Smoke test OK: ${commandCount} commands (${commandNames.size} unique names), ${eventFiles.length} events loaded`);
/* Mongoose or discord.js may keep handles open after require; exit explicitly. */
process.exit(0);
