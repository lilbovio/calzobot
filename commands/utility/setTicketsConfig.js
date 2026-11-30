/**
 * @file /set_tickets_config command. Sets the category where ticket channels are created, and posts
 * the ticket panel (a select menu) in the channel where the command is run.
 *
 * Usage: /set_tickets_config categoria:<category>. The prefix form also works through the compatibility layer.
 *
 * Permissions: Manage Server (canManageGuild). Default member permissions are set to Manage Server, and execute()
 * checks it again because server admins can change default member permissions in Discord's integration settings. The bot needs permission to send messages
 * in that channel.
 *
 * Behavior:
 *   1. Rejects anything that is not a category channel.
 *   2. Saves TICKETS_CATEGORY_ID with updateConfig() (utils/configStore.js): written to MongoDB
 *      (GuildSettings) and applied to the cached config object at once. If the save fails, the panel is not posted.
 *   3. Posts the panel embed with a select menu (customId "ticket_types") in the current channel.
 *   4. Replies with a confirmation. Failures are answered with an ephemeral message.
 *
 * Ticket flow in other files:
 *   - events/selectMenuInteraction.js handles the menu: creates "ticket-<type>-<username>" in the
 *     configured category, with access for the MOD_ROLES roles and for the member who opened it.
 *   - events/buttonInteraction.js handles the buttons on the new ticket: "ticket_close" (with a
 *     confirm step) and "ticket_claim" (staff only).
 *
 * Database: none.
 */
const { SlashCommandBuilder, EmbedBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, ActionRowBuilder
 } = require('@discordjs/builders');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { canManageGuild } = require('../../utils/permissions');
const { updateConfig } = require('../../utils/configStore');

module.exports = {
    /* Slash definition: one required channel option "categoria". */
    data: new SlashCommandBuilder()
        .setName('set_tickets_config')
        .setDescription('Estable la categoria donde se crearan los tickets y envia el mensaje para crear tickets.')
        .addChannelOption(option =>
            option.setName("categoria")
                .setDescription("Categoria donde se crearan los tickets.")
                .setRequired(true)
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    
    /**
     * Runs /set_tickets_config: stores the category, posts the ticket panel, and confirms.
     *
     * @param {import('discord.js').ChatInputCommandInteraction} interaction The slash interaction, or the compatibility object in prefix mode.
     * @returns {Promise<void>} Resolves after the confirmation reply.
     * @throws {Error} If the confirmation reply fails. Config save and panel send errors are answered ephemerally.
     */
    /**
    * @param {import('discord.js').CommandInteraction} interaction
    */
    async execute(interaction) {
        /* Server configuration needs Manage Server (or the owner). Checked here as well as by Discord (and by the prefix guard in utils/interactionCompat.js), because server admins can change default member permissions. */
        if (!canManageGuild(interaction)) {
            return interaction.reply({ content: '❌ No tienes permisos para usar este comando.', flags: [64] });
        }

        /* The panel is posted in the channel where the command was run, not in the chosen category. */
        const channel = interaction.channel;
        const category = interaction.options.getChannel("categoria");
        
        /* In slash mode the option is always present. In prefix mode an uncached channel is a placeholder without a type, and this check rejects it. */
        if (!category || category.type !== ChannelType.GuildCategory) {
            return await interaction.reply({
                content: "Debes seleccionar una categoría válida.",
                flags: [ 64 ] // MessageFlags.Ephemeral
            });
        }

        /* Saves the category to MongoDB and to the cached config object (used by events/selectMenuInteraction.js). If the save fails, nothing is posted. */
        try {
            await updateConfig({ TICKETS_CATEGORY_ID: category.id }, { actorId: interaction.user.id, actorTag: interaction.user.tag, source: 'command' });
        } catch (err) {
            console.error("/set_tickets_config: No se pudo guardar TICKETS_CATEGORY_ID en MongoDB:", err);
            return interaction.reply({ content: '❌ No se pudo guardar la categoría de tickets. Revisá la conexión con la base de datos e intentá de nuevo.', flags: [64] });
        }

        /* Panel text shown to members, in Spanish. It explains the four ticket types and asks members not to ping staff. */
        const embed = new EmbedBuilder()
            .setTitle("🎫 Abrir un ticket")
            .setDescription(
                "# ¿Cómo Funcionan los Tickets en Nuestro Servidor?\n" +
                "¡Hola a todos! Queremos asegurarnos de que comprendan cómo utilizar nuestro sistema de tickets para resolver dudas, quejas o apelaciones de manera efectiva.\n" +
                "\n" +
                "## ¿Qué Son los Tickets?\n" +
                "Los tickets nos permiten manejar tus inquietudes de manera ordenada y privada. Puedes abrir un ticket si necesitas ayuda con:\n" +
                "**Dudas:** Consultas sobre el funcionamiento del servidor o sus reglas.\n" +
                "**Quejas o reportes:** Reportar comportamientos inapropiados o problemas en el servidor.\n" +
                "**Bugs y fallos:** Avisar o pedir ayuda sobre un error o bug de alguna función en el servidor o del bot.\n" +
                "**Apelaciones:** Apelar un warn o mute que consideres injusto.\n" +
                "\n" +
                "## ¿Como crear un ticket?\n" +
                "Aca abajo puedes ver un menu de selección, puedes presionarlo para luego elegir el tipo de ticket que quieres abrir, luego de eleggir el ticket se generara se automaticamente.\n" +
                "\n" +
                "## ¿Qué hago ya en el ticket?\n" +
                "### Describe tu Inquietud\n" +
                "Describe detalladamente tu queja, duda o apelación. Proporciona toda la información relevante, incluyendo capturas de pantalla si es necesario.\n" +
                "Espera a que un miembro del equipo de soporte revise tu ticket y pueda responder lo antes posible.\n" + 
                "Te mantendremos informado durante todo el proceso y trabajaremos contigo para resolver el problema.\n" +
                "\n" +
                "***Además pedimos que evites hacer pings.***"
            )
            .setColor(0xD49E69);

        /* customId "ticket_types" is the key for this menu. Each option value has the form ticket_<type>, which selectMenuInteraction.js splits on "_" to get the type. */
        const selectComponent = new StringSelectMenuBuilder()
			.setCustomId('ticket_types')
			.setPlaceholder('Selecciona el tipo de ticket!')
			.addOptions(
				new StringSelectMenuOptionBuilder()
					.setLabel('Ayuda/Dudas')
					.setDescription('Para abrir una petición de soporte Ayuda/Dudas')
					.setValue('ticket_doubt')
			        .setEmoji({
                        name: "HelperBadge",
                        id: "1294495946096250891"
                    }),
				new StringSelectMenuOptionBuilder()
					.setLabel('Reportes')
					.setDescription('Si quieres reportar a un usuario puedes seleccionar esta opción.')
					.setValue('ticket_report')
			        .setEmoji({
                        name: "TP_Report",
                        id: "953135756728221756"
                    }),
				new StringSelectMenuOptionBuilder()
					.setLabel('Bugs y fallos')
					.setDescription('Para abrir una petición de soporte de Bug y Fallos, puedes seleccionar esta opción.')
					.setValue('ticket_bug')
			        .setEmoji({
                        name: "TP_BugHunterLvl2",
                        id: "1227213774726107166"
                    }),
				new StringSelectMenuOptionBuilder()
					.setLabel('Soporte de apelación')
					.setDescription('Para abrir una petición de apelación, puedes seleccionar esta opción.')
					.setValue('ticket_appeal')
			        .setEmoji({
                        name: "STAFF_retirado",
                        id: "1295185177705844759"
                    })
			);

        const row = new ActionRowBuilder()
			.addComponents(selectComponent);

        /* Awaited before the confirmation, so a failed send is not reported as success. The category is already saved at this point. */
        try {
            await channel.send({
                embeds: [ embed ],
                components: [ row ]
            });
        } catch (err) {
            console.error("/set_tickets_config: No se pudo enviar el panel:", err);
            return interaction.reply({ content: '❌ La categoría se guardó, pero no pude enviar el panel a este canal. Revisá mis permisos aquí.', flags: [64] });
        }

        await interaction.reply("🏓 Configuración actualizada!");

        console.log("> El usuario " + interaction.user.username + " ejecuto el comando /" + interaction.commandName + " categoria: #" + category.name)
    }
};
