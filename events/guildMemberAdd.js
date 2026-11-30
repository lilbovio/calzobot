/**
 * @file Welcome message. Handles `guildMemberAdd`: when a member joins a guild that
 * has a welcome configuration (WelcomeSchema document), posts an embed in the configured
 * channel that mentions the new member. The welcome text comes from the database and
 * `{usuario}` is replaced with a mention.
 */

const { Events, EmbedBuilder } = require('discord.js');
const WelcomeSchema = require('../models/welcomeSchema');

/**
 * Event module for `guildMemberAdd`. The loader calls `execute(member, client)`.
 */
module.exports = {
    name: Events.GuildMemberAdd,
    /**
     * Loads the guild's welcome config and posts the welcome embed. Does nothing when
     * the guild has no config or the configured channel is not in the cache.
     *
     * @param {import('discord.js').GuildMember} member - The member who joined.
     * @param {import('discord.js').Client} client - The bot client (not used directly).
     * @returns {Promise<void>} Resolves after the send is started. Database errors are not caught; a failed send is logged.
     */
    async execute(member, client) {
        /* Database read with no try/catch. It is awaited, so a failure rejects the listener's promise and discord.js
           (captureRejections) re-emits it as the client 'error' event (events/errorCreate.js). */
        const welcomeData = await WelcomeSchema.findOne({ guildId: member.guild.id });
        if (!welcomeData) return;

        /* Uses the channel cache. A channel that is not cached means no welcome is sent. */
        const welcomeChannel = member.guild.channels.cache.get(welcomeData.channelId);
        if (!welcomeChannel) return;

        /* String.replace with a string replaces only the first {usuario} placeholder. */
        const welcomeMessage = welcomeData.message.replace('{usuario}', `<@${member.id}>`);

        const embed = new EmbedBuilder()
            .setTitle('🎉 ¡Bienvenido!')
            .setDescription(welcomeMessage)
            .setColor('Green')
            .setTimestamp();

        // Si está activado lo de la imagen, usa la foto de perfil del usuario como thumbnail
        if (welcomeData.image) {
            embed.setThumbnail(member.user.displayAvatarURL({ dynamic: true }));
        }

        /* Not awaited. The mention is also sent as plain content so the new member gets a ping. A failed send is logged by the catch. */
        welcomeChannel.send({ content: `<@${member.id}>`, embeds: [embed] }).catch(console.error);
    }
};
