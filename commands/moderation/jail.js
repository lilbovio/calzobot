/**
 * @file /jail - Sends a member to "Jail": strips their roles, gives the jail role, and records the release time.
 *
 * Usage: /jail usuario:<user> tiempo:<Xd|Xh|Xm> [razon:<text>]
 * Permission: staff (isStaff: the owner or a MOD_ROLES role, checked in execute) AND Discord "Moderate Members"
 *             (default member permission, enforced by Discord for slash commands and by
 *             utils/interactionCompat.js for prefix commands). The target must pass checkModerationTarget() (role hierarchy,
 *             owner and bot capability), checked before any change.
 *
 * How the jail system works (end to end):
 *  1. A NEW jail: snapshot the member's current role IDs into rolesPrevios (saved to MongoDB, model "Jail").
 *  2. Validate the input and build the reply embed. Nothing is changed yet.
 *  3. Save the Jail record first, then replace the roles with jailRoleIds() (the jail role, plus the persistent role if
 *     the member has it). If the role change fails, the record change is undone and the user gets an error.
 *     A member who leaves and rejoins while jailed gets the same roles back from events/jailRejoin.js.
 *  4. An EXISTING jail (re-jailed while still jailed): rolesPrevios is kept (it holds the ORIGINAL roles). Only
 *     liberacion, razon and timesJailed change, and the jail roles are set again if the jail role is missing or
 *     other (non-managed) roles were given back by hand.
 *  5. Reply with the embed. No timer is created.
 *  6. The release is done by services/moderationScheduler.js once liberacion has passed (it survives restarts).
 *     /free releases early through the same releaseJail() routine. /seejail and /jailhistory read the record.
 *
 * Durations: the regex accepts only integer + d|h|m. 0 is rejected and the maximum is 365 days.
 */
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const Jail = require('../../models/jailSchema');
const { isStaff, checkModerationTarget, fetchTargetMember } = require('../../utils/permissions');
const { truncate } = require('../../utils/format');
const { jailRoleIds, PERSISTENT_ROLE_ID } = require('../../services/moderationScheduler');
const { isDbReady, DB_UNAVAILABLE } = require('../../utils/dbReady');

/* Longest allowed sentence: 365 days, in milliseconds. */
const MAX_JAIL_MS = 365 * 24 * 60 * 60 * 1000;

module.exports = {
    /**
     * Slash command definition: usuario (required), tiempo (required, e.g. 1d / 5h / 30m), razon (optional, max 500 characters).
     */
    data: new SlashCommandBuilder()
        .setName('jail')
        .setDescription('Envia a un usuario a Jail por un tiempo determinado.')
        .addUserOption(option =>
            option.setName('usuario')
                .setDescription('Usuario que será enviado a Jail.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('tiempo')
                .setDescription('Tiempo en Jail (Ej: 1d, 5h, 30m). Máximo 365d.')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón del castigo.')
                .setMaxLength(500)
                .setRequired(false))
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

    /**
     * Executes /jail. Input is validated and the reply is built before any role or database change.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after the reply is sent. Failures while changing roles are answered with an
     *          ephemeral error and the database change is rolled back.
     */
    async execute(interaction) {
        /* Checked before any database access or role change. Moderate Members alone is not enough: the caller must also be staff (owner or MOD_ROLES). */
        if (!isStaff(interaction)) {
            return interaction.reply({ content: '❌ No tienes permisos para usar este comando.', ephemeral: true });
        }

        /* Checked before any database read or write. */
        if (!isDbReady()) {
            return interaction.reply({ content: DB_UNAVAILABLE, ephemeral: true });
        }

        const user = interaction.options.getUser('usuario');
        const tiempoStr = interaction.options.getString('tiempo');
        const razon = interaction.options.getString('razon') || 'No especificada';
        /* Cache first, then the API. Non-members are null (refused below); other lookup errors (network) throw to the command handler's generic error reply. */
        const member = await fetchTargetMember(interaction.guild, user.id);

        if (user.id === interaction.user.id) {
            return interaction.reply({ content: "❌ No puedes jailearte a ti mismo.", ephemeral: true });
        }

        if (!member) {
            return interaction.reply({ content: '❌ No se pudo encontrar al usuario.', ephemeral: true });
        }

        const jailRoleId = require('../../config.json').JAIL_ROLE_ID;
        /* JAIL_ROLE_ID can be cleared from the dashboard (undefined on the config object). Nothing is written without it. */
        if (!jailRoleId) {
            return interaction.reply({ content: '❌ No hay un rol de Jail configurado. Configuralo desde el panel antes de usar este comando.', ephemeral: true });
        }

        /* The existing Jail record is read before the hierarchy check, because a re-jail also compares the saved rolesPrevios. */
        const existingJail = await Jail.findOne({ userId: user.id, guildId: interaction.guild.id });

        /*
         * Role hierarchy, owner and bot-capability checks. Runs before any role or record change. The jail role does not
         * count. The persistent role does: it is a real role the member held before the jail (it is also in rolesPrevios).
         * On a re-jail, the saved rolesPrevios count, since the member gets them back on release.
         */
        const hierarchyOptions = { action: 'jail', ignoreRoleIds: [jailRoleId] };
        if (existingJail) hierarchyOptions.extraRoleIds = existingJail.rolesPrevios || [];
        const hierarchy = checkModerationTarget(interaction.member, member, hierarchyOptions);
        if (!hierarchy.ok) {
            return interaction.reply({ content: `❌ ${hierarchy.reason}`, ephemeral: true });
        }

        // 🔹 Convertir el tiempo ingresado a milisegundos
        /*
         * Accepts only integer followed by d (days), h (hours) or m (minutes). "0m" and "0d" are rejected.
         */
        const tiempoMatch = tiempoStr.match(/^(\d+)([dhm])$/);
        if (!tiempoMatch) {
            return interaction.reply({ content: '❌ Formato inválido. Usa `Xd`, `Xh`, o `Xm` (Ej: `1d`, `5h`, `30m`).', ephemeral: true });
        }

        let tiempoMs;
        const cantidad = parseInt(tiempoMatch[1]);
        switch (tiempoMatch[2]) {
            case 'd': tiempoMs = cantidad * 24 * 60 * 60 * 1000; break;
            case 'h': tiempoMs = cantidad * 60 * 60 * 1000; break;
            case 'm': tiempoMs = cantidad * 60 * 1000; break;
        }

        if (cantidad === 0) {
            return interaction.reply({ content: '❌ La duración debe ser mayor que 0.', ephemeral: true });
        }

        if (tiempoMs > MAX_JAIL_MS) {
            return interaction.reply({ content: '❌ La duración máxima en Jail es de 365 días.', ephemeral: true });
        }

        const liberacion = new Date(Date.now() + tiempoMs);

        /* Reply is built now, so a bad value cannot fail after the roles or the record were changed. */
        const embed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle(existingJail ? '🚨 Condena de Jail actualizada 🚨' : '🚨 Usuario enviado a Jail 🚨')
        .setThumbnail(user.displayAvatarURL({ dynamic: true }))
        .setDescription(`🔹 **Usuario:** <@${user.id}>`)
        .addFields(
            { name: '👮 Moderador', value: `<@${interaction.user.id}>`, inline: true },
            { name: `⏰ **Tiempo:**`, value: `${cantidad}${tiempoMatch[2]}`, inline: true},
            { name: `📌 **Razon**`, value: truncate(razon, 1024), inline: true},
            { name: '📅 **Fecha de liberación**', value: `<t:${Math.floor(liberacion.getTime() / 1000)}:R>` },
        )
        .setFooter({ text: 'El usuario será liberado automáticamente al finalizar el tiempo.' });

        /* Updating a jail that already exists: keep the original rolesPrevios and change only the release data. */
        if (existingJail) {
            const previo = {
                liberacion: existingJail.liberacion,
                razon: existingJail.razon,
                timesJailed: existingJail.timesJailed,
                releaseAttempts: existingJail.releaseAttempts,
                releaseFailed: existingJail.releaseFailed
            };

            existingJail.liberacion = liberacion;
            existingJail.razon = razon;
            existingJail.timesJailed += 1;
            existingJail.releaseAttempts = 0;
            existingJail.releaseFailed = false;
            await existingJail.save();

            /*
             * Re-apply the jail state if it was undone by hand (jail role missing, or other non-managed roles given
             * back). rolesPrevios is not touched, so the release still restores the ORIGINAL roles.
             */
            const estadoJail = jailRoleIds(member.roles.cache.has(PERSISTENT_ROLE_ID));
            const fueraDeJail = member.roles.cache.some(r => r.id !== interaction.guild.id && !r.managed && !estadoJail.includes(r.id));

            try {
                if (fueraDeJail || !member.roles.cache.has(jailRoleId)) {
                    await member.roles.set(estadoJail);
                }
            } catch (err) {
                /* Roll back so the stored sentence matches what the member has. */
                existingJail.liberacion = previo.liberacion;
                existingJail.razon = previo.razon;
                existingJail.timesJailed = previo.timesJailed;
                existingJail.releaseAttempts = previo.releaseAttempts;
                existingJail.releaseFailed = previo.releaseFailed;
                await existingJail.save().catch(console.error);
                console.error('No se pudo asignar el rol de Jail:', err);
                return interaction.reply({ content: '❌ No pude asignar el rol de Jail. Revisa que el rol del bot esté por encima del rol de jail.', ephemeral: true });
            }
        } else {
            /* Snapshot of ALL current roles, including @everyone (whose ID equals the guild ID). Taken before the change. */
            const rolesPrevios = member.roles.cache.map(role => role.id);
            /* Leftover debug log of the role snapshot. */
            console.log(rolesPrevios);

            // 🔹 Mantener el rol persistente si lo tiene
            /*
             * Every other role is removed, including managed roles (bots, boosters) that Discord will not let
             * the bot change, which makes roles.set fail.
             */
            const nuevosRoles = jailRoleIds(member.roles.cache.has(PERSISTENT_ROLE_ID));

            const registro = await Jail.create({
                userId: user.id,
                guildId: interaction.guild.id,
                rolesPrevios: rolesPrevios,
                razon: razon,
                liberacion: liberacion,
                timesJailed: 1
            });

            try {
                /* Fails if the bot's highest role is below the member's highest role. */
                await member.roles.set(nuevosRoles);
            } catch (err) {
                /* The record is removed again, so the user is not left with a jail record and no jail roles. */
                await Jail.deleteOne({ _id: registro._id }).catch(console.error);
                console.error('No se pudieron cambiar los roles para Jail:', err);
                return interaction.reply({ content: '❌ No pude asignar los roles de Jail. Revisa que el rol del bot esté por encima de los roles del usuario.', ephemeral: true });
            }
        }

        interaction.reply({ embeds: [embed] }).catch(console.error);
    }
};
