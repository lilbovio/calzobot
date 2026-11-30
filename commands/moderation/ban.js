/**
 * @file /ban - Bans a member from the guild, permanently or for a set duration.
 *
 * Usage: /ban usuario:<user> [razon:<text>] [tiempo:<e.g. 10m, 1h, 2d>] [borrar_mensajes:<No borrar|Última hora|Últimas 24 horas|Últimos 7 días>]
 * Permission: Discord "Ban Members" (checked in execute and set as the default member permission).
 *             Unlike most moderation commands, MOD_ROLES from config.json is NOT checked here.
 *
 * Behavior:
 *  - Refuses self-bans and users who are not in the guild. The member is looked up with members.fetch() (cache
 *    first, then the API), so a member who is not cached is still found. A user who is not in the guild gets
 *    "Usuario no encontrado".
 *  - Refuses targets that fail checkModerationTarget() (owner, role hierarchy, bot's role below the target's).
 *  - Validates the optional duration with the "ms" package: it must be a positive number of at most 365 days.
 *  - Calls member.ban(). borrar_mensajes is a choice of seconds of history (0, 3600, 86400, 604800), passed as is.
 *  - Temporary bans store their expiry in the TempBan collection AFTER the ban succeeds. The unban itself, and the
 *    unban notice in LOG_CHANNEL_ID, are done by services/moderationScheduler.js, so they survive restarts.
 *  - A permanent ban deletes any TempBan for the user, so a permanent ban is never lifted by the scheduler.
 *  - With MongoDB down (utils/dbReady.js), a temporary ban is refused before the ban (DB_UNAVAILABLE). A permanent ban
 *    still goes through; the TempBan delete is skipped and the reply carries a warning.
 *  - The reply embed is sent after the ban.
 *
 * Errors: any thrown error is emitted on the client ("error" event) and the user gets a generic
 *         ephemeral message. Discord role-hierarchy failures end up here.
 */
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const ms = require('ms'); // Para manejar el tiempo en formato fácil (Ejemplo: "1h", "10m", "2d")
const TempBan = require('../../models/tempBanSchema');
const { truncate } = require('../../utils/format');
const { checkModerationTarget, fetchTargetMember } = require('../../utils/permissions');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

/* Longest allowed temporary ban: 365 days, in milliseconds. */
const MAX_BAN_MS = 365 * 24 * 60 * 60 * 1000;

/* Values of borrar_mensajes, in seconds of message history (Discord's deleteMessageSeconds), with their labels. */
const BORRAR_LABELS = {
    0: 'No borrar',
    3600: 'Última hora',
    86400: 'Últimas 24 horas',
    604800: 'Últimos 7 días'
};

module.exports = {
    /**
     * Slash command definition: name, description, options and default member permission.
     * Options: usuario (required user), razon (text, max 500 characters), tiempo (duration string),
     * borrar_mensajes (choice of history to delete).
     */
    data: new SlashCommandBuilder()
        .setName('ban')
        .setDescription('Banea a un usuario del servidor con opción de tiempo y borrado de mensajes.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario a banear.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón del baneo.')
                .setMaxLength(500)
                .setRequired(false))
        .addStringOption(option =>
            option.setName('tiempo')
                .setDescription('Tiempo del baneo (Ejemplo: 10m, 1h, 2d). Máximo 365d.')
                .setRequired(false))
        .addIntegerOption(option =>
            option.setName('borrar_mensajes')
                .setDescription('Historial del usuario a eliminar al banearlo.')
                .addChoices(
                    { name: 'No borrar', value: 0 },
                    { name: 'Última hora', value: 3600 },
                    { name: 'Últimas 24 horas', value: 86400 },
                    { name: 'Últimos 7 días', value: 604800 }
                )
                .setRequired(false))
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

    /**
     * Executes /ban.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves once a reply has been sent. Errors are caught internally.
     */
    async execute(interaction) {
        try {
            /* Discord-side permission check. MOD_ROLES is not consulted by this command. */
            if (!interaction.member.permissions.has(PermissionFlagsBits.BanMembers)) {
                return interaction.reply({ content: '❌ No tienes permisos para banear usuarios.', ephemeral: true });
            }

            const user = interaction.options.getUser('usuario');
            /* Cache first, then the API. Users outside the server are null; other lookup errors (network) throw into the catch below. */
            const member = await fetchTargetMember(interaction.guild, user.id);
            const reason = interaction.options.getString('razon') || 'No especificada';
            const timeInput = interaction.options.getString('tiempo');
            const deleteMessageSeconds = interaction.options.getInteger('borrar_mensajes') || 0;

            if (user.id === interaction.user.id) {
                return interaction.reply({ content: "❌ No puedes banearte a ti mismo.", ephemeral: true });
            }

            if (!member) return interaction.reply({ content: '❌ Usuario no encontrado.', ephemeral: true });

            /* Role hierarchy, owner and bot-capability checks. Runs before the ban and before any database change. */
            const hierarchy = checkModerationTarget(interaction.member, member, { action: 'ban' });
            if (!hierarchy.ok) return interaction.reply({ content: `❌ ${hierarchy.reason}`, ephemeral: true });

            /* Slash commands only accept the four choices; the prefix layer (utils/interactionCompat.js) checks them too. This is a second guard. */
            if (!(deleteMessageSeconds in BORRAR_LABELS)) {
                return interaction.reply({ content: '❌ `borrar_mensajes` tiene que ser 0, 3600, 86400 o 604800.', ephemeral: true });
            }

            // Convertir tiempo de baneo a milisegundos (si se especificó)
            /*
             * ms() understands strings such as "10m", "1h", "2d". Quirks: a bare number such as "10" is read as
             * milliseconds; an unparseable string gives undefined; negative values are possible. Anything that is
             * not a finite number above 0 is rejected here, before the ban.
             */
            let banDuration = null;
            if (timeInput) {
                banDuration = ms(timeInput);
                if (!Number.isFinite(banDuration) || banDuration <= 0) {
                    return interaction.reply({ content: '❌ Formato de tiempo inválido. Usa ejemplos como `10m`, `1h`, `2d`.', ephemeral: true });
                }
                if (banDuration > MAX_BAN_MS) {
                    return interaction.reply({ content: '❌ La duración máxima de un baneo temporal es de 365 días.', ephemeral: true });
                }
                /* A temporary ban needs TempBan to schedule the unban, so it is refused before the ban when the database is down. Permanent bans do not need it. */
                if (!isDbReady()) {
                    return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
                }
            }

            // Ejecutar el baneo con el historial a eliminar (en segundos, valor directo de la opción)
            await member.ban({ reason, deleteMessageSeconds });

            /* The ban is already done, so a database failure here gets its own warning instead of the generic error. */
            const guildId = interaction.guild.id;
            let tempBanWarning = null;
            try {
                if (banDuration) {
                    /* Upsert: a new temporary ban replaces the expiry of an older one for the same user. */
                    await TempBan.findOneAndUpdate(
                        { guildId, userId: user.id },
                        { $set: { expiresAt: new Date(Date.now() + banDuration), reason, moderatorId: interaction.user.id } },
                        { upsert: true }
                    );
                } else if (!isDbReady()) {
                    /*
                     * Permanent ban with the database down: the delete would wait for the mongoose buffer timeout (10 s)
                     * and the reply would miss Discord's 3 s limit, so it is skipped and the moderator is warned now.
                     */
                    tempBanWarning = '⚠️ El usuario fue baneado, pero la base de datos no está disponible: no se pudo borrar un posible baneo temporal anterior y el bot podría desbanearlo automáticamente. Revisa la colección TempBan.';
                } else {
                    /* Permanent ban: drop any temporary ban so the scheduler does not lift it. */
                    await TempBan.deleteOne({ guildId, userId: user.id });
                }
            } catch (err) {
                interaction.client.emit("error", err);
                tempBanWarning = banDuration
                    ? '⚠️ El usuario fue baneado, pero no se pudo programar el desbaneo automático. Desbanéalo manualmente cuando termine el tiempo.'
                    : '⚠️ El usuario fue baneado, pero no se pudo borrar un baneo temporal anterior: el bot podría desbanearlo automáticamente. Revisa la colección TempBan.';
            }

            const embed = new EmbedBuilder()
                .setColor(0xff0000)
                .setTitle('🔨 Usuario Baneado')
                .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Razón:** ${truncate(reason, 1024)}\n🔹 **Duración:** ${banDuration ? timeInput : "Permanente"}\n🔹 **Historial eliminado:** ${BORRAR_LABELS[deleteMessageSeconds]}`)
                .setFooter({ text: 'El usuario ha sido baneado del servidor.' });

            interaction.reply({ content: tempBanWarning ?? undefined, embeds: [embed] }).catch(console.error);

        } catch (error) {
            interaction.client.emit("error", error);
            interaction.reply({ content: "⚠️ Ha ocurrido un error, los administradores han sido notificados.", ephemeral: true }).catch(console.error);
        }
    }
};
