/**
 * @file Runtime writes to config.json. updateConfig() re-reads config.json from disk, applies only the
 * given keys, writes the file atomically (temp file + rename), and then updates the cached object returned
 * by require('../config.json'), so every module that holds that object sees the change without a restart.
 *
 * What is written: only the disk copy plus the given keys. The cached require object is never serialized,
 * so anything another module adds to it at runtime cannot reach the file. (index.js copies config.json into
 * its own object before adding TOKEN and MONGO_URI, so the secrets are not on the cached object anyway.)
 *
 * Format: the file is edited in place when possible. An existing key whose value is a string, number,
 * boolean or null has only that value replaced, and a new key is appended before the closing brace, so the
 * rest of the file (indentation, line endings, trailing newline, hand formatting) stays byte for byte the
 * same and the owner's git diff stays small. Anything else falls back to a full JSON.stringify that uses the
 * indentation, line ending (CRLF or LF), trailing newline and BOM detected from the file that was read.
 *
 * Writes are serialized through a promise queue, so two commands saving at the same time cannot lose
 * each other's update.
 */
const fs = require('fs');
const path = require('path');

/* Always resolved from this file, never from process.cwd(). */
const CONFIG_PATH = path.join(__dirname, '..', 'config.json');
const TMP_PATH = `${CONFIG_PATH}.tmp`;

/* On Windows, renaming over a file that another process (editor, antivirus, backup tool) has open can fail briefly. */
const RENAME_ATTEMPTS = 3;
const RENAME_RETRY_MS = 100;
const RETRYABLE_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/* The same module object that every other file gets from require('../config.json'). Only assigned to, never written to disk. */
const cached = require('../config.json');

/* Tail of the write queue. A failed write does not stop later writes from running. */
let queue = Promise.resolve();

/**
 * Saves the given keys to config.json and to the cached config object.
 * Keys not listed in changes keep the value currently stored on disk.
 * @param {Object<string, *>} changes Map of config key to new value, for example { TICKETS_CATEGORY_ID: '123' }.
 * @returns {Promise<void>} Resolves after the file is written and the cached object is updated.
 * @throws {Error} If changes is not an object, the file cannot be read or parsed, or the write fails. The cached object is not changed in that case.
 */
function updateConfig(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
        return Promise.reject(new TypeError('updateConfig espera un objeto con las claves a cambiar.'));
    }
    const run = queue.then(() => writeChanges(changes));
    queue = run.catch(() => {});
    return run;
}

/**
 * Detects how config.json is formatted, so a rewrite keeps the same style.
 * @param {string} raw File content as read from disk.
 * @returns {{bom: boolean, body: string, eol: string, indent: string, finalNewline: boolean}} body is raw without the BOM.
 */
function detectFormat(raw) {
    const bom = raw.charCodeAt(0) === 0xfeff;
    const body = bom ? raw.slice(1) : raw;
    const eol = body.includes('\r\n') ? '\r\n' : '\n';
    /* Indentation of the first key, the line right after the opening brace. */
    const match = /^\s*\{[ \t]*\r?\n([ \t]+)"/.exec(body);
    const indent = match ? match[1] : '    ';
    const finalNewline = /\n$/.test(body);
    return { bom, body, eol, indent, finalNewline };
}

/**
 * True for values that JSON writes as a single token (no nested structure).
 * @param {*} value Value to check.
 * @returns {boolean} True for string, finite number, boolean and null.
 */
function isScalar(value) {
    return value === null || typeof value === 'string' || typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Escapes a string for use inside a regular expression.
 * @param {string} text Literal text.
 * @returns {string} Escaped text.
 */
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies the changes to the file text without reformatting it. Returns null when that is not possible,
 * and the caller then does a full rewrite. The result is always checked by parsing it.
 * @param {string} body File content without BOM.
 * @param {object} original Parsed content of body.
 * @param {Object<string, *>} changes Keys to set.
 * @param {{eol: string, indent: string}} format Detected format, used for appended keys.
 * @returns {string|null} New file content, or null.
 */
function patchInPlace(body, original, changes, format) {
    let text = body;
    for (const [key, value] of Object.entries(changes)) {
        if (!isScalar(value)) return null;
        const keyText = JSON.stringify(key);
        if (Object.prototype.hasOwnProperty.call(original, key)) {
            if (!isScalar(original[key])) return null;
            /* The key and its current value as JSON writes them. It must occur exactly once. */
            const pattern = new RegExp(`(${escapeRegExp(keyText)}\\s*:\\s*)${escapeRegExp(JSON.stringify(original[key]))}`, 'g');
            const hits = text.match(pattern);
            if (!hits || hits.length !== 1) return null;
            text = text.replace(pattern, (whole, head) => head + JSON.stringify(value));
        } else {
            /* New key: appended after the last value, before the closing brace of the top-level object. */
            const close = text.lastIndexOf('}');
            if (close < 0) return null;
            const before = text.slice(0, close).replace(/\s+$/, '');
            if (before.endsWith('{')) return null;
            const tail = text.slice(before.length);
            text = `${before},${format.eol}${format.indent}${keyText}: ${JSON.stringify(value)}${tail}`;
        }
    }
    return text;
}

/**
 * Renames the temp file over config.json, retrying briefly on the transient errors Windows gives for open files.
 * @returns {Promise<void>} Resolves after the rename.
 * @throws {Error} The last rename error.
 */
async function renameWithRetry() {
    for (let attempt = 1; ; attempt += 1) {
        try {
            await fs.promises.rename(TMP_PATH, CONFIG_PATH);
            return;
        } catch (err) {
            if (attempt >= RENAME_ATTEMPTS || !RETRYABLE_CODES.has(err.code)) throw err;
            await new Promise(resolve => setTimeout(resolve, RENAME_RETRY_MS));
        }
    }
}

/**
 * Performs one read-modify-write cycle. Only called through updateConfig(), which serializes calls.
 * @param {Object<string, *>} changes Keys to set.
 * @returns {Promise<void>} Resolves after the rename and the cache update.
 * @throws {Error} Propagates read, parse, write or rename errors.
 */
async function writeChanges(changes) {
    const raw = await fs.promises.readFile(CONFIG_PATH, 'utf8');
    const format = detectFormat(raw);
    let original;
    try {
        original = JSON.parse(format.body);
    } catch (err) {
        /* Nothing is written: a broken file must be fixed by hand, not overwritten. */
        throw new Error(`config.json no es JSON válido (${CONFIG_PATH}): ${err.message}`, { cause: err });
    }
    if (!original || typeof original !== 'object' || Array.isArray(original)) {
        throw new Error(`config.json tiene que contener un objeto JSON (${CONFIG_PATH}).`);
    }
    const expected = Object.assign(JSON.parse(format.body), changes);
    const expectedJson = JSON.stringify(expected);

    let text = patchInPlace(format.body, original, changes, format);
    /* The in-place edit is used only if it parses to exactly the expected content (same keys, same order). */
    if (text !== null) {
        try {
            if (JSON.stringify(JSON.parse(text)) !== expectedJson) text = null;
        } catch {
            text = null;
        }
    }
    if (text === null) {
        text = JSON.stringify(expected, null, format.indent);
        if (format.eol !== '\n') text = text.replace(/\n/g, format.eol);
        if (format.finalNewline) text += format.eol;
    }
    if (format.bom) text = `﻿${text}`;

    try {
        await fs.promises.writeFile(TMP_PATH, text, 'utf8');
        await renameWithRetry();
    } catch (err) {
        /* Best effort: remove the temp file so a stale copy is not left next to config.json. */
        await fs.promises.unlink(TMP_PATH).catch(() => {});
        throw err;
    }

    /* Only after the file is on disk, so the cache never holds a value that was not saved. */
    Object.assign(cached, changes);
}

module.exports = { updateConfig };
