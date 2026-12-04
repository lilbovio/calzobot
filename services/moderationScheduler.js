/**
 * @file Moderation scheduler. Releases jailed members (Jail.liberacion has passed) and lifts temporary
 * bans (TempBan.expiresAt has passed). It is the only place that releases a jail automatically; /free
 * uses releaseJail() too.
 *
 * Why the due times are stored in MongoDB and polled, instead of using setTimeout:
 *  - an in-memory timer is lost on every restart or crash, so jailed users would stay jailed and
 *    temporary bans would never be lifted;
 *  - setTimeout takes a signed 32-bit delay (about 24.8 days). Longer delays fire immediately.
 * Polling once a minute against the stored times survives restarts and has no duration limit.
 *
 * Exports:
 *  - start(client):          called once from events/moderationScheduler.js on ready. Idempotent.
 *  - processDue(client):     one pass over every due record. Called by start() on each tick.
 *  - releaseJail(guild, record, { reason }): releases one jail; shared with commands/moderation/free.js.
 *  - applyJailState(member, record): puts a jailed member back into the jail roles; used by
 *    events/jailRejoin.js when a jailed member rejoins.
 *  - jailRoleIds(hasPersistent) and PERSISTENT_ROLE_ID: the jail role list, shared with jail.js.
 *  - isReleasing(guildId, userId): true while releaseJail() restores a member's roles; read by events/jailRoleGuard.js.
 *
 * While the database is disconnected, a tick is skipped (one warning when it goes down, one when it is back),
 * so an outage does not produce an error every minute.
 */
const { EmbedBuilder } = require('discord.js');
const mongoose = require('mongoose');
const Jail = require('../models/jailSchema');
const TempBan = require('../models/tempBanSchema');
const config = require('../config.json');

/* How often processDue() runs, in milliseconds. */
const CHECK_INTERVAL_MS = 60 * 1000;

/* Rejected automatic releases (see isRejectedByDiscord) before stopping retries and notifying LOG_CHANNEL_ID. */
const MAX_RELEASE_ATTEMPTS = 3;

/* Discord error codes: 10007 = Unknown Member, 10026 = Unknown Ban (the user is not banned). */
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_BAN = 10026;

/* Handle returned by setInterval; null until start() runs. Used to keep start() idempotent. */
let timer = null;

/* True while a processDue() pass is running. A tick that finds it set is skipped, so passes never overlap. */
let running = false;

/* Role kept while jailed. Hardcoded role ID (not in config.json); commands/moderation/jail.js uses it too. */
const PERSISTENT_ROLE_ID = '1338628605231501413';

/* True while the scheduler is paused because MongoDB is disconnected. Used to log the pause and the resume once each. */
let dbPaused = false;

/*
 * Keys ("guildId:userId") of the releases in progress, from before the roles are restored until the record is deleted.
 * events/jailRoleGuard.js reads it through isReleasing(), so the role restore of /free is not undone as an "added role".
 */
const releasing = new Set();

/**
 * Tells whether releaseJail() is restoring the roles of a member right now.
 * @param {string} guildId Guild of the jail.
 * @param {string} userId Jailed member.
 * @returns {boolean} true between the start of the role restore and the deletion of the record.
 */
function isReleasing(guildId, userId) {
    return releasing.has(`${guildId}:${userId}`);
}

/**
 * Returns the role IDs a jailed member must have: the jail role, plus the persistent role when the member keeps it.
 * @param {boolean} hasPersistent true when the member has PERSISTENT_ROLE_ID.
 * @returns {string[]} [JAIL_ROLE_ID] or [JAIL_ROLE_ID, PERSISTENT_ROLE_ID].
 */
function jailRoleIds(hasPersistent) {
    return hasPersistent ? [config.JAIL_ROLE_ID, PERSISTENT_ROLE_ID] : [config.JAIL_ROLE_ID];
}

/**
 * Sets a member's roles to the jail state (jailRoleIds). Used when a jailed member rejoins the server. The
 * record is only read: record.rolesPrevios is never changed, so the release still restores the original roles.
 * @param {import('discord.js').GuildMember} member Member to jail again.
 * @param {{ userId: string, guildId: string }} record Jail record the member is serving (used for the log message).
 * @returns {Promise<boolean>} true when roles.set succeeded. false when it failed (for example the bot's role is too low);
 *          the error is logged with console.error.
 */
async function applyJailState(member, record) {
    try {
        await member.roles.set(jailRoleIds(member.roles.cache.has(PERSISTENT_ROLE_ID)));
        return true;
    } catch (err) {
        console.error(`No se pudo volver a aplicar el rol de Jail a ${record.userId} en ${record.guildId}:`, err);
        return false;
    }
}

/**
 * Checks the database connection for one tick and logs only the transitions: the first tick that finds it down
 * logs the pause, and the first tick that finds it up again logs the resume.
 * @returns {boolean} true when mongoose reports readyState 1 (connected). false means the tick must be skipped.
 */
function databaseIsUp() {
    const up = mongoose.connection.readyState === 1;
    if (!up && !dbPaused) {
        dbPaused = true;
        console.warn('Planificador en pausa: MongoDB desconectado.');
    } else if (up && dbPaused) {
        dbPaused = false;
        console.log('Planificador reanudado: MongoDB conectado.');
    }
    return up;
}

/**
 * Tells whether Discord refused a request, as opposed to the request not getting through. Only a refusal counts
 * toward MAX_RELEASE_ATTEMPTS: an outage (5xx), a rate limit (429) or a network error (no HTTP status) passes
 * on its own, so the release keeps being retried.
 * @param {*} err Error thrown by a discord.js call.
 * @returns {boolean} true for an HTTP 4xx answer other than 429, such as Missing Permissions (403).
 */
function isRejectedByDiscord(err) {
    return err?.status >= 400 && err.status < 500 && err.status !== 429;
}

/**
 * Records a rejected automatic release attempt and, once MAX_RELEASE_ATTEMPTS is reached, stops further
 * automatic retries and posts a one-time notice to LOG_CHANNEL_ID so staff can fix permissions or run /free.
 * @param {import('discord.js').Guild} guild Guild that holds the jail.
 * @param {{ _id: *, userId: string }} record Jail record that failed to release.
 * @returns {Promise<void>}
 */
async function recordFailedRelease(guild, record) {
    const updated = await Jail.findByIdAndUpdate(
        record._id,
        { $inc: { releaseAttempts: 1 } },
        { new: true }
    );
    if (!updated || updated.releaseFailed || updated.releaseAttempts < MAX_RELEASE_ATTEMPTS) return;

    await Jail.updateOne({ _id: record._id }, { $set: { releaseFailed: true } });

    const logChannel = guild.channels.cache.get(config.LOG_CHANNEL_ID);
    if (!logChannel) return;

    const warnEmbed = new EmbedBuilder()
        .setColor(0xffa500)
        .setTitle('⚠️ Liberación automática de Jail fallida')
        .setDescription(
            `No se pudieron restaurar los roles de <@${record.userId}> tras ${MAX_RELEASE_ATTEMPTS} intentos.\n` +
            'Revisa la jerarquía de roles o los permisos del bot y usa `/free` manualmente.'
        );
    await logChannel.send({ embeds: [warnEmbed], allowedMentions: { parse: [] } }).catch(console.error);
}

/**
 * Releases one jailed member: restores the roles saved in record.rolesPrevios, deletes the Jail record,
 * DMs the member and posts a release embed to LOG_CHANNEL_ID.
 *
 * The record is deleted only after the roles are restored, so a failed restore keeps the record and
 * a later pass can retry it (see the "failed" result).
 *
 * @param {import('discord.js').Guild} guild Guild that holds the jail.
 * @param {{ _id: *, userId: string, rolesPrevios: string[], razon?: string }} record Jail record (a Mongoose document or a plain object).
 * @param {{ reason?: 'automatic'|'manual' }} [options] Selects the DM and log text. 'automatic' (default) is the
 *        timer release; 'manual' is /free.
 * @returns {Promise<'released'|'left'|'failed'>} 'released': roles restored (minus any that no longer exist or the bot cannot assign) and record deleted. 'left': the member is no
 *          longer in the guild, so the record is deleted and nothing else is done. 'failed': the roles could not be
 *          restored (for example role hierarchy or missing Manage Roles); the record is kept.
 * @throws {Error} Non-"Unknown Member" errors from members.fetch (such as a network failure) propagate, so the
 *         record is kept instead of being deleted with the roles unrestored.
 */
async function releaseJail(guild, record, { reason = 'automatic' } = {}) {
    let member = null;
    try {
        member = await guild.members.fetch(record.userId);
    } catch (err) {
        if (err?.code !== UNKNOWN_MEMBER) throw err;
    }

    /* The member is not in the guild anymore: nothing to restore, so the record is removed. */
    if (!member) {
        await Jail.deleteOne({ _id: record._id });
        return 'left';
    }

    /*
     * Saved roles that were deleted since the jail, or that the bot cannot assign (managed, or at or above the bot's
     * highest role), would make the whole roles.set call fail and the record would be retried forever. They are
     * dropped unless the member still holds them. The jail role is not in the list, so roles.set still fails (and
     * the record is kept) when the bot cannot remove it.
     */
    const roles = record.rolesPrevios.filter(id => {
        /* The jail role is never restored (it is in rolesPrevios only if the member had it before /jail). */
        if (id === config.JAIL_ROLE_ID) return false;
        const role = guild.roles.cache.get(id);
        return role && (role.editable || member.roles.cache.has(id));
    });
    if (roles.length !== record.rolesPrevios.length) {
        console.warn(`Jail de ${record.userId} en ${guild.id}: roles no restaurables omitidos:`, record.rolesPrevios.filter(id => !roles.includes(id)));
    }

    const releaseKey = `${guild.id}:${record.userId}`;
    releasing.add(releaseKey);
    try {
        try {
            await member.roles.set(roles);
        } catch (err) {
            console.error(`No se pudieron restaurar los roles de ${record.userId} en ${guild.id}:`, err);
            if (reason === 'automatic' && isRejectedByDiscord(err)) {
                await recordFailedRelease(guild, record).catch(console.error);
            }
            return 'failed';
        }

        await Jail.deleteOne({ _id: record._id });
    } finally {
        releasing.delete(releaseKey);
    }

    const manual = reason === 'manual';
    await member.send(manual
        ? '🔔 Has sido liberado de Jail antes de tiempo.'
        : `🔔 Has sido liberado de Jail en ${guild.name}.`
    ).catch(() => {});

    /* Same release embed as before: the wording depends on whether a moderator released the member. */
    const embed = new EmbedBuilder()
        .setColor(0x00ff00)
        .setTitle('✅ Usuario liberado de Jail')
        .setFooter({ text: manual ? 'Acción manual realizada por un moderador.' : 'Liberación automática completada.' });

    if (manual) {
        embed.setDescription(`🔹 **Usuario:** <@${record.userId}>\n🔹 **Liberado antes de tiempo.**`);
    } else {
        embed.setDescription(`🔹 **Usuario:** <@${record.userId}>\n🔹 **Motivo del castigo:** ${record.razon || 'No especificada'}`);
    }

    const logChannel = guild.channels.cache.get(config.LOG_CHANNEL_ID);
    if (logChannel) await logChannel.send({ embeds: [embed] }).catch(console.error);

    return 'released';
}

/**
 * Runs one pass over every due record. Jails are handled first, then temporary bans. A record whose guild is
 * not in the cache is skipped and left for a later pass. Each record has its own try/catch, so one failure does
 * not stop the rest. A failed record is kept and retried on the next pass.
 * @param {import('discord.js').Client} client Client whose guild cache is used to find the guilds.
 * @returns {Promise<void>} Resolves when every due record has been handled. Only the initial database query can reject.
 */
async function processDue(client) {
    const dueJails = await Jail.find({ liberacion: { $lte: new Date() }, releaseFailed: { $ne: true } });
    for (const record of dueJails) {
        try {
            const guild = client.guilds.cache.get(record.guildId);
            if (!guild) continue;
            await releaseJail(guild, record, { reason: 'automatic' });
        } catch (err) {
            console.error(`Error liberando de Jail a ${record.userId} en ${record.guildId}:`, err);
        }
    }

    const dueBans = await TempBan.find({ expiresAt: { $lte: new Date() } });
    for (const ban of dueBans) {
        try {
            const guild = client.guilds.cache.get(ban.guildId);
            if (!guild) continue;

            /* An Unknown Ban (10026) means the user was already unbanned by hand, so the record is cleared as well. */
            try {
                await guild.bans.remove(ban.userId, 'Baneo temporal expirado.');
            } catch (err) {
                if (err?.code !== UNKNOWN_BAN) throw err;
            }

            await TempBan.deleteOne({ _id: ban._id });

            const logChannel = guild.channels.cache.get(config.LOG_CHANNEL_ID);
            if (logChannel) {
                const unbanEmbed = new EmbedBuilder()
                    .setColor(0x00ff00)
                    .setTitle('🔓 Usuario Desbaneado')
                    .setDescription(`🔹 **Usuario:** <@${ban.userId}>\n🔹 **Motivo:** Baneo temporal expirado.`)
                    .setFooter({ text: 'El usuario ha sido desbaneado automáticamente.' });
                await logChannel.send({ embeds: [unbanEmbed] }).catch(console.error);
            }
        } catch (err) {
            console.error(`Error levantando el baneo temporal de ${ban.userId} en ${ban.guildId}:`, err);
        }
    }
}

/**
 * Starts the periodic scheduler: one pass right away, then one every CHECK_INTERVAL_MS. Calling it again does
 * nothing, so only one interval exists. A tick that starts while a pass is still running is skipped, and so is a
 * tick while MongoDB is disconnected (see databaseIsUp). Errors inside a tick are logged and never escape the interval.
 * @param {import('discord.js').Client} client Logged-in client, passed on to processDue().
 * @returns {void}
 */
function start(client) {
    if (timer) return;

    const tick = async () => {
        if (running) return;
        if (!databaseIsUp()) return;
        running = true;
        try {
            await processDue(client);
        } catch (err) {
            console.error('Error en el planificador de moderación:', err);
        } finally {
            running = false;
        }
    };

    tick();
    timer = setInterval(tick, CHECK_INTERVAL_MS);
}

module.exports = { start, processDue, releaseJail, applyJailState, jailRoleIds, isReleasing, PERSISTENT_ROLE_ID };
