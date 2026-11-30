/**
 * @file /say command. Staff only: makes the bot post a plain text message in a chosen channel.
 *
 * Usage:
 *   /say canal:<channel> mensaje:<text>
 *   <prefix>say canal:<channel> mensaje:<text>
 *
 * Permissions: staff, meaning the owner or a role listed in MOD_ROLES in config.json (isStaff).
 * This is checked in code only: the command has no default member permissions, so Discord
 * shows it to every member.
 * The bot also needs permission to send messages in the target channel.
 *
 * Behavior: checks the caller's roles, checks that the bot can send in the channel, checks that the
 * caller can view and write in the target channel (the owner bypasses this), sends the text exactly
 * as typed, and replies ephemerally. After a successful send, a short audit line is posted to
 * LOG_CHANNEL_ID (see auditSay). A failed log never fails the command.
 * Mentions are limited by the caller's permissions: only a caller with Mention Everyone can ping
 * @everyone, @here and roles through the bot (see allowedMentions in execute).
 *
 * Database: none.
 */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const { isStaff } = require('../../utils/permissions');
const config = require('../../config.json');

/* Maximum number of characters of the message copied into the audit line. */
const AUDIT_EXCERPT_LENGTH = 200;

/**
 * Builds the text of the audit line for one /say use. The excerpt is placed in a code block, and backticks are
 * replaced so that the message text cannot close the block or open a new one.
 * @param {string} memberId ID of the staff member who used the command.
 * @param {string} channelId ID of the channel where the message was sent.
 * @param {string} mensaje Full text of the message.
 * @returns {string} The audit line, under Discord's 2000-character limit.
 */
function buildAuditLine(memberId, channelId, mensaje) {
    const excerpt = mensaje.length > AUDIT_EXCERPT_LENGTH
        ? mensaje.slice(0, AUDIT_EXCERPT_LENGTH) + '...'
        : mensaje;
    const safeExcerpt = excerpt.replace(/`/g, "'");
    return `📢 /say usado por <@${memberId}> en <#${channelId}>\n\`\`\`\n${safeExcerpt}\n\`\`\``;
}

/**
 * Posts the audit line to LOG_CHANNEL_ID after a successful /say. Never throws: a missing log channel or a failed
 * send is only logged to the console, so the command result is not affected.
 * @param {import('discord.js').Client} client Client used to fetch the log channel.
 * @param {string} memberId ID of the staff member who used the command.
 * @param {string} channelId ID of the channel where the message was sent.
 * @param {string} mensaje Full text of the message.
 * @returns {Promise<void>} Resolves when the log attempt has finished (successfully or not).
 */
async function auditSay(client, memberId, channelId, mensaje) {
    try {
        if (!config.LOG_CHANNEL_ID) return;
        const logChannel = await client.channels.fetch(config.LOG_CHANNEL_ID).catch(() => null);
        if (!logChannel || typeof logChannel.send !== 'function') return;
        await logChannel.send({
            content: buildAuditLine(memberId, channelId, mensaje),
            allowedMentions: { parse: [] }
        });
    } catch (error) {
        console.error('[say] No se pudo registrar el uso de /say:', error);
    }
}

module.exports = {
    /* Slash definition: required channel option "canal" and required string option "mensaje". */
    data: new SlashCommandBuilder()
        .setName('say')
        .setDescription('Envia un mensaje en un canal especifico.')
        .addChannelOption(option =>
            option.setName("canal")
                .setDescription("Canal donde se enviara el mensaje.")
                .setRequired(true)
        )
        .addStringOption(option =>
            option.setName("mensaje")
                .setDescription("Mensaje o texto que se enviara en el canal especifico.")
                .setRequired(true)
        ),

    /**
     * Runs /say: validates the caller and the target channel, then sends the message.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object in prefix mode.
     * @returns {Promise<void>} Resolves after the confirmation reply. Rejections (for example a failed send) are not caught here; events/interactionCreate.js sends a generic error reply.
     */
    /**
    * @param {import('discord.js').CommandInteraction} interaction
    */
    async execute(interaction) {
        const mensaje = interaction.options.getString("mensaje");
        const targetChannel = interaction.options.getChannel("canal");
        /* interaction.member is null in DMs. isStaff() returns false for a missing member, so the denial reply is sent there. */
        const member = interaction.member;

        if (!isStaff(interaction)) {
            return interaction.reply({
                content: "Solo un miembro del staff puede usar este comando!\n||Si eres parte del staff y no puedes usarlo, alerta a un administrador!||",
                flags: MessageFlags.Ephemeral
            });
        }

        /* Also rejects channels where the bot cannot send. In prefix mode the argument may resolve to a role or to a
           placeholder for an uncached ID; neither has isSendable, so both are rejected here instead of throwing. */
        if (typeof targetChannel?.isSendable !== 'function' || !targetChannel.isSendable()) {
            return interaction.reply({
                content: "No puedo enviar mensajes en ese canal",
                flags: MessageFlags.Ephemeral
            });
        }

        /* The owner bypasses the channel check. Everyone else must be able to view and write in the target channel,
           otherwise staff could post into channels they cannot see. permissionsFor() is a discord.js method; the prefix
           placeholder for an uncached channel has none, so it is treated as "no access". In a thread the write
           permission is Send Messages in Threads, not Send Messages. */
        const isOwner = member.id === config.OWNER_ID;
        if (!isOwner) {
            const callerPermissions = typeof targetChannel.permissionsFor === 'function'
                ? targetChannel.permissionsFor(member)
                : null;
            const writePermission = targetChannel.isThread?.()
                ? PermissionFlagsBits.SendMessagesInThreads
                : PermissionFlagsBits.SendMessages;
            if (!callerPermissions?.has([PermissionFlagsBits.ViewChannel, writePermission])) {
                return interaction.reply({
                    content: "No tienes permisos para ver o escribir en ese canal.",
                    flags: MessageFlags.Ephemeral
                });
            }
        }

        /* Only a caller with Mention Everyone may ping @everyone, @here and roles through the bot. Everyone else gets users only,
           so a staff member without that permission cannot ping the whole server with this command. */
        const canMentionEveryone = typeof member.permissions?.has === 'function'
            && member.permissions.has(PermissionFlagsBits.MentionEveryone);
        const allowedMentions = canMentionEveryone
            ? { parse: ['users', 'roles', 'everyone'] }
            : { parse: ['users'] };

        /* Awaited before the confirmation, so a failed send is not reported as success. The error reaches events/interactionCreate.js. */
        await targetChannel.send({ content: mensaje, allowedMentions });

        /* Audit line in LOG_CHANNEL_ID. Not awaited for the reply and never throws (see auditSay). */
        auditSay(interaction.client, member.id, targetChannel.id, mensaje);

        await interaction.reply({ content: "Mensaje enviado en " + targetChannel.toString(), flags: MessageFlags.Ephemeral });
    }
};
