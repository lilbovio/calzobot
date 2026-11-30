/**
 * @file /bugreport command. Any member reports a bug in the bot or in the web dashboard.
 *
 * Usage:
 *   /bugreport area:<Bot|Panel web> descripcion:<text> [pasos:<text>] [captura:<attachment>]
 *   <prefix>bugreport area:<bot|dashboard> descripcion:<text> [pasos:<text>]
 *
 * Permissions: none. Every member can use it. Attachments are slash only: in prefix mode the
 * "captura" option is always absent.
 * In prefix mode "area" accepts the choice name or value: area:Bot, area:"Panel web", area:dashboard.
 * Cooldown: one delivered report per user every 5 minutes (in memory). A report that reached neither the channel nor
 * the owner does not start the cooldown.
 *
 * Behavior: builds an embed with the report and sends it to BUG_REPORT_CHANNEL_ID (config.json). The owner
 * (OWNER_ID) also gets the same embed by DM, also when the channel send worked. The reply says whether the report
 * arrived (ephemeral in slash mode; public in prefix mode, where the reply is sent with reply() because the prefix
 * layer cannot edit the user's message). All user text is scrubbed of secrets (services/errorReporter.js scrub)
 * before it is sent, and no message pings anyone. The capture is only included when it is a Discord CDN URL;
 * PNG, JPEG, GIF and WebP files are shown as the embed image, other files as a link.
 *
 * Database: none.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { EmbedBuilder, MessageFlags } = require('discord.js');
const config = require('../../config.json');
const { scrub, originalError } = require('../../services/errorReporter.js');

/* Cooldown between two reports of the same user, in ms. */
const COOLDOWN_MS = 5 * 60 * 1000;
/* Size limit of the cooldown map. The oldest entries are dropped beyond it. */
const MAX_COOLDOWN_ENTRIES = 1000;
/* Length limits for the text options (same as the slash definition). */
const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 1000;
const STEPS_MAX = 1000;
/* Discord embed field values are at most 1024 characters. */
const FIELD_LIMIT = 1024;

/* Hosts of Discord's attachment CDN. A capture with any other URL is left out of the report. */
const CDN_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
/* Content types shown as the embed image. Any other file is linked in a field. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/* Replies never ping anyone. */
const NO_MENTIONS = { parse: [] };

/* Time of the last delivered (or in-flight) report per user ID. */
const lastReportAt = new Map();

/* Human labels for the two areas. */
const AREA_LABELS = { bot: 'Bot', dashboard: 'Panel web' };

/**
 * Cuts a text to a maximum length, ending it with an ellipsis when it is cut.
 * @param {string} text The text to cut.
 * @param {number} max Maximum length in characters.
 * @returns {string} The text, at most max characters.
 */
function clip(text, max) {
    const value = String(text);
    return value.length > max ? value.slice(0, max - 1) + '…' : value;
}

/**
 * Removes cooldown entries older than the cooldown, and drops the oldest ones while the map is over its size limit.
 * @param {number} now Current time in ms.
 * @returns {void}
 */
function pruneCooldowns(now) {
    for (const [userId, time] of lastReportAt) {
        if (now - time >= COOLDOWN_MS) lastReportAt.delete(userId);
    }
    while (lastReportAt.size > MAX_COOLDOWN_ENTRIES) {
        lastReportAt.delete(lastReportAt.keys().next().value);
    }
}

/**
 * Returns the time left in the cooldown of a user, or 0 when the user may report now.
 * @param {string} userId Discord ID of the reporter.
 * @param {number} now Current time in ms.
 * @returns {number} Milliseconds left, or 0.
 */
function cooldownLeft(userId, now) {
    const last = lastReportAt.get(userId);
    if (last === undefined) return 0;
    return Math.max(COOLDOWN_MS - (now - last), 0);
}

/**
 * Builds the report embed used for the channel and for the owner DM.
 * @param {Object} data Report data, already checked: area, description, steps, reporter, guild, channel, capture.
 * @returns {EmbedBuilder} The embed.
 */
function buildReportEmbed(data) {
    const embed = new EmbedBuilder()
        .setColor(0xe67e22)
        .setTitle(clip(`🐞 Reporte de error — ${AREA_LABELS[data.area]}`, 256))
        .setDescription(clip(scrub(data.description), 4096))
        .addFields(
            { name: 'Pasos para reproducirlo', value: clip(scrub(data.steps), FIELD_LIMIT) },
            { name: 'Reportado por', value: clip(`${data.reporter.mention}\n${data.reporter.tag}\nID: ${data.reporter.id}`, FIELD_LIMIT), inline: true },
            { name: 'Servidor', value: clip(data.guildLabel, FIELD_LIMIT), inline: true },
            { name: 'Canal', value: clip(data.channelLabel, FIELD_LIMIT), inline: true }
        )
        .setTimestamp(new Date());

    const capture = data.capture;
    if (capture && isDiscordCdnUrl(capture.url)) {
        if (IMAGE_TYPES.has(String(capture.contentType || '').split(';')[0].trim().toLowerCase())) {
            embed.setImage(capture.url);
        } else {
            /* Brackets and backticks in the file name would break the Markdown link. */
            const name = clip(String(capture.name || 'archivo').replace(/[[\]()`\\]/g, '_'), 100);
            embed.addFields({ name: 'Captura', value: capture.url.length + name.length + 4 <= FIELD_LIMIT ? `[${name}](${capture.url})` : 'Adjunto demasiado largo para enlazarlo.' });
        }
    }
    return embed;
}

/**
 * Whether a URL is an https (or http) link to Discord's attachment CDN. Only those are put in the embed.
 * @param {*} value Attachment URL.
 * @returns {boolean} True for cdn.discordapp.com and media.discordapp.net URLs.
 */
function isDiscordCdnUrl(value) {
    try {
        const url = new URL(String(value));
        return (url.protocol === 'https:' || url.protocol === 'http:') && CDN_HOSTS.has(url.hostname);
    } catch {
        return false;
    }
}

/**
 * Sends a checked report to BUG_REPORT_CHANNEL_ID (read from config.json at call time) and by DM to the owner
 * (OWNER_ID). The owner gets the DM also when the channel send worked. Failures are written with the original
 * console.error, so the error reporter does not DM the owner about them as well.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the prefix compatibility object.
 * @param {import('discord.js').Client} client The bot client.
 * @param {{area: string, description: string, steps: (string|null), capture: (import('discord.js').Attachment|null)}} input Checked options.
 * @returns {Promise<{channelSent: boolean, ownerNotified: boolean, channelProblem: (string|null)}>} What was delivered.
 */
async function sendReport(interaction, client, { area, description, steps, capture }) {
    const guild = interaction.guild;
    const channel = interaction.channel;
    const embed = buildReportEmbed({
        area,
        description,
        steps: steps || 'No indicados',
        reporter: {
            mention: `<@${interaction.user.id}>`,
            tag: interaction.user.tag ?? interaction.user.username ?? '?',
            id: interaction.user.id
        },
        guildLabel: guild ? `${guild.name} (${guild.id})` : 'Mensaje privado',
        channelLabel: channel ? `${channel.name ? '#' + channel.name + ' ' : ''}(${channel.id})` : 'desconocido',
        capture: capture ? { url: capture.url, name: capture.name, contentType: capture.contentType } : null
    });
    const payload = { embeds: [embed], allowedMentions: NO_MENTIONS };

    let channelSent = false;
    let channelProblem = null;
    const channelId = config.BUG_REPORT_CHANNEL_ID;
    if (!channelId) {
        channelProblem = 'el canal no está configurado';
        originalError('[bugreport] BUG_REPORT_CHANNEL_ID no está configurado en config.json.');
    } else {
        try {
            const target = await client.channels.fetch(channelId);
            if (!target || typeof target.send !== 'function') {
                channelProblem = 'el canal no acepta mensajes';
            } else {
                await target.send(payload);
                channelSent = true;
            }
        } catch (error) {
            channelProblem = 'el envío al canal falló';
            originalError('[bugreport] No se pudo enviar el reporte al canal:', error);
        }
    }

    let ownerNotified = false;
    if (config.OWNER_ID) {
        try {
            const owner = await client.users.fetch(config.OWNER_ID);
            await owner.send(payload);
            ownerNotified = true;
        } catch (error) {
            originalError('[bugreport] No se pudo enviar el reporte por MD al dueño:', error);
        }
    }
    return { channelSent, ownerNotified, channelProblem };
}

module.exports = {
    /* Slash definition: required area and description, optional steps and capture (attachment). */
    data: new SlashCommandBuilder()
        .setName('bugreport')
        .setDescription('Reporta un error del bot o del panel web')
        .addStringOption(option =>
            option.setName('area')
                .setDescription('Dónde ocurre el error')
                .setRequired(true)
                .addChoices(
                    { name: 'Bot', value: 'bot' },
                    { name: 'Panel web', value: 'dashboard' }
                )
        )
        .addStringOption(option =>
            option.setName('descripcion')
                .setDescription('Qué pasó y qué esperabas que pasara')
                .setRequired(true)
                .setMinLength(DESCRIPTION_MIN)
                .setMaxLength(DESCRIPTION_MAX)
        )
        .addStringOption(option =>
            option.setName('pasos')
                .setDescription('Pasos para reproducirlo')
                .setRequired(false)
                .setMaxLength(STEPS_MAX)
        )
        .addAttachmentOption(option =>
            option.setName('captura')
                .setDescription('Captura de pantalla del error (opcional)')
                .setRequired(false)
        ),

    /**
     * Runs /bugreport: checks the cooldown, sends the report to the channel and to the owner, and confirms.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object in prefix mode.
     * @param {import('discord.js').Client} client The bot client, used to fetch the channel and the owner.
     * @returns {Promise<void>} Resolves after the reply. Unexpected errors are not caught here; events/interactionCreate.js sends the generic error reply.
     */
    async execute(interaction, client) {
        const isSlash = typeof interaction.isChatInputCommand === 'function' && interaction.isChatInputCommand();
        /* Slash replies are deferred and then edited. Prefix replies go straight out with reply(): the prefix layer
           cannot edit the user's own message. */
        const respond = (content) => (isSlash
            ? interaction.editReply({ content, allowedMentions: NO_MENTIONS })
            : interaction.reply({ content, allowedMentions: NO_MENTIONS }));
        const ephemeral = (content) => (isSlash
            ? interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS })
            : interaction.reply({ content, allowedMentions: NO_MENTIONS }));

        const now = Date.now();
        pruneCooldowns(now);
        const left = cooldownLeft(interaction.user.id, now);
        if (left > 0) {
            const minutes = Math.ceil(left / 60000);
            return ephemeral(`Ya enviaste un reporte hace poco. Inténtalo de nuevo en ${minutes} min.`);
        }

        const area = interaction.options.getString('area');
        const description = interaction.options.getString('descripcion');
        const steps = interaction.options.getString('pasos');
        const capture = interaction.options.getAttachment('captura');

        if (!AREA_LABELS[area] || !description || description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) {
            return ephemeral(`Revisa los datos: la descripción debe tener entre ${DESCRIPTION_MIN} y ${DESCRIPTION_MAX} caracteres.`);
        }
        if (steps && steps.length > STEPS_MAX) {
            return ephemeral(`Los pasos no pueden superar los ${STEPS_MAX} caracteres.`);
        }

        /* Reserved before the sends, so a double submit is refused while the report is in flight. The reservation is
           released below when the report reached neither the channel nor the owner, so a failure never locks the user out. */
        lastReportAt.set(interaction.user.id, now);
        let delivered = false;
        try {
            if (isSlash) {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            }
            const result = await sendReport(interaction, client, { area, description, steps, capture });
            delivered = result.channelSent || result.ownerNotified;
            if (result.channelSent) {
                return respond('¡Gracias! Tu reporte fue enviado al equipo.');
            }
            if (result.ownerNotified) {
                return respond(`¡Gracias! No se pudo publicar en el canal de reportes (${result.channelProblem}), pero el dueño recibió tu reporte por MD.`);
            }
            return respond('No se pudo enviar tu reporte. Inténtalo de nuevo en unos minutos.');
        } finally {
            if (!delivered && lastReportAt.get(interaction.user.id) === now) lastReportAt.delete(interaction.user.id);
        }
    }
};
