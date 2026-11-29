/**
 * @file Handles button clicks for the ticket system. Bound to `interactionCreate`
 * (the loader in handlers/eventHandler.js registers it). Every ticket button uses a
 * customId of the form `ticket_<action>`; the actions are `close`, `closeConfirm`,
 * `closeCancel` and `claim`. Other buttons are ignored. Slash commands are handled
 * by events/interactionCreate.js and select menus by events/selectMenuInteraction.js.
 */

const { Events } = require('discord.js');
const { ButtonStyle, MessageFlags } = require('discord-api-types/v10');
const { EmbedBuilder, ButtonBuilder, ActionRowBuilder } = require('@discordjs/builders')

/**
 * Event module for `interactionCreate`, filtered to button interactions.
 */
module.exports = {
    name: Events.InteractionCreate,
    /**
    * Routes a ticket button click to the matching action: asks for confirmation
    * before closing, deletes the ticket channel on confirm, dismisses the
    * confirmation on cancel, or lets a staff member claim the ticket.
    *
    * @param {import('discord.js').ButtonInteraction} interaction
    * @returns {Promise<void>} Resolves after the action has replied or updated; no error handling is wrapped around the handlers.
    */
    async execute(interaction) {
        if (!interaction.isButton()) {
            return;
        }
        
        /* customId format is "ticket_<action>". Anything whose first segment is not
           "ticket" is ignored without a reply. */
        const valueParts = interaction.customId.split("_");
        if (valueParts[0] == "ticket") {
            const value = valueParts[1];

            const guild = interaction.guild;
            const channel = interaction.channel;
            const user = interaction.user;

            /* Step 1 of closing: ask for confirmation with two new buttons
               (ticket_closeConfirm / ticket_closeCancel). The reply is not awaited
               and has no catch. */
            if (value == "close") {
                /* The bot needs Manage Channels on this channel. Without it the user
                   is told to ask an admin and nothing is deleted. */
                if (!channel.deletable) {
                    return interaction.reply("No tengo permisos para borrar este canal, alerta a un administrador!")
                }
                
                const closeConfirmButtonComponent = new ButtonBuilder()
                    .setCustomId("ticket_closeConfirm")
                    .setLabel("Confirmar")
                    .setStyle(ButtonStyle.Danger);
                
                const closeCancelButtonComponent = new ButtonBuilder()
                    .setCustomId("ticket_closeCancel")
                    .setLabel("Cancelar")
                    .setStyle(ButtonStyle.Secondary);

                const row = new ActionRowBuilder()
                    .addComponents(closeConfirmButtonComponent, closeCancelButtonComponent);

                interaction.reply({
                    content: "Estas seguro de que quieres cerrar el ticket?",
                    components: [ row ]
                })
            } 
            /* Step 2: delete the ticket channel. There is no transcript and channel.delete()
               is not awaited, so a failure becomes an unhandled rejection. */
            else if (value == "closeConfirm") {
                await interaction.reply("Cerrando ticket...");
                channel.delete();
            } 
            /* Cancel: confirm to the user, then delete the confirmation message
               (interaction.message), not the ticket channel. */
            else if (value == "closeCancel") {
                interaction.reply({
                    content: "Continua con el ticket!",
                    flags: [MessageFlags.Ephemeral]
                });
                interaction.message.delete();
            } 
            /* Claim: only a member with a role in config.MOD_ROLES may claim. The
               claimer gets write access, the staff roles are then denied write access,
               and the button is replaced by a disabled "claimed by" label. */
            else if (value == "claim") {
                const channel = interaction.channel;
                const member = interaction.member;

                const modRolesIds = [ ...require('../config.json').MOD_ROLES ];

                if (!modRolesIds.some(role => 
                    member.roles.cache.has(role)
                )) {
                    return interaction.reply({
                        content: "Solo un miembro del staff puede usar este botón!\n||Si eres parte del staff y no puedes usarlo, alerta a un administrador!||",
                        flags: MessageFlags.Ephemeral
                    });
                }

                /* User-level overwrite: the claimer can write. Discord gives user
                   overwrites priority over role overwrites, which is why the claimer
                   still writes after the role loop below. */
                await channel.permissionOverwrites.edit(user.id, {SendMessages: true });


                /* Deny write access to every staff role. Roles that fail to edit (for
                   example an ID that no longer exists) are collected instead of
                   stopping the loop. */
                const modRolesIdsUnknown = [];
                for (let i = 0; i < modRolesIds.length; i++) {
                    try {
                        await channel.permissionOverwrites.edit(modRolesIds[i], { SendMessages: false });
                    } catch(e) {
                        modRolesIdsUnknown.push(modRolesIds[i])
                    }
                }

                /* Logged even when the list is empty, so this line appears on every claim. */
                console.warn("Supplied parameter is not a User nor a Role: " + modRolesIdsUnknown.toString());

                /* Replace the buttons: the claim button becomes a disabled label with the
                   claimer's name, and the close button is kept. */
                const newButtons = [
                    new ButtonBuilder({
                        custom_id: 'ticket_claim',
                        style: ButtonStyle.Secondary,
                        label: "Reclamado por " + user.username + "!"
                    }).setDisabled(true),
                    new ButtonBuilder({
                        custom_id: 'ticket_close',
                        style: ButtonStyle.Danger,
                        label: 'Cerrar'
                    })
                ]

                const row = new ActionRowBuilder();
                row.addComponents(newButtons);

                /* Not awaited and has no catch. The original message content is kept. */
                interaction.update({
                    content: interaction.message.content,
                    components: [ row ]
                })
            }
        }
    }
}