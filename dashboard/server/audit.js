/**
 * @file Audit trail for dashboard writes: one settingschanges document per changed key, plus a short embed in the
 * guild's log channel (guildsettings.LOG_CHANNEL_ID). Discord posting failures are ignored; database insert
 * failures are logged with the request id and do not change the HTTP response.
 */
import { SettingsChange } from './db.js';
import { postChannelMessage } from './discord.js';
import { logServerError } from './errors.js';
import { config } from './env.js';

const MAX_VALUE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4000;
const EMBED_COLOR = 0x5865f2;

/**
 * Renders a setting value for the log embed as short plain text.
 * @param {unknown} value - Stored value.
 * @returns {string} Readable, truncated text.
 */
function formatValue(value) {
    if (value === null || value === undefined) return '—';
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH)}…` : text;
}

/**
 * Records configuration changes and announces them in the log channel.
 * @param {object} params - Audit parameters.
 * @param {string} params.requestId - Request identifier for error logs.
 * @param {{id: string, tag: string}} params.actor - Who made the change.
 * @param {Array<{key: string, oldValue: unknown, newValue: unknown}>} params.changes - Only the keys that changed.
 * @param {string|null|undefined} params.logChannelId - Log channel ID from guildsettings, if set.
 * @returns {Promise<void>} Resolves when the audit writes were attempted.
 */
export async function recordChanges({ requestId, actor, changes, logChannelId }) {
    if (changes.length === 0) return;
    const now = new Date();

    try {
        await SettingsChange.insertMany(changes.map((change) => ({
            guildId: config.GUILD_ID,
            key: change.key,
            oldValue: change.oldValue ?? null,
            newValue: change.newValue ?? null,
            actorId: actor.id,
            actorTag: actor.tag,
            source: 'dashboard',
            createdAt: now
        })));
    } catch (err) {
        logServerError(requestId, err);
    }

    if (!logChannelId) return;
    /* The embed is posted in the background so a slow or rate-limited Discord never delays the HTTP response. */
    const lines = changes.map((change) => `• **${change.key}**: ${formatValue(change.oldValue)} → ${formatValue(change.newValue)}`);
    const description = lines.join('\n').slice(0, MAX_DESCRIPTION_LENGTH);
    postChannelMessage(logChannelId, {
        embeds: [{
            title: 'Configuración cambiada desde el dashboard',
            description,
            color: EMBED_COLOR,
            footer: { text: `Por ${actor.tag}` },
            timestamp: now.toISOString()
        }]
    }).catch(() => {});
}
