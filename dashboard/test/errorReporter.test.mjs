/**
 * @file Tests for the error reporter (run with `npm test` in dashboard/).
 *
 * Covers deduplication, the hourly DM cap with its summary, secret scrubbing, the attachment path for long reports and
 * the absence of recursion when the sender fails. The sender and the clock are injected, so no Discord request, DM or
 * real wait happens. install() is never called here. Every check prints ok/FAIL; the process exits 1 on any failure.
 */
const DASH = new URL('../', import.meta.url).href;
/* Fake token, assembled at runtime so secret scanners don't flag the source file. */
const FAKE_TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDe', 'abcdefghijklmnopqrstuvwxyz0123'].join('.');
const FAKE_MONGO = 'mongodb+srv://user:pass@host/db';
const FAKE_SESSION = 'fakesessionsecretvalue123456';
/* Set before the server modules are imported (they validate env at load). */
Object.assign(process.env, {
    SERVER_PORT: '3999', PUBLIC_URL: 'http://localhost', MONGO_URI: FAKE_MONGO,
    DISCORD_CLIENT_ID: '100000000000000009', DISCORD_CLIENT_SECRET: 'clientsecretvalue', DISCORD_BOT_TOKEN: FAKE_TOKEN,
    GUILD_ID: '100000000000000001', OWNER_ID: '100000000000000002', SESSION_SECRET: 'x'.repeat(40), TRUST_PROXY: '1', DEFAULT_PREFIX: 'c!'
});

const { createErrorReporter, scrubText, collectSecrets } = await import(DASH + 'server/errorReporter.js');

let failures = 0;
/**
 * Prints one check result and counts failures.
 * @param {string} name - Check name.
 * @param {boolean} ok - Whether the check passed.
 * @param {string} [detail] - Extra text printed on failure.
 * @returns {void}
 */
function check(name, ok, detail = '') {
    if (ok) {
        console.log(`ok   ${name}`);
    } else {
        failures += 1;
        console.log(`FAIL ${name} ${detail}`);
    }
}

const HOUR = 60 * 60 * 1000;
const ENV = {
    DISCORD_BOT_TOKEN: FAKE_TOKEN,
    MONGO_URI: FAKE_MONGO,
    SESSION_SECRET: FAKE_SESSION,
    DISCORD_CLIENT_SECRET: 'clientsecretvalue',
    SOME_API_KEY: 'abcdefgh12345',
    SHORT_KEY: 'abc'
};

/**
 * Creates a reporter with a fake sender, a manual clock and a silent logger.
 * @param {{send?: Function}} [overrides] - Replacement sender.
 * @returns {{reporter: object, sent: object[], logs: unknown[][], clock: {now: number}}} Test harness.
 */
function harness(overrides = {}) {
    const sent = [];
    const logs = [];
    const clock = { now: 1_000_000 };
    const reporter = createErrorReporter({
        send: overrides.send ?? (async (message) => { sent.push(message); }),
        clock: () => clock.now,
        log: (...args) => logs.push(args),
        env: ENV,
        processInfo: () => ({ uptimeS: 1, rssMb: '1.0', heapMb: '1.0', node: 'v24', build: 'commit test' })
    });
    return { reporter, sent, logs, clock };
}

/**
 * Serializes a sent message so tests can search it for text.
 * @param {object} message - Message passed to the sender.
 * @returns {string} JSON text including the attachment content.
 */
function asText(message) {
    return JSON.stringify(message) + (message.file ? message.file.content : '');
}

/* Deduplication */
{
    const h = harness();
    const event = { kind: 'error-servidor', message: 'TypeError: fallo en 123456789012345678', stack: 'Error\n    at foo (file.js:10:5)' };
    await h.reporter.report(event);
    await h.reporter.report({ ...event, message: 'TypeError: fallo en 999999999999999999' });
    await h.reporter.report(event);
    check('dedupe: repeats within 60 min are not sent', h.sent.length === 1, `sent=${h.sent.length}`);

    h.clock.now += HOUR + 1;
    await h.reporter.report(event);
    check('dedupe: first DM after the window is sent again', h.sent.length === 2, `sent=${h.sent.length}`);
    const note = asText(h.sent[1]);
    check('dedupe: note says how many repeats', note.includes('Se repitió 2 veces en la última hora'), note.slice(0, 200));

    await h.reporter.report({ kind: 'error-servidor', message: 'Otro error distinto', stack: 'Error\n    at bar (other.js:1:1)' });
    check('dedupe: different fingerprint is sent', h.sent.length === 3, `sent=${h.sent.length}`);
}

/* Cap and summary */
{
    const h = harness();
    for (let i = 0; i < 12; i += 1) {
        await h.reporter.report({ kind: 'error-servidor', message: `Fallo tipo ${i} ${'abcdefghij'.repeat(i + 1)}`, stack: `Error\n    at fn${i} (a.js:1:1)` });
    }
    check('cap: at most 10 DMs in the rolling hour', h.sent.length === 10, `sent=${h.sent.length}`);

    h.clock.now += HOUR + 1;
    await h.reporter.report({ kind: 'error-servidor', message: 'Fallo nuevo', stack: 'Error\n    at nuevo (n.js:1:1)' });
    check('cap: summary DM sent when slots free up', h.sent.length === 12, `sent=${h.sent.length}`);
    check('cap: summary says how many were omitted', asText(h.sent[10]).includes('Se omitieron 2 errores'), asText(h.sent[10]).slice(0, 200));
    check('cap: the new error follows the summary', asText(h.sent[11]).includes('Fallo nuevo'));
}

/* Scrubbing */
{
    const h = harness();
    const dirty = [
        `Token ${FAKE_TOKEN} usado`,
        `conexión ${FAKE_MONGO} fallida`,
        'Cookie: calzbot.sid=s%3Aabcdef.ghijkl; otra=1',
        'Authorization: Bot abcdefghijklmnopqrstuvwxyz',
        `secreto de sesión ${FAKE_SESSION}`,
        'valor SOME_API_KEY=abcdefgh12345 y corto abc'
    ].join('\n');
    await h.reporter.report({ kind: 'error-servidor', message: dirty, stack: `Error\n    at x (x.js:1:1)\n    header ${FAKE_TOKEN}` });
    const text = asText(h.sent[0]);
    check('scrub: bot token removed', !text.includes(FAKE_TOKEN));
    check('scrub: mongo URI and credentials removed', !text.includes('user:pass') && !text.includes(FAKE_MONGO));
    check('scrub: cookie header removed', !text.includes('s%3Aabcdef') && !text.includes('otra=1'));
    check('scrub: authorization value removed', !text.includes('abcdefghijklmnopqrstuvwxyz'));
    check('scrub: session secret removed', !text.includes(FAKE_SESSION));
    check('scrub: env key matching KEY removed', !text.includes('abcdefgh12345'));
    check('scrub: short env value kept (length < 8)', text.includes('abc'));
    check('scrub: placeholder shown', text.includes('[REDACTADO]'));

    const standalone = scrubText('Cookie: __Host-calzbot.oauth=abc123def456; x=1', []);
    check('scrub: __Host oauth cookie value removed', !standalone.includes('abc123def456'), standalone);
    check('scrub: collectSecrets picks explicit and matching keys and URL-encoded forms (SHORT_KEY excluded)',
        collectSecrets(ENV).length === 6 && collectSecrets(ENV).includes(encodeURIComponent(FAKE_MONGO)), JSON.stringify(collectSecrets(ENV)));

    const newToken = ['MTEyMzQ1Njc4OTAxMjM0NTY3OA', 'Gh1jKl', 'abcdefghijklmnopqrstuvwxyz0123456789AB'].join('.');
    check('scrub: new 26-character token format removed', !scrubText(`x ${newToken} y`, []).includes('abcdefghijklmnop'));
    check('scrub: URL-encoded secret removed', !scrubText(`q=${encodeURIComponent('se/cr+et&value')}`, collectSecrets({ API_SECRET: 'se/cr+et&value' })).includes('se%2Fcr'));
    check('scrub: URL-encoded mongo URI removed', !scrubText('u=mongodb%2Bsrv%3A%2F%2Fuser%3Apw%40h.example.com', []).includes('user%3Apw'));
    const atlas = 'MongoServerSelectionError: connect ECONNREFUSED ac-abc-shard-00-01.zzzzz.mongodb.net:27017';
    check('scrub: MongoDB Atlas host removed', !scrubText(atlas, []).includes('zzzzz'), scrubText(atlas, []));
    check('scrub: MONGO_URI host from env removed', !scrubText('getaddrinfo ENOTFOUND db1.internal.example', collectSecrets({ MONGO_URI: 'mongodb://u:p@db1.internal.example:27017/x' })).includes('internal.example'));
    const inspected = "{ headers: { Authorization: 'Bot shortvalue', 'User-Agent': 'x' }, rawHeaders: [ 'authorization', 'Bearer abc' ] }";
    const cleanInspect = scrubText(inspected, []);
    check('scrub: util.inspect header values removed', !cleanInspect.includes('shortvalue') && !cleanInspect.includes('Bearer abc'), cleanInspect);
    check('scrub: secret query parameter removed', !scrubText('GET /auth/callback?code=abc123xyz&state=1', []).includes('abc123xyz'));
    check('scrub: plain text kept', scrubText("TypeError: Cannot read properties of undefined (reading 'id')", []) === "TypeError: Cannot read properties of undefined (reading 'id')");
}

/* Summary timer: delivered when the hourly window frees, without a new error */
{
    const timers = [];
    const sent = [];
    const clock = { now: 5_000_000 };
    const reporter = createErrorReporter({
        send: async (message) => { sent.push(message); },
        clock: () => clock.now,
        log: () => {},
        env: ENV,
        processInfo: () => ({ uptimeS: 1, rssMb: '1.0', heapMb: '1.0', node: 'v24', build: 'commit test' }),
        setTimer: (fn, ms) => timers.push({ fn, ms })
    });
    for (let i = 0; i < 12; i += 1) {
        await reporter.report({ kind: 'error-servidor', message: `Fallo ${'xyz'.repeat(i + 1)}`, stack: `Error\n    at f${'q'.repeat(i)} (a.js:1:1)` });
    }
    check('summary timer: armed once with the time left in the window', timers.length === 1 && timers[0].ms === HOUR, JSON.stringify(timers.map((t) => t.ms)));
    clock.now += HOUR;
    timers[0].fn();
    await new Promise((resolve) => setTimeout(resolve, 20));
    check('summary timer: summary sent by the timer', sent.length === 11 && asText(sent[10]).includes('Se omitieron 2 errores'), `sent=${sent.length}`);
    check('summary timer: counters reset', reporter.state().omitted === 0 && !reporter.state().summaryArmed);
}

/* Owner DMs closed (50007): one attempt, one-hour pause, reports counted, summary after the pause */
{
    const timers = [];
    let attempts = 0;
    let closed = true;
    const sent = [];
    const clock = { now: 9_000_000 };
    const reporter = createErrorReporter({
        send: async (message) => {
            attempts += 1;
            if (closed) {
                const err = new Error('Discord respondió con estado 403 (código 50007)');
                err.status = 403;
                err.code = 50007;
                throw err;
            }
            sent.push(message);
        },
        clock: () => clock.now,
        log: () => {},
        env: ENV,
        processInfo: () => ({ uptimeS: 1, rssMb: '1.0', heapMb: '1.0', node: 'v24', build: 'commit test' }),
        setTimer: (fn, ms) => timers.push({ fn, ms })
    });
    await reporter.report({ kind: 'error-servidor', message: 'uno', stack: 'Error\n    at a (a.js:1:1)' });
    for (const word of ['dos', 'tres', 'cuatro']) {
        await reporter.report({ kind: 'error-servidor', message: word, stack: `Error\n    at ${word} (a.js:1:1)` });
    }
    check('50007: a single send attempt', attempts === 1, `attempts=${attempts}`);
    check('50007: paused one hour, later reports counted', reporter.state().pausedUntil === clock.now + HOUR && reporter.state().omitted === 4, JSON.stringify(reporter.state()));
    check('50007: summary timer armed for the end of the pause', timers.length === 1 && timers[0].ms === HOUR, JSON.stringify(timers.map((t) => t.ms)));
    closed = false;
    clock.now += HOUR;
    timers[0].fn();
    await new Promise((resolve) => setTimeout(resolve, 20));
    check('50007: summary sent after the pause', sent.length === 1 && asText(sent[0]).includes('Se omitieron 4 errores'), `sent=${sent.length}`);
}

/* 429: one-minute pause */
{
    const clock = { now: 20_000_000 };
    const reporter = createErrorReporter({
        send: async () => { const err = new Error('429'); err.status = 429; throw err; },
        clock: () => clock.now,
        log: () => {},
        env: ENV,
        processInfo: () => ({ uptimeS: 1, rssMb: '1.0', heapMb: '1.0', node: 'v24', build: 'commit test' }),
        setTimer: () => {}
    });
    await reporter.report({ kind: 'error-servidor', message: 'limitado', stack: '' });
    check('429: paused one minute', reporter.state().pausedUntil === clock.now + 60_000, JSON.stringify(reporter.state()));
}

/* Deduplication map stays bounded */
{
    const clock = { now: 30_000_000 };
    const reporter = createErrorReporter({
        send: async () => {},
        clock: () => clock.now,
        log: () => {},
        env: ENV,
        processInfo: () => ({ uptimeS: 1, rssMb: '1.0', heapMb: '1.0', node: 'v24', build: 'commit test' }),
        setTimer: () => {}
    });
    for (let i = 0; i < 700; i += 1) {
        clock.now += 10 * 60 * 1000;
        await reporter.report({ kind: 'error-servidor', message: `único ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'w'.repeat(i % 40)}${'z'.repeat(Math.floor(i / 40))}`, stack: '' });
    }
    check('dedupe map: at most 500 fingerprints', reporter.state().seen <= 500, `seen=${reporter.state().seen}`);
}

/* Long report goes to an attachment, short report to a code block */
{
    const h = harness();
    await h.reporter.report({ kind: 'error-servidor', message: 'corto', stack: 'Error\n    at a (a.js:1:1)' });
    check('short report: no attachment', h.sent[0].file === null);
    check('short report: code block field', h.sent[0].embeds[0].fields.some((f) => f.name === 'Detalle' && f.value.startsWith('```')));

    const longStack = Array.from({ length: 60 }, (_, i) => `    at fn${i} (/app/file${i}.js:${i}:1)`).join('\n');
    await h.reporter.report({ kind: 'error-servidor', message: 'largo', stack: `Error\n${longStack}` });
    const message = h.sent[1];
    check('long report: attachment present', message.file !== null && message.file.filename.endsWith('.txt'));
    check('long report: attachment has the full stack', message.file.content.includes('file59.js'));
    check('long report: no code block field', message.embeds[0].fields.some((f) => f.name === 'Detalle' && f.value.includes('archivo adjunto')));
    check('embed is red and titled', message.embeds[0].color === 0xe74c3c && message.embeds[0].title === '🚨 Error en el panel web');
}

/* No recursion when the sender fails */
{
    let calls = 0;
    let reporterRef;
    const h = harness({
        send: async () => {
            calls += 1;
            reporterRef.report({ kind: 'nested', message: 'dentro del envío' });
            throw new Error('fallo de Discord');
        }
    });
    reporterRef = h.reporter;
    let rejected = false;
    try {
        await h.reporter.report({ kind: 'error-servidor', message: 'primero' });
    } catch {
        rejected = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    check('no recursion: sender called once', calls === 1, `calls=${calls}`);
    check('no recursion: report never rejects', !rejected);
    check('no recursion: failure goes to the logger only', h.logs.length === 1 && String(h.logs[0][0]).includes('No se pudo enviar'), JSON.stringify(h.logs));
}

if (failures > 0) {
    console.log(`\n${failures} comprobación(es) fallaron.`);
    process.exit(1);
}
console.log('\nTodas las comprobaciones del reporte de errores pasaron.');
