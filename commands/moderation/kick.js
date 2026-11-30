/**
 * @file /kick - Removes a member from the guild (they can rejoin).
 *
 * Usage: /kick usuario:<user> [razon:<text>, max 500 characters] [borrar_mensajes:<1-50>]
 * Permission: Discord "Kick Members" (checked in execute and set as the default member permission).
 *             MOD_ROLES from config.json is NOT checked.
 *
 * Behavior:
 *  - The target must be in the guild (members.fetch(), cache first) and pass checkModerationTarget() (kick action).
 *  - Optionally bulk-deletes the target's recent messages in the CURRENT channel (last 100 scanned).
 *  - Calls member.kick(reason). No DM is sent to the user and nothing is logged to LOG_CHANNEL_ID.
 *  - Kick does not create a Jail or Warn record.
 *
 * Errors: caught; the client "error" event is emitted and the user gets a generic ephemeral reply.
 */
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { truncate } = require('../../utils/format');
const { checkModerationTarget, fetchTargetMember } = require('../../utils/permissions');

module.exports = {
    /**
     * Slash command definition: usuario (required), razon (optional), borrar_mensajes (1-50, optional).
     */
    data: new SlashCommandBuilder()
        .setName('kick')
        .setDescription('Expulsa a un usuario del servidor.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario a expulsar.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón de la expulsión.')
                .setMaxLength(500)
                .setRequired(false))
        .addIntegerOption(option =>
            option.setName('borrar_mensajes')
                .setDescription('Cantidad de mensajes a eliminar (máximo 50).')
                .setMinValue(1)
                .setMaxValue(50)
                .setRequired(false))
        .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),

    /**
     * Executes /kick.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying. Errors are caught internally.
     */
    async execute(interaction) {
        try {
            /* Discord-side permission check. MOD_ROLES is not consulted. */
            if (!interaction.member.permissions.has(PermissionFlagsBits.KickMembers)) {
                return interaction.reply({ content: '❌ No tienes permisos para expulsar usuarios.', ephemeral: true });
            }

            const user = interaction.options.getUser('usuario');
            /* Cache first, then the API. Users outside the server are null; other lookup errors (network) throw into the catch below. */
            const member = await fetchTargetMember(interaction.guild, user.id);
            const reason = interaction.options.getString('razon') || 'No especificada';
            const deleteMessages = interaction.options.getInteger('borrar_mensajes') || 0;

            if (user.id === interaction.user.id) {
                return interaction.reply({ content: "❌ No puedes expulsarte a ti mismo.", ephemeral: true });
            }

            if (!member) return interaction.reply({ content: '❌ Usuario no encontrado.', ephemeral: true });

            /* Role hierarchy, owner and bot-capability checks. Runs before any message is deleted and before the kick. */
            const hierarchy = checkModerationTarget(interaction.member, member, { action: 'kick' });
            if (!hierarchy.ok) return interaction.reply({ content: `❌ ${hierarchy.reason}`, ephemeral: true });

            // Borrar mensajes si se especifica
            /*
             * Here borrar_mensajes IS a message count (unlike /ban, which multiplies it). Only the messages of the
             * target found among the last 100 messages in this channel are considered, so fewer may be deleted.
             * Deletion happens before the kick.
             */
            if (deleteMessages > 0) {
                const fetchedMessages = await interaction.channel.messages.fetch({ limit: 100 });
                const userMessages = fetchedMessages.filter(msg => msg.author.id === user.id).first(deleteMessages);
                await interaction.channel.bulkDelete(userMessages, true);
            }

            // Expulsar al usuario
            /* Throws on role-hierarchy or missing-permission errors; the catch block then reports them. */
            await member.kick(reason);

            const embed = new EmbedBuilder()
                .setColor(0xffa500)
                .setTitle('🚪 Usuario Expulsado')
                .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Razón:** ${truncate(reason, 1024)}\n🔹 **Mensajes eliminados:** ${deleteMessages}`)
                .setFooter({ text: 'El usuario ha sido expulsado del servidor.' });

            interaction.reply({ embeds: [embed] }).catch(console.error);

        } catch (error) {
            interaction.client.emit("error", error);
            interaction.reply({ content: "⚠️ Ha ocurrido un error, los administradores han sido notificados.", ephemeral: true }).catch(console.error);
        }
    }
};

