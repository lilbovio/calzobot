/**
 * @file /jail - Sends a member to "Jail": strips their roles, gives the jail role, and schedules
 * an automatic release.
 *
 * Usage: /jail usuario:<user> tiempo:<Xd|Xh|Xm> [razon:<text>]
 * Permission: staff (isStaff: the owner or a MOD_ROLES role, checked in execute) AND Discord "Moderate Members"
 *             (default member permission, enforced by Discord for slash commands and by
 *             utils/interactionCompat.js for prefix commands). The command does not verify role hierarchy.
 *
 * How the jail system works (end to end):
 *  1. Snapshot the member's current role IDs into rolesPrevios (saved to MongoDB, model "Jail").
 *  2. Replace all roles with [JAIL_ROLE_ID] (+ the hardcoded persistent role if the member has it).
 *  3. Create a Jail record, or update the existing one (timesJailed += 1, new liberacion).
 *  4. Reply with an embed and start an in-memory setTimeout for tiempoMs.
 *  5. When the timer fires: delete the Jail record, restore rolesPrevios (only if the member is
 *     still cached), post to LOG_CHANNEL_ID and DM the user.
 *  6. /free performs the same restore early. /seejail and /jailhistory read the record.
 *
 * Durations: the regex accepts only integer + d|h|m. No upper bound is enforced.
 * Persistence: the release timer is NOT restored after a bot restart. Users stay jailed until
 *              someone runs /free (see the docs "Missing / issues" section).
 */
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const Jail = require('../../models/jailSchema');
const { isStaff } = require('../../utils/permissions');

module.exports = {
    /**
     * Slash command definition: usuario (required), tiempo (required, e.g. 1d / 5h / 30m), razon (optional).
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
                .setDescription('Tiempo en Jail (Ej: 1d, 5h, 30m).')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('razon')
                .setDescription('Razón del castigo.')
                .setRequired(false))
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

    /**
     * Executes /jail.
     * @param {import('discord.js').ChatInputCommandInteraction} interaction - The invoking interaction.
     * @returns {Promise<void>} Resolves after the reply and the release timer are scheduled.
     * @throws {Error} Discord/Mongo errors from roles.set or the DB calls are not caught and propagate.
     */
    async execute(interaction) {
        /* Checked before any database access or role change. Moderate Members alone is not enough: the caller must also be staff (owner or MOD_ROLES). */
        if (!isStaff(interaction)) {
            return interaction.reply({ content: '❌ No tienes permisos para usar este comando.', ephemeral: true });
        }

        const user = interaction.options.getUser('usuario');
        const tiempoStr = interaction.options.getString('tiempo');
        const razon = interaction.options.getString('razon') || 'No especificada';
        const jailRoleId = require('../../config.json').JAIL_ROLE_ID;
        const member = interaction.guild.members.cache.get(user.id);
        /*
         * Hardcoded role ID (<PERSISTENT_ROLE_ID>) that is kept while jailed. Not in config.json.
         */
        const ROLE_PERSISTENTE = '1338628605231501413';

        if (user.id === interaction.user.id) {
            return interaction.reply({ content: "❌ No puedes jailearte a ti mismo.", ephemeral: true });
        }

        if (!member) {
            return interaction.reply({ content: '❌ No se pudo encontrar al usuario.', ephemeral: true });
        }

        // 🔹 Convertir el tiempo ingresado a milisegundos
        /*
         * Accepts only integer followed by d (days), h (hours) or m (minutes). "0m" gives an immediate release.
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

        // Guardar roles previos antes de quitar
        /*
         * Snapshot of ALL current roles, including @everyone (whose ID equals the guild ID). Taken before the
         * change. If the member is already jailed, this snapshot is the jail state, not the original roles.
         */
        const rolesPrevios = member.roles.cache.map(role => role.id);
        /* Leftover debug log of the role snapshot. */
        console.log(rolesPrevios);

        // 🔹 Mantener el rol persistente si lo tiene
        /*
         * Every other role is removed, including managed roles (bots, boosters) that Discord will not let
         * the bot change, which makes roles.set fail.
         */
        const nuevosRoles = member.roles.cache.has(ROLE_PERSISTENTE)
            ? [jailRoleId, ROLE_PERSISTENTE]
            : [jailRoleId];

        /*
         * Fails if the bot's highest role is below the member's highest role (no check is done here).
         */
        await member.roles.set(nuevosRoles);

        // 🔹 Guardar o actualizar Jail en la base de datos
        /*
         * If a record already exists (re-jailed while still jailed, or the earlier timer has not fired):
         * rolesPrevios is OVERWRITTEN, so the original roles are lost; liberacion is reset; timesJailed is
         * incremented. The earlier setTimeout is NOT cancelled and will release the user at its own time.
         */
        const existingJail = await Jail.findOne({ userId: user.id, guildId: interaction.guild.id });
        if (existingJail) {
            existingJail.rolesPrevios = rolesPrevios;
            existingJail.razon = razon;
            existingJail.liberacion = Date.now() + tiempoMs;
            existingJail.timesJailed += 1;
            await existingJail.save();
        } else {
            await Jail.create({
                userId: user.id,
                guildId: interaction.guild.id,
                rolesPrevios: rolesPrevios,
                razon: razon,
                liberacion: Date.now() + tiempoMs,
                timesJailed: 1
            });
        }

        // Crear Embed
        const embed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle('🚨 Usuario enviado a Jail 🚨')
        .setThumbnail(user.displayAvatarURL({ dynamic: true }))
        .setDescription(`🔹 **Usuario:** <@${user.id}>`)
        .addFields(
            { name: '👮 Moderador', value: `<@${interaction.user.id}>`, inline: true },
            { name: `⏰ **Tiempo:**`, value: `${cantidad}${tiempoMatch[2]}`, inline: true},
            { name: `📌 **Razon**`, value: `${razon}`, inline: true},
            { name: '📅 **Fecha de liberación**', value: `<t:${Math.floor((Date.now() + tiempoMs) / 1000)}:R>` },
        )
        .setFooter({ text: 'El usuario será liberado automáticamente al finalizar el tiempo.' });

        interaction.reply({ embeds: [embed] });

        // Configurar la liberación
        /*
         * Release timer (in memory only). The callback does not know which jail session created it.
         * Whichever timer fires first deletes whatever record exists. Durations above about 24.8 days
         * overflow setTimeout and fire immediately.
         */
        setTimeout(async () => {
            const jailData = await Jail.findOneAndDelete({ userId: user.id, guildId: interaction.guild.id });

            if (jailData) {
                const usuario = interaction.guild.members.cache.get(user.id);
                /*
                 * Roles are restored only if the member is in the cache. Otherwise the record is already deleted and
                 * the roles are never restored.
                 */
                if (usuario) {
                    await usuario.roles.set(jailData.rolesPrevios);
                    const freeEmbed = new EmbedBuilder()
                        .setColor(0x00ff00)
                        .setTitle('✅ Usuario liberado de Jail')
                        .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Motivo del castigo:** ${razon}`)
                        .setFooter({ text: 'Liberación automática completada.' });

                    const logChannel = interaction.guild.channels.cache.get(require('../../config.json').LOG_CHANNEL_ID);
                    if (logChannel) logChannel.send({ embeds: [freeEmbed] });

                    /*
                     * DM is not awaited and has no catch. If the user has DMs closed this produces an unhandled rejection,
                     * which terminates the process on Node 15+ (the bot runs on Node 24).
                     */
                    usuario.send(`🔔 Has sido liberado de Jail en ${interaction.guild.name}.`);
                }
            }
        }, tiempoMs);
    }
};
