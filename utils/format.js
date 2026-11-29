/**
 * @file Display formatting helpers for embeds and messages: coin amounts with the server's coin emoji,
 * percentages, multipliers, durations, Discord timestamps and truncation. Used by commands/economy/*.js
 * and utils/economyErrors.js. Pure functions, no I/O.
 */
const config = require('../config.json');

/* Argentine Spanish locale: "." groups thousands. Callers floor values first, so no decimals are shown. */
const COIN_FORMAT = new Intl.NumberFormat('es-AR');

// Emoji de moneda del servidor. Si falta el ID en config se cae a uno unicode
// para que los embed nunca muestren "undefined" ni queden sin simbolo.
const COIN_EMOJI = config.COIN_EMOJI_ID
    ? `<:${config.COIN_EMOJI_NAME || 'coin'}:${config.COIN_EMOJI_ID}>`
    : '\u{1FA99}';

/**
 * Formats an amount of coins as a whole number with thousands grouping (for example 1.234.567).
 * Fractions are dropped with Math.floor and negative values are clamped to 0.
 * @param {number|null|undefined} value Amount. Falsy values become 0.
 * @returns {string} The number without the coin emoji.
 */
function formatCoins(value) {
    return COIN_FORMAT.format(Math.max(0, Math.floor(value || 0)));
}

/**
 * Formats an amount with the coin emoji in front (for example "<:coin:ID> 1.234").
 * @param {number|null|undefined} value Amount in coins.
 * @returns {string} Text ready for embeds and messages.
 */
function coin(value) {
    return `${COIN_EMOJI} ${formatCoins(value)}`;
}

// Barra de proportion para mostrar que parte del pool lleva cada opcion.
/**
 * Draws a text progress bar with block characters.
 * @param {number} ratio Share between 0 and 1. Values outside that range are clamped, and non-finite values count as 0.
 * @param {number} [width=14] Total number of cells.
 * @returns {string} Inline code span with filled cells (full block) and empty cells (light shade).
 */
function shareBar(ratio, width = 14) {
    const safe = Number.isFinite(ratio) ? Math.min(Math.max(ratio, 0), 1) : 0;
    const filled = Math.round(safe * width);
    return `\`${'\u2588'.repeat(filled)}${'\u2591'.repeat(width - filled)}\``;
}

/**
 * Formats a payout multiplier, for example 2.5 becomes "2.50x".
 * @param {number|null|undefined} multiplier Payout multiplier.
 * @returns {string} The formatted value, or an em dash when the input is missing or not finite.
 */
function formatOdds(multiplier) {
    if (multiplier === null || multiplier === undefined || !Number.isFinite(multiplier)) return '—';
    return `${multiplier.toFixed(2)}x`;
}

/**
 * Formats a 0-1 ratio as a percentage with one decimal, for example 0.125 becomes "12.5%".
 * @param {number} ratio Ratio between 0 and 1.
 * @returns {string} The percentage, or an em dash when the input is not finite.
 */
function formatPercent(ratio) {
    if (!Number.isFinite(ratio)) return '—';
    return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * Formats a duration in milliseconds as a compact string such as "2d 3h 5m". Seconds are shown only when
 * there are no days and no hours.
 * @param {number} ms Duration in milliseconds.
 * @returns {string} The duration, or "0s" for zero, negative or non-finite input.
 */
function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0s';
    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (!days && !hours) parts.push(`${seconds}s`);
    return parts.join(' ');
}

/**
 * Describes how long until a moment in the future.
 * @param {Date|string|number|null|undefined} target Target instant. A falsy value means "available now".
 * @returns {string} "ahora" when there is no target or it has already passed, otherwise the formatDuration() result.
 */
function formatRemaining(target) {
    if (!target) return 'ahora';
    const ms = new Date(target).getTime() - Date.now();
    if (ms <= 0) return 'ahora';
    return formatDuration(ms);
}

/**
 * Builds a Discord dynamic timestamp that each viewer sees in their own time zone (full date and time format).
 * @param {Date|string|number|null|undefined} target Instant to show. Falsy values produce an em dash.
 * @returns {string} Markup in the form "<t:UNIX:f>". An invalid date produces "NaN" inside the markup.
 */
function timestamp(target) {
    return target ? `<t:${Math.floor(new Date(target).getTime() / 1000)}:f>` : '—';
}

/**
 * Same as timestamp() but uses Discord's relative format (:R), which shows text like "in 2 hours".
 * @param {Date|string|number|null|undefined} target Instant to show. Falsy values produce an em dash.
 * @returns {string} Markup in the form "<t:UNIX:R>", or an em dash when target is falsy.
 */
function relativeTimestamp(target) {
    return target ? `<t:${Math.floor(new Date(target).getTime() / 1000)}:R>` : '—';
}

/**
 * Shortens text to at most max characters and adds an ellipsis when it is cut.
 * @param {*} text Value to shorten. It is converted with String(); null and undefined become "".
 * @param {number} max Maximum length, including the ellipsis.
 * @returns {string} The original text or the shortened text. When max is 0 the result is just the ellipsis.
 */
function truncate(text, max) {
    const value = String(text || '');
    if (value.length <= max) return value;
    return `${value.slice(0, Math.max(0, max - 1))}…`;
}

/* Public formatting helpers. COIN_EMOJI is the emoji markup built from config.json, or a unicode coin when no emoji ID is configured. */
module.exports = {
    COIN_EMOJI,
    coin,
    shareBar,
    formatCoins,
    formatOdds,
    formatPercent,
    formatDuration,
    formatRemaining,
    timestamp,
    relativeTimestamp,
    truncate
};
