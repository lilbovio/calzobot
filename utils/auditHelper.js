/**
 * @file Helpers for the audit-log feature. It finds who performed a guild action (channel create, update
 * or delete; message delete, edit or bulk delete) by reading Discord's audit log, and it sends a formatted
 * embed to the channel configured as AUDITORY_CHANNEL_ID. Used by the modules in events/auditored/.
 */
const { AuditLogEvent } = require('discord.js');
const config = require('../config.json');

// Discord limita fetchAuditLogs a 5 peticiones cada 5 s por guild. Con siete
// eventos por separado el limite se agota rapido y el log deja de llegar, asi
// que se cachea la ultima consulta durante un instante.
const CACHE_MS = 1200;

/* Per-guild cache of the last fetchAuditLogs() result: guildId -> { at, logs }. The key is only the guild ID, not the action type, so a result fetched for one action type can be reused for another within CACHE_MS. */
const cache = new Map();

/**
 * Resolves the audit-log channel from config.AUDITORY_CHANNEL_ID.
 * Logs an error when the ID is set but the channel is not in the guild cache.
 * @param {import('discord.js').Guild|null} guild Guild where the event happened.
 * @returns {import('discord.js').GuildBasedChannel|null} The channel, or null when it is not set or not found.
 */
function getAuditoryChannel(guild) {
    if (!guild || !config.AUDITORY_CHANNEL_ID) return null;
    const channel = guild.channels.cache.get(config.AUDITORY_CHANNEL_ID);
    if (!channel) {
        console.error(`[auditoria] el canal ${config.AUDITORY_CHANNEL_ID} no existe en ${guild.name}. Configuralo con /set_auditory_channel.`);
        return null;
    }
    return channel;
}

/**
 * Finds the audit-log entry for a target so that the action can be attributed to a user.
 * The fetched page is cached per guild for CACHE_MS milliseconds.
 * @param {import('discord.js').Guild|null} guild Guild to query.
 * @param {object} query Search parameters.
 * @param {number} query.type AuditLogEvent value to request (for example AuditLogEvent.ChannelCreate).
 * @param {string|null} query.targetId ID of the affected channel, message or user. A falsy value returns null.
 * @returns {Promise<import('discord.js').GuildAuditLogsEntry|null>} The matching entry, or null.
 * @throws Does not throw. Errors from fetchAuditLogs (for example missing permissions) are logged and resolved as null.
 */
async function findExecutor(guild, { type, targetId }) {
    if (!guild || !targetId) return null;

    /* The bot needs the View Audit Log permission for fetchAuditLogs to succeed. */
    const key = guild.id;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_MS) {
        return pickEntry(cached.logs, type, targetId);
    }

    let logs;
    try {
        /* Only the 6 most recent entries are fetched. Discord rate-limits this call (5 requests every 5 s per guild), which is why results are cached. */
        logs = await guild.fetchAuditLogs({ type, limit: 6 });
    } catch (err) {
        console.error(`[auditoria] no se pudo leer el audit log de ${guild.name}: ${err.code || ''} ${err.message}`);
        return null;
    }

    cache.set(key, { at: Date.now(), logs });
    return pickEntry(logs, type, targetId);
}

/**
 * Picks the entry that matches targetId from an audit-log page and applies the sanity filters.
 * The type argument is accepted but not compared against entry.action; the page is assumed to hold only entries of that type.
 * Because the cache is keyed by guild only, a page fetched for another type can be reused here, giving null or the wrong action's executor.
 * Filters: the executorId === target.botId check is dead code (no requested target type has botId, and executorId is a string or null),
 * so the bot's own entries are removed only by the CLIENT_ID check. Entries older than 10 s are ignored.
 * @param {import('discord.js').GuildAuditLogs} logs Fetched audit-log collection.
 * @param {number} type AuditLogEvent value that was requested (not used in the comparison).
 * @param {string} targetId ID of the affected target.
 * @returns {import('discord.js').GuildAuditLogsEntry|null} The entry, or null when nothing acceptable matches.
 */
function pickEntry(logs, type, targetId) {
    // targetId null cubre las entradas que no apuntan a nada concreto.
    const entry = logs.entries.find(item => item.targetId === targetId || item.target?.id === targetId);
    if (!entry) return null;
    // El propio bot no genera registros de auditoria: si aparece, el evento
    // lo disparo otra cosa o es un cambio de estado, no una accion de alguien.
    if (entry.executorId === entry.target?.botId) return null;
    /* Ignore entries older than 10 s so that an old audit entry is not blamed for the current event. */
    if (entry.createdTimestamp < Date.now() - 10000) return null;
    if (entry.executor?.bot && entry.executorId === config.CLIENT_ID) return null;
    return entry;
}

/**
 * Sends an embed to the audit-log channel.
 * @param {import('discord.js').Guild|null} guild Guild that owns the audit channel.
 * @param {object} embed Embed object, usually produced by buildEmbed().
 * @returns {Promise<boolean>} true when the message was sent. false when there is no channel or sending failed (the error is logged).
 */
async function sendAudit(guild, embed) {
    const channel = getAuditoryChannel(guild);
    if (!channel) return false;
    if (!channel.isTextBased?.() && !channel.send) return false;
    try {
        await channel.send({ embeds: [embed] });
        return true;
    } catch (err) {
        console.error(`[auditoria] no se pudo enviar a #${channel.name}: ${err.code || ''} ${err.message}`);
        return false;
    }
}

/**
 * Builds a plain embed object for the audit log. When the executor is known, the description starts with a
 * mention of that user and the author field is set to the user.
 * @param {object} options Embed parts.
 * @param {import('discord.js').User|null} [options.executor] User who performed the action, if known.
 * @param {number} options.color Embed color as an integer.
 * @param {string} options.description Text shown after the mention.
 * @param {string} options.footer Footer text.
 * @returns {object} Embed-shaped object (not an EmbedBuilder), ready for channel.send({ embeds: [...] }).
 */
function buildEmbed({ executor, color, description, footer }) {
    return {
        color,
        description: executor ? `<@${executor.id}> ${description}` : description,
        author: executor ? { name: executor.username, icon_url: executor.displayAvatarURL() } : undefined,
        footer: { text: footer },
        timestamp: new Date().toISOString()
    };
}

/* Public API used by events/auditored/*.js. AuditLogEvent is re-exported as a convenience. */
module.exports = {
    AuditLogEvent,
    getAuditoryChannel,
    findExecutor,
    sendAudit,
    buildEmbed
};
