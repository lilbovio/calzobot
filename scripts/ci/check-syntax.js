/**
 * @file CI step: syntax-check every JavaScript file in the project.
 *
 * Runs `node --check` on each .js file (excluding node_modules and .git) and exits
 * with code 1 if any file fails to parse. Cross-platform, so it works the same on
 * the GitHub runner and on a developer's Windows machine.
 *
 * Usage: `npm run check:syntax`
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const IGNORED_DIRS = new Set(['node_modules', '.git']);

/**
 * Recursively collects .js files under a directory.
 * @param {string} dir Absolute directory path.
 * @returns {string[]} Absolute paths of every .js file found.
 */
function collectJsFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return IGNORED_DIRS.has(entry.name) ? [] : collectJsFiles(full);
        return entry.name.endsWith('.js') ? [full] : [];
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
