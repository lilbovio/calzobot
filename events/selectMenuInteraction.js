/**
 * @file Handles the ticket-type select menu (customId `ticket_types`) for the
 * ticket system. Bound to `interactionCreate` by the loader in handlers/eventHandler.js.
 * The chosen value is `ticket_<type>` (types used in setTicketsConfig.js: doubt, report,
 * bug, appeal). The handler creates a private text channel for the user under the
 * configured tickets category, then posts a message with Claim and Close buttons.
 * Those buttons are handled in events/buttonInteraction.js.
 */

const { Events, ChannelType } = require('discord.js');
const { PermissionFlagsBits, ButtonStyle, MessageFlags } = require('discord-api-types/v10');
const { EmbedBuilder, ButtonBuilder, ActionRowBuilder } = require('@discordjs/builders')

/**
 * Event module for `interactionCreate`, filtered to string select menus.
 */
module.exports = {
    name: Events.InteractionCreate,
    /**
    * Creates a ticket channel for the user who picked a ticket type, unless they
    * already have one open for that type.
    *
    * @param {import('discord.js').StringSelectMenuInteraction} interaction
    * @returns {Promise<void>} Resolves after the reply is sent. The channel creation promise is not returned, so its errors are not handled by the caller.
    */
    async execute(interaction) {
        if (!interaction.isStringSelectMenu()) {
            return;
        }
        
        /* Only the first selected value is read. The value format is "ticket_<type>". */
        const valueParts = interaction.values[0].split("_");
        if (valueParts[0] == "ticket") {
            const value = valueParts[1];

            const guild = interaction.guild;
            const user = interaction.user;

            /* Duplicate check: looks for an already-cached channel whose name contains
               "<type>-<username>". This is a substring match on the cache only, so a
               channel that is not cached, or a username whose lowercase form differs
               from the channel name (spaces, symbols), will not be found. */
            const ticket = guild.channels.cache.find(channel =>
                channel.name.toLowerCase().includes(value + "-" + user.username.toLowerCase())
            ); // Busca un ticket del usuario y del mismo tipo
              

            if (ticket) {
                return interaction.reply({
                    content: "Ya tienes un ticket abierto en " + ticket.toString(),
                    flags: [ MessageFlags.Ephemeral ]
                });
            }
    
            /* Category ID comes from config.json (set by /set_tickets_config). If it is
               missing or wrong, the cache lookup returns undefined and the channel is
               created outside any category, without an error. */
            const category = guild.channels.cache.get(require("../config.json").TICKETS_CATEGORY_ID);
    
            const channelMembers = [];
    
            /* Staff role IDs from config, followed by the ticket opener. The opener is
               always last in the list. */
            const channelMembersIds = [ ...require('../config.json').MOD_ROLES ]; // Se agregan los roles del staff
            channelMembersIds.push(user.id); // Se agrega al usuario
    
            /* Build permission overwrites. Role IDs that the guild does not have are
               skipped silently. The opener (last index) is never skipped. */
            for (let i = 0; i < (channelMembersIds.length); i++) {
    
                if (!(guild.roles.cache.get(channelMembersIds[i])) // > Si el rol no es accesible
                    && // --------------------------------------------> y
                    (i !== channelMembersIds.length-1) // ------------> Si aun no llegamos al usuario, el cual siempre esta al final
                ) {
                    continue; // -------------------------------------> Entonces omitimos la id
                }
                /* Allowed for staff roles and for the opener: view, write, attach, embed,
                   read history, voice messages, external emoji, reactions, slash commands. */
                channelMembers.push({
                    id: channelMembersIds[i],
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.AttachFiles,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.SendVoiceMessages,
                        PermissionFlagsBits.UseExternalEmojis,
                        PermissionFlagsBits.AddReactions,
                        PermissionFlagsBits.UseApplicationCommands
                    ]
                });
            }
    
            /* Hide the channel from @everyone. */
            channelMembers.push({
                id: guild.roles.everyone.id,
                deny: [
                    PermissionFlagsBits.ViewChannel
                ]
            });
    
            /* Creates the channel, then replies to the user from inside .then(). The
               interaction is not deferred, so if channel creation takes longer than
               Discord's 3 s window the reply fails. The chain has no .catch(), so a
               failed creation is an unhandled rejection and the user gets no answer. */
            guild.channels.create({
                name: "ticket-" + value + "-" + interaction.user.username,
                type: ChannelType.GuildText,
                parent: category,
                permissionOverwrites: channelMembers
            }).then(async textChannel => {
                await interaction.reply({
                    content: "Se creo tu ticket en " + textChannel.toString(),
                    flags: [ MessageFlags.Ephemeral ]
                });
    
                /* First message in the ticket: a short instruction plus the Close and Claim buttons. */
                const embed = new EmbedBuilder()
                    .setDescription(
                        "Espera a que un miembro del staff este disponible para atender tu ticket, evita hacer pings."
                    )
                    .setColor(0xD49E69);
    
                const closeButtonComponent = new ButtonBuilder()
                    .setCustomId("ticket_close")
                    .setLabel("Cerrar")
                    .setStyle(ButtonStyle.Danger);
                    
                const claimButtonComponent = new ButtonBuilder()
                    .setCustomId("ticket_claim")
                    .setLabel("Reclamar ticket")
                    .setStyle(ButtonStyle.Secondary);
    
                const row = new ActionRowBuilder()
                    .addComponents(claimButtonComponent, closeButtonComponent);
                
                /* Not awaited and has no catch. */
                textChannel.send({
                    embeds: [ embed ],
                    components: [ row ]
                });
            });
        }
    }
}