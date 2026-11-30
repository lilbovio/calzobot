/**
 * @file /warn - Issues a warning to a member, stores it, and notifies the member by DM.
 *
 * Usage: /warn usuario:<user> razon:<text>
 * Permission: staff, meaning the owner or a member holding a role listed in config.MOD_ROLES (isStaff). No Discord
 *             default member permission is set, so the command is visible to everyone in the picker.
 *
 * Behavior:
 *  1. Refuses self-warns.
 *  2. Checks staff (isStaff). The reason is at most 500 characters (setMaxLength), and truncate() guards the embed fields.
 *     With MongoDB down, DB_UNAVAILABLE is replied at once (utils/dbReady.js).
 *  2b. Refuses a target that fails checkModerationTarget() (owner, role hierarchy; no bot-capability rule). The jail
 *     role is ignored and an active Jail record's rolesPrevios count. A user who is not in the server is not checked.
 *  3. Creates a Warns document (userId, guildId, reason, moderatorId, timestamp).
 *  4. Public embed reply in the channel (not ephemeral).
 *  5. DM embed to the warned user; failure is only logged to the console.
 *  No record is written to LOG_CHANNEL_ID.
 *
 * Related: /seewarns (list), /removewarn (delete one).
 */
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const Warn = require('../../models/warnSchema');
const Jail = require('../../models/jailSchema');
const config = require('../../config.json');
const { isStaff, checkModerationTarget, fetchTargetMember } = require('../../utils/permissions');
const { truncate } = require('../../utils/format');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

module.exports = {
    /**
     * Slash command definition: usuario (required user) and razon (required text).
     */
    data: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('Advierte a un usuario y guarda el warn en la base de datos.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario al que deseas advertir.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón de la advertencia.')
                .setMaxLength(500)
                .setRequired(true)),

    /**
     * Executes /warn.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after replying and attempting the DM. Errors are caught internally.
     */
    async execute(interaction) {
        const user = interaction.options.getUser('usuario');
        const reason = interaction.options.getString('razon');
        /* Self-warn check runs before the permission check. */
        if (user.id === interaction.user.id) {
            return interaction.reply({ content: "❌ No puedes warnearte a ti mismo.", ephemeral: true });
        }
        if (!isStaff(interaction)) {
            return interaction.reply({ content: "❌ No tienes permisos para usar este comando.", ephemeral: true });
        }
        /* Checked before any database write. */
        if (!isDbReady()) {
            return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
        }

        try {
            /*
             * Role hierarchy check for a member of the server. A user who is not in the server passes (null target).
             * As in /jail and /free, the jail role does not count, and the saved rolesPrevios of an active Jail record
             * do, so a jailed member is compared by the roles they had before the jail.
             */
            const member = await fetchTargetMember(interaction.guild, user.id);
            const hierarchyOptions = { ignoreRoleIds: [config.JAIL_ROLE_ID] };
            if (member) {
                const jail = await Jail.findOne({ userId: user.id, guildId: interaction.guild.id });
                if (jail) hierarchyOptions.extraRoleIds = jail.rolesPrevios || [];
            }
            const hierarchy = checkModerationTarget(interaction.member, member, hierarchyOptions);
            if (!hierarchy.ok) {
                return interaction.reply({ content: `❌ ${hierarchy.reason}`, ephemeral: true });
            }

            /* Saved before the public reply, so a DB failure yields the error branch and no embed. */
            await Warn.create({
                userId: user.id,
                guildId: interaction.guild.id,
                reason,
                moderatorId: interaction.user.id,
                timestamp: Date.now()
            });

            // Embed para el canal (sin modificaciones)
            const embed = new EmbedBuilder()
                .setColor(0xffcc00) // Amarillo
                .setTitle('⚠️ Advertencia Emitida')
                .setDescription(`El usuario ${user} ha sido advertido.`)
                .addFields(
                    { name: '👮 Moderador', value: `<@${interaction.user.id}>`, inline: true },
                    { name: '📌 Razón', value: truncate(reason, 1024), inline: true },
                    { name: '📅 Fecha', value: `<t:${Math.floor(Date.now() / 1000)}:F>` }
                )
                .setThumbnail(user.displayAvatarURL())
                .setFooter({ text: 'Sistema de advertencias', iconURL: interaction.client.user.displayAvatarURL() });

            await interaction.reply({ embeds: [embed] });

            // **Mensaje privado al usuario**
            const dmEmbed = new EmbedBuilder()
                .setColor(0xffcc00)
                .setTitle('⚠️ Has recibido una advertencia')
                .setDescription(`Has sido advertido en **${interaction.guild.name}**.`)
                .addFields(
                    { name: '📌 Razón', value: truncate(reason, 1024), inline: true },
                    { name: '👮 Moderador', value: `<@${interaction.user.id}>`, inline: true },
                    { name: '📅 Fecha', value: `<t:${Math.floor(Date.now() / 1000)}:F>` }
                )
                .setFooter({ text: 'Por favor, respeta las reglas del servidor.' });

            /*
             * Sent after the public reply. A closed DM or a missing member is only logged and does not fail the command.
             */
            await user.send({ embeds: [dmEmbed] }).catch(() => {
                console.log(`No se pudo enviar DM a ${user.tag}.`);
            });

        } catch (error) {
            console.error('Error al emitir advertencia:', error);
            await interaction.reply({ content: '❌ Hubo un error al registrar la advertencia.', ephemeral: true });
        }
    }
};
