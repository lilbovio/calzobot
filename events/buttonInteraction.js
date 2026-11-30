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
    * @returns {Promise<void>} Resolves after the action has replied or updated. Errors are caught and logged, and the user gets an ephemeral error message when possible.
    */
    async execute(interaction) {
        if (!interaction.isButton()) {
            return;
        }

        /* customId format is "ticket_<action>". Anything whose first segment is not
           "ticket" is ignored without a reply. */
        const valueParts = interaction.customId.split("_");
        if (valueParts[0] == "ticket") {
            /* Every Discord call below is awaited inside this try, so a failure (expired
               interaction, missing permission, deleted channel) is logged and reported
               to the user instead of escaping as an unhandled rejection. */
            try {
                const value = valueParts[1];

                const guild = interaction.guild;
                const channel = interaction.channel;
                const user = interaction.user;

                /* Step 1 of closing: ask for confirmation with two new buttons
                   (ticket_closeConfirm / ticket_closeCancel). */
                if (value == "close") {
                    /* The bot needs Manage Channels on this channel. Without it the user
                       is told to ask an admin and nothing is deleted. */
                    if (!channel.deletable) {
                        await interaction.reply("No tengo permisos para borrar este canal, alerta a un administrador!");
                        return;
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

                    await interaction.reply({
                        content: "Estas seguro de que quieres cerrar el ticket?",
                        components: [ row ]
                    });
                }
                /* Step 2: delete the ticket channel. There is no transcript. The delete is
                   awaited, so a failure reaches the catch below. */
                else if (value == "closeConfirm") {
                    await interaction.reply("Cerrando ticket...");
                    await channel.delete();
                }
                /* Cancel: confirm to the user, then delete the confirmation message
                   (interaction.message), not the ticket channel. */
                else if (value == "closeCancel") {
                    await interaction.reply({
                        content: "Continua con el ticket!",
                        flags: [MessageFlags.Ephemeral]
                    });
                    /* Not awaited: if the confirmation message is already gone, the user
                       has nothing to act on, so the failure is only logged. */
                    interaction.message.delete().catch(console.error);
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
                        await interaction.reply({
                            content: "Solo un miembro del staff puede usar este botón!\n||Si eres parte del staff y no puedes usarlo, alerta a un administrador!||",
                            flags: MessageFlags.Ephemeral
                        });
                        return;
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

                    /* Logged only when at least one staff role could not be denied write access. */
                    if (modRolesIdsUnknown.length > 0) {
                        console.warn("Supplied parameter is not a User nor a Role: " + modRolesIdsUnknown.toString());
                    }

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

                    /* The original message content is kept. */
                    await interaction.update({
                        content: interaction.message.content,
                        components: [ row ]
                    });
                }
            } catch (error) {
                console.error(`[ticket] Error al procesar el botón ${interaction.customId}:`, error);
                const content = "❌ Ocurrió un error al procesar este botón, alerta a un administrador.";
                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(console.error);
                } else {
                    await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(console.error);
                }
            }
        }
    }
}
