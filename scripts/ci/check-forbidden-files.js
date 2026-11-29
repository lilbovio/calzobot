/**
 * @file CI step: fail if secrets or archives are tracked by git.
 *
 * The repo has already had a .git.zip backup and a tokens.txt committed in the past
 * (see the commit history), so this guards against it happening again. It checks
 * the files git tracks, not the working tree, so local ignored files are fine.
 *
 * Usage: `npm run check:files`
 */
const { execFileSync } = require('child_process');

/** Patterns that must never be committed. */
const FORBIDDEN = [
    { pattern: /(^|\/)\.env(\..+)?$/, reason: 'environment file with secrets' },
    { pattern: /(^|\/)tokens\.txt$/, reason: 'token file' },
    { pattern: /\.(zip|rar|7z|tar|gz|tgz)$/i, reason: 'archive (may contain secrets or a repo backup)' },
    { pattern: /\.(pem|key|p12|pfx)$/i, reason: 'private key or certificate' }
];
/* Example env files are documentation, not secrets. */
const ALLOWED = [/(^|\/)\.env\.example$/];

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const hits = tracked.flatMap(file => {
    if (ALLOWED.some(re => re.test(file))) return [];
    const rule = FORBIDDEN.find(r => r.pattern.test(file));
    return rule ? [`${file}: ${rule.reason}`] : [];
});

if (hits.length) {
    console.error('Forbidden files are tracked by git:');
    hits.forEach(h => console.error(`  ✗ ${h}`));
    console.error('Remove them with `git rm --cached <file>` and add them to .gitignore.');
    process.exit(1);
}

console.log(`Forbidden files check OK (${tracked.length} tracked files)`);
