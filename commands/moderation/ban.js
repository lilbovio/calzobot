/**
 * @file /ban - Bans a member from the guild, permanently or for a set duration.
 *
 * Usage: /ban usuario:<user> [razon:<text>] [tiempo:<e.g. 10m, 1h, 2d>] [borrar_mensajes:<1-50>]
 * Permission: Discord "Ban Members" (checked in execute and set as the default member permission).
 *             Unlike most moderation commands, MOD_ROLES from config.json is NOT checked here.
 *
 * Behavior:
 *  - Refuses self-bans and users who are not cached in the guild (member lookup uses the cache).
 *    In slash mode the target member is always cached (discord.js caches the resolved option member);
 *    in prefix mode only mentions are, so a raw ID of an offline member gives "Usuario no encontrado".
 *  - Validates the optional duration with the "ms" package.
 *  - Calls member.ban(); the reply embed is sent AFTER the ban.
 *  - Temporary bans schedule an unban with setTimeout. The timer lives only in memory:
 *    a bot restart cancels it and the user stays banned until unbanned manually.
 *  - The unban notice is posted to the log channel (see the note near the end).
 *
 * Errors: any thrown error is emitted on the client ("error" event) and the user gets a generic
 *         ephemeral message. Discord role-hierarchy failures end up here.
 */
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const ms = require('ms'); // Para manejar el tiempo en formato fácil (Ejemplo: "1h", "10m", "2d")
const config = require('../../config.json');

module.exports = {
    /**
     * Slash command definition: name, description, options and default member permission.
     * Options: usuario (required user), razon (text), tiempo (duration string), borrar_mensajes (1-50).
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
                .setRequired(false))
        .addStringOption(option =>
            option.setName('tiempo')
                .setDescription('Tiempo del baneo (Ejemplo: 10m, 1h, 2d).')
                .setRequired(false))
        .addIntegerOption(option =>
            option.setName('borrar_mensajes')
                .setDescription('Cantidad de mensajes a eliminar (máximo 50).')
                .setMinValue(1)
                .setMaxValue(50)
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
            const member = interaction.guild.members.cache.get(user.id);
            const reason = interaction.options.getString('razon') || 'No especificada';
            const timeInput = interaction.options.getString('tiempo');
            const deleteMessages = interaction.options.getInteger('borrar_mensajes') || 0;

            if (user.id === interaction.user.id) {
                return interaction.reply({ content: "❌ No puedes banearte a ti mismo.", ephemeral: true });
            }

            if (!member) return interaction.reply({ content: '❌ Usuario no encontrado.', ephemeral: true });

            // Convertir tiempo de baneo a milisegundos (si se especificó)
            let banDuration = null;
            if (timeInput) {
                /*
                 * ms() understands strings such as "10m", "1h", "2d". Two quirks:
                 *  - a bare number such as "10" is read as milliseconds;
                 *  - an unparseable string returns undefined, which triggers the "Formato de tiempo inválido" reply.
                 */
                banDuration = ms(timeInput);
                if (!banDuration) {
                    return interaction.reply({ content: '❌ Formato de tiempo inválido. Usa ejemplos como `10m`, `1h`, `2d`.', ephemeral: true });
                }
            }

            // Ejecutar el baneo con la cantidad de mensajes a eliminar
            /*
             * NOTE: borrar_mensajes is a message count in the option description, but it is multiplied by 60
             * and passed as deleteMessageSeconds (Discord expects seconds of history, max 604800 = 7 days).
             * So this deletes roughly the last N minutes of messages, not N messages. Behavior kept as-is.
             */
            await member.ban({ reason, deleteMessageSeconds: deleteMessages * 60 });

            const embed = new EmbedBuilder()
                .setColor(0xff0000)
                .setTitle('🔨 Usuario Baneado')
                .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Razón:** ${reason}\n🔹 **Duración:** ${banDuration ? timeInput : "Permanente"}\n🔹 **Mensajes eliminados:** ${deleteMessages}`)
                .setFooter({ text: 'El usuario ha sido baneado del servidor.' });

            interaction.reply({ embeds: [embed] });

            // Si hay una duración de baneo, programamos el desbaneo automático
            /*
             * Temporary ban: schedule the unban in memory. setTimeout cannot exceed 2^31-1 ms (about 24.8 days);
             * a longer duration fires immediately. Also lost on restart.
             */
            if (banDuration) {
                setTimeout(async () => {
                    await interaction.guild.members.unban(user.id, 'Baneo temporal expirado.');
                    const unbanEmbed = new EmbedBuilder()
                        .setColor(0x00ff00)
                        .setTitle('🔓 Usuario Desbaneado')
                        .setDescription(`🔹 **Usuario:** <@${user.id}>\n🔹 **Motivo:** Baneo temporal expirado.`)
                        .setFooter({ text: 'El usuario ha sido desbaneado automáticamente.' });

                    /*
                     * BUG: config.json has no "logChannelId" key (the real key is LOG_CHANNEL_ID), so this lookup
                     * is undefined and the unban notice is never posted. See the docs "Missing / issues" section.
                     */
                    const logChannel = interaction.guild.channels.cache.get(config.logChannelId);
                    if (logChannel) logChannel.send({ embeds: [unbanEmbed] });
                }, banDuration);
            }

        } catch (error) {
            interaction.client.emit("error", error);
            interaction.reply({ content: "⚠️ Ha ocurrido un error, los administradores han sido notificados.", ephemeral: true });
        }
    }
};
