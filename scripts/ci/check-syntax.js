/**
 * @file CI step: syntax-check every JavaScript file in the project.
 *
 * Runs `node --check` on each .js and .mjs file (excluding node_modules, .git and the dashboard's TypeScript
 * frontend) and exits with code 1 if any file fails to parse. Cross-platform, so it works the same on
 * the GitHub runner and on a developer's Windows machine.
 *
 * The dashboard backend (dashboard/server, dashboard/test) is ES modules: `node --check` picks the module
 * type from the nearest package.json (dashboard/package.json has "type": "module"), so no special handling is needed.
 * dashboard/web is TypeScript/TSX, checked by `tsc -p web --noEmit` in the Dashboard CI job, and its build output
 * (dashboard/web/dist) is generated code, so both are skipped here.
 *
 * Usage: `npm run check:syntax`
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const IGNORED_DIRS = new Set(['node_modules', '.git']);
/* Folders skipped as a whole, relative to the repo root with forward slashes. */
const IGNORED_PATHS = new Set(['dashboard/web', 'dashboard/web/dist']);
const JS_EXTENSIONS = ['.js', '.mjs'];

/**
 * Recursively collects JavaScript files under a directory.
 * @param {string} dir Absolute directory path.
 * @returns {string[]} Absolute paths of every .js or .mjs file found outside the ignored folders.
 */
function collectJsFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            const rel = path.relative(ROOT, full).split(path.sep).join('/');
            return IGNORED_DIRS.has(entry.name) || IGNORED_PATHS.has(rel) ? [] : collectJsFiles(full);
        }
        return JS_EXTENSIONS.some(ext => entry.name.endsWith(ext)) ? [full] : [];
    });
}

const files = collectJsFiles(ROOT);
let failed = 0;

for (const file of files) {
    try {
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
        failed++;
        console.error(`✗ ${path.relative(ROOT, file)}\n${err.stderr.toString()}`);
    }
}

console.log(`Syntax check: ${files.length - failed}/${files.length} files OK`);
process.exit(failed ? 1 : 0);
