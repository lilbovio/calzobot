/**
 * @file Entry point of the calzbot Discord bot (run with "node index.js"; there is no npm start script).
 * It validates the required environment variables, loads commands from commands/<folder>/*.js,
 * attaches event listeners through handlers/eventHandler.js, connects to MongoDB, and logs the
 * Discord client in. Once the client is ready it registers the slash commands in the guild GUILD_ID.
 */
require('dotenv').config();

/* Safety net: on Node 15+ an unhandled promise rejection terminates the process. This handler logs it instead, so one failed Discord call (a closed DM, a deleted channel, a missing permission) does not stop the bot. There is deliberately no uncaughtException handler: continuing after a synchronous crash is unsafe. */
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));

/* Environment variables that must be set (see docs/configuration.md). A value that starts with "replace_with_" counts as missing (placeholder still in .env). Missing values throw synchronously before anything connects. */
const requiredEnvVars = ['DISCORD_TOKEN', 'MONGO_URI', 'YOUTUBE_API_KEY'];
const missingEnvVars = requiredEnvVars.filter(name =>
    !process.env[name] || process.env[name].startsWith('replace_with_')
);
if (missingEnvVars.length) {
    throw new Error(`Missing required environment variables: ${missingEnvVars.join(', ')}`);
}

/**
 * Applies the optional MONGO_DNS_SERVERS variable (comma-separated IP addresses) with dns.setServers().
 *
 * Why: on some home routers the IPv6 DNS server refuses SRV queries. Node's c-ares resolver tries that
 * server first, so a mongodb+srv:// URI fails with "querySrv EREFUSED", even though Windows resolves the
 * same name. Pointing Node at a public DNS server that answers SRV queries fixes it.
 *
 * Scope: dns.setServers() only changes dns.resolve*(), which the MongoDB driver uses for SRV and TXT
 * lookups. It does not change dns.lookup(), which discord.js (undici) and axios use, so in practice only
 * the MongoDB SRV lookup is affected. Unset or empty means nothing is changed.
 */
function applyMongoDnsServers() {
    const raw = process.env.MONGO_DNS_SERVERS;
    if (!raw || !raw.trim()) return;

    const net = require('net');
    const entries = raw.split(',').map(entry => entry.trim()).filter(Boolean);
    const valid = entries.filter(entry => net.isIP(entry) !== 0);
    const invalid = entries.filter(entry => net.isIP(entry) === 0);

    if (invalid.length) {
        console.warn(`⚠️ MONGO_DNS_SERVERS tiene valores que no son IP y se ignoran: ${invalid.join(', ')}`);
    }
    if (!valid.length) {
        console.warn('⚠️ MONGO_DNS_SERVERS está definido pero no contiene ninguna IP válida. Se usa la configuración DNS del sistema.');
        return;
    }

    try {
        require('dns').setServers(valid);
    } catch (err) {
        console.warn(`⚠️ No se pudo aplicar MONGO_DNS_SERVERS (${err.message}). Se usa la configuración DNS del sistema.`);
        return;
    }
    console.log(`🌐 Servidores DNS para MongoDB (MONGO_DNS_SERVERS): ${valid.join(', ')}`);
}
applyMongoDnsServers();

const { Client, GatewayIntentBits, Collection, EmbedBuilder } = require('discord.js');
/* Builders and REST helper used to turn command definitions into the JSON that Discord expects. */
const { SlashCommandBuilder } = require('@discordjs/builders');
const { REST } = require('@discordjs/rest');
/* discord-api-types is not listed in package.json; it is installed as a dependency of discord.js. */
const { Routes } = require('discord-api-types/v10');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
/* Runtime config: the keys of config.json plus the two secrets read from the environment. This object is a snapshot taken at startup, before services/settingsService.js applies the MongoDB settings, so the editable keys (SETTINGS_KEYS) must be read from liveConfig below, never from here. */
const config = {
    ...require('./config.json'),
    TOKEN: process.env.DISCORD_TOKEN,
    MONGO_URI: process.env.MONGO_URI
};

/* Event loader and service modules. The services keep in-memory caches that are filled from MongoDB by load() inside connectMongo(). */
const loadEvents = require('./handlers/eventHandler.js');
const prefixService = require('./services/prefixService.js');
/* Editable settings stored in MongoDB (see services/settingsService.js). Used after connectMongo(), before login. */
const settingsService = require('./services/settingsService.js');
/* Live cached config.json object: the one settingsService updates. The snapshot above does not change after startup. */
const liveConfig = require('./config.json');
const afkService = require('./services/afkService.js');
const { createMessageHandler } = require('./utils/interactionCompat.js');
/* Partials lets the message events fire for messages that are not in the cache (see partials below). */
const { Partials } = require('discord.js');

/* Discord gateway client. Only the intents listed are requested. See the comment inside about the privileged MessageContent intent. */
const client = new Client({
    // MessageContent es privilegiado: sin el, message.content llega vacio y
    // los comandos por prefijo no se pueden detectar. Habilitalo en el Developer Portal.
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ],
    /* Partials.Message: messageUpdate and messageDelete also fire for messages not in the cache (after a restart,
       or evicted), with partial objects; the audit listeners handle that. Partials.Channel: those events also fire
       when the channel itself is not cached (for example an archived thread). The DirectMessages intent is not
       requested, so DMs are still not delivered and events/messageCreate.js only sees guild messages. Intents are unchanged. */
    partials: [Partials.Message, Partials.Channel]
});

/* Command registry keyed by command name (data.name). It is filled by the loop below. "commands" collects the JSON payloads that are sent to Discord for slash command registration. */
client.commands = new Collection();
const commands = [];
const commandsPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(commandsPath);

/* Scan commands/<folder>/*.js. Top-level entries that are not directories are skipped. A file that throws during require() is logged and skipped. */
for (const folder of commandFolders) {
    const folderPath = path.join(commandsPath, folder);
    if (!fs.statSync(folderPath).isDirectory()) continue;

    const commandFiles = fs.readdirSync(folderPath).filter(file => file.endsWith('.js'));

    for (const file of commandFiles) {
        const filePath = path.join(folderPath, file);
        let raw;
        try {
            raw = require(filePath);
        } catch (err) {
            console.error('Error require comando:', filePath, err);
            continue;
        }

        // Helper para crear data por defecto si hace falta
        /* Builds a minimal SlashCommandBuilder for commands that do not define data. The description is a placeholder. */
        const defaultData = (name) => new SlashCommandBuilder().setName(name.toLowerCase()).setDescription('Comando generado automáticamente');

        /* Normalized command object. Legacy function exports are wrapped into the same shape as object exports. */
        let command = raw;

        // Si el módulo exporta una función (estilo legacy)
        /* Legacy style: the module exports a plain function called as (fakeMessage, args, client). It is wrapped so it works both as a slash command and as a prefix command. The fake message only exposes author, member, channel, guild, client and reply. Anything else from the Message API is missing. */
        if (typeof raw === 'function') {
            const name = path.basename(file, '.js').toLowerCase();
            command = {
                data: defaultData(name),
                execute: async (interaction, client) => {
                    const fakeMessage = {
                        author: interaction.user,
                        member: interaction.member,
                        channel: interaction.channel,
                        guild: interaction.guild,
                        client,
                        reply: (content) => {
                            if (typeof content === 'string') return interaction.reply({ content }).catch(()=>{});
                            return interaction.reply(content).catch(()=>{});
                        }
                    };
                    try {
                        await raw(fakeMessage, [], client);
                    } catch (err) {
                        console.error(`Error executing legacy command ${name} (slash):`, err);
                        if (!interaction.replied) await interaction.reply({ content: '❌ Error al ejecutar el comando.', ephemeral: true }).catch(()=>{});
                    }
                },
                executeMessage: async (message, args, client) => {
                    try {
                        await raw(message, args, client);
                    } catch (err) {
                        console.error(`Error executing legacy command ${name} (message):`, err);
                        try { await message.reply('❌ Ocurrió un error al ejecutar el comando.'); } catch (e) {}
                    }
                }
            };
        } else {
            // Asegura que exista data para registro de slash commands
            /* Object style: make sure the command has data so that it can be registered as a slash command. */
            if (!raw.data) {
                const name = (raw.name || path.basename(file, '.js')).toLowerCase();
                raw.data = defaultData(name);
            }

            // Si solo tiene executeMessage, crea wrapper para interaction
            /* executeMessage-only command: wrap it so that slash interactions also run it, with a fake message built from the interaction. */
            if (!raw.execute && typeof raw.executeMessage === 'function') {
                const messageHandler = raw.executeMessage;
                raw.execute = async (interaction, client) => {
                    const fakeMessage = {
                        author: interaction.user,
                        member: interaction.member,
                        channel: interaction.channel,
                        guild: interaction.guild,
                        client,
                        reply: (content) => {
                            if (typeof content === 'string') return interaction.reply({ content }).catch(()=>{});
                            return interaction.reply(content).catch(()=>{});
                        }
                    };
                    try {
                        await messageHandler(fakeMessage, [], client);
                    } catch (err) {
                        console.error(`Error executing command ${raw.data.name} (slash wrapper):`, err);
                        if (!interaction.replied) await interaction.reply({ content: '❌ Error al ejecutar el comando.', ephemeral: true }).catch(()=>{});
                    }
                };
            }

            // Si tiene execute pero no executeMessage, genera uno compatible con prefijo
            /* execute-only command: build the prefix handler from the interaction logic (see utils/interactionCompat.js). */
            if (!raw.executeMessage && typeof raw.execute === 'function') {
                raw.executeMessage = createMessageHandler(raw);
            }

            command = raw;
        }

        // Registro final en la colección y en el array de registro REST
        try {
            /* Register under the name in data (falls back to the file name). A failure here skips only this command. */
            const commandName = command.data && command.data.name ? command.data.name : path.basename(file, '.js').toLowerCase();
            client.commands.set(commandName, command);
            if (command.data && typeof command.data.toJSON === 'function') {
                commands.push(command.data.toJSON());
            }
        } catch (err) {
            console.error('Error al registrar comando desde archivo', filePath, err);
        }
    }
}

console.log(`Comandos cargados: ${client.commands.size} -> ${[...client.commands.keys()].join(', ')}`);

// Cargar eventos
/* Attach every event listener before login so that no early gateway event is missed. See handlers/eventHandler.js. */
loadEvents(client);

/* 'ready' is the deprecated name of Events.ClientReady ('clientReady') in discord.js 14.27: it still fires, with a one-time DeprecationWarning, but will not in v15. Runs once when the gateway is ready. It posts an "online" embed to LOG_CHANNEL_ID, sets the presence, and registers the slash commands. The registration call replaces the whole command set of the guild GUILD_ID, so commands that were removed from the code disappear from that guild on the next start. Global commands are not touched. */
client.once('ready', async () => {
    console.log(`✅ Bot iniciado como ${client.user.tag}`);
    const logChannel = client.channels.cache.get(liveConfig.LOG_CHANNEL_ID);
    if (logChannel) {
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle("✅ Bot Encendido")
            .setDescription(`**Funcionando correctamente**\n📌 **Cargados:** ${client.commands.size} comandos\n📶 **Ping:** ${client.ws.ping}ms`)
            .setTimestamp(); 
        /* Not awaited. A failed send is logged by the catch instead of becoming an unhandled rejection. */
        logChannel.send({ embeds: [embed] }).catch(console.error);
    }
    client.user.setPresence({
        activities: [{ name: 'Nuevo sistema de economia, juegalo!', type: 0 }], // Cambia el nombre del estado
        status: 'dnd' // Opciones: 'online', 'idle', 'dnd' (No molestar), 'invisible'
    });
    
    /* REST client for API v10. Guild-scoped commands (used here) show up almost immediately. Global commands can take up to an hour to propagate. */
    const rest = new REST({ version: '10' }).setToken(config.TOKEN);
    const guildId = config.GUILD_ID;

    try {
        console.log('🚀 Registrando slash commands en el servidor...');
        const start = Date.now();

        await rest.put(Routes.applicationGuildCommands(config.CLIENT_ID, guildId), { body: commands });

        const end = Date.now();
        console.log(`✅ Comandos registrados en ${((end - start) / 1000).toFixed(2)}s.`);
    } catch (error) {
        console.error('❌ Error al registrar comandos:', error);
    }
});

// Conectar a MongoDB antes de iniciar sesión: los servicios de economía
// requieren transacciones, así que no tiene sentido aceptar comandos sin base de datos.
/**
 * Connects mongoose to MongoDB, retrying the initial connection with exponential backoff.
 *
 * Why (H12, docs/known-issues.md): if the bot logged in without a database, every economy, betting, warn
 * and jail command would fail with buffering timeouts. So the initial connection is retried (5 attempts,
 * waits of 5 s, 10 s, 20 s and 40 s between them) and, if every attempt fails, the last error is thrown.
 * The caller then exits the process with code 1 so a process manager can restart it.
 * Only the initial connect is retried: after the first successful connect mongoose reconnects by itself.
 * @param {string} uri MongoDB connection string (config.MONGO_URI).
 * @returns {Promise<void>} Resolves once mongoose is connected.
 * @throws {Error} The error of the last attempt, after all attempts failed.
 */
async function connectMongoWithRetry(uri) {
    const MAX_ATTEMPTS = 5;
    /* Wait after failed attempt 1, 2, 3 and 4. There is no wait after the last attempt. */
    const RETRY_DELAYS_MS = [5000, 10000, 20000, 40000];
    let srvHintShown = false;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            /* Fail after 10 s if no server answers. */
            await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
            return;
        } catch (err) {
            console.error(`❌ Intento ${attempt} de ${MAX_ATTEMPTS} para conectar a MongoDB falló: ${err.message}`);
            if (!srvHintShown && String(err.message).includes('querySrv')) {
                srvHintShown = true;
                console.warn('⚠️ Falló la consulta DNS SRV del URI mongodb+srv://. Si el router no responde consultas SRV, configurá MONGO_DNS_SERVERS=1.1.1.1,8.8.8.8 en .env (ver docs/configuration.md).');
            }
            if (attempt === MAX_ATTEMPTS) {
                console.error(`❌ No se pudo conectar a MongoDB después de ${MAX_ATTEMPTS} intentos; el bot se detiene.`);
                throw err;
            }
            const delay = RETRY_DELAYS_MS[attempt - 1];
            console.warn(`⏳ Reintentando en ${delay / 1000} s...`);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
}

/**
 * One-off, idempotent migration for the 14-day TTL on stored message copies (models/messageSchema.js).
 * Documents stored before createdAt existed have no Date in that field, so the TTL index never removes them.
 * This sets createdAt to the creation time encoded in each document's _id (an ObjectId holds its insertion time),
 * so the TTL monitor then removes the ones older than 14 days within about a minute and the rest expire on schedule.
 * Once every document has createdAt the filter matches nothing, so later startups do no work.
 * Uses an update pipeline ($toDate on _id), which needs MongoDB 4.2 or newer. Never throws: a failure is only logged,
 * with the manual alternative.
 * @returns {Promise<void>} Resolves when the update has finished or failed.
 */
async function backfillMessageCreatedAt() {
    try {
        const Message = require('./models/messageSchema.js');
        const result = await Message.updateMany(
            { createdAt: { $exists: false } },
            [{ $set: { createdAt: { $toDate: '$_id' } } }]
        );
        if (result.modifiedCount > 0) {
            console.log(`[auditoria] createdAt asignado a ${result.modifiedCount} mensajes guardados antiguos; el TTL de 14 días los limpiará.`);
        }
    } catch (err) {
        console.warn('⚠️ No se pudo asignar createdAt a los mensajes guardados antiguos. Borralos a mano con db.messages.deleteMany({ createdAt: { $exists: false } }):', err.message);
    }
}

/**
 * Connects to MongoDB (with retries, see connectMongoWithRetry), checks whether the deployment supports
 * transactions, loads the prefix and AFK caches, applies the editable settings from MongoDB and starts their live
 * reload (services/settingsService.js), and then logs the Discord client in, so every 'ready' handler (online embed,
 * moderation scheduler, YouTube notifier) already sees the MongoDB values.
 * If the initial connection fails after all retries, the function rejects and the bot does not log in.
 * Later outages do not stop the bot: the 'disconnected' and 'reconnected' listeners below only report them,
 * and mongoose reconnects by itself.
 * @returns {Promise<void>}
 * @throws Rejects when the initial MongoDB connection fails after all retries, or when client.login()
 * fails. The caller at the end of this file logs the error and exits with code 1.
 */
async function connectMongo() {
    await connectMongoWithRetry(config.MONGO_URI);
    console.log('✅ Conectado a MongoDB');

    /* Registered once, here, after the initial connect. Later outages are visible in the log; mongoose reconnects by itself. */
    mongoose.connection.on('disconnected', () => console.warn('⚠️ MongoDB desconectado; mongoose reintentará automáticamente'));
    mongoose.connection.on('reconnected', () => console.log('✅ MongoDB reconectado'));

    /* A failed hello check is only logged: the connection itself is already up. */
    try {
        /* hello reports setName for replica sets and msg "isdbgrid" for sharded clusters (mongos). A standalone server matches neither, and it cannot run the multi-document transactions used by the economy and betting services. */
        const hello = await mongoose.connection.db.admin().command({ hello: 1 });
        const supportsTransactions = Boolean(hello.setName) || hello.msg === 'isdbgrid';
        if (supportsTransactions) {
            console.log(`✅ MongoDB con soporte de transacciones (${hello.setName || 'sharded cluster'})`);
        } else {
            console.warn('⚠️ MongoDB parece ser un deployment standalone: las transacciones de economía y apuestas van a fallar. Configuralo como replica set.');
        }
    } catch (err) {
        console.warn('⚠️ No se pudo consultar el tipo de deployment de MongoDB:', err.message);
    }

    /* Not awaited, so a large collection does not delay the login. It never throws (see backfillMessageCreatedAt). */
    backfillMessageCreatedAt();

    /* Load the per-guild prefixes stored in MongoDB. If the database is down the defaults from config.json are used. */
    await prefixService.load();
    console.log(`Prefijos por defecto: ${prefixService.defaultPrefixes().join(', ')}`);
    await afkService.load();
    /* Editable settings come from MongoDB. A failed load is logged and the config.json values stay in use. watch() runs
       anyway: its change stream and polling fallback pick the settings up once the database answers. It never throws. */
    try {
        await settingsService.load(config.GUILD_ID);
    } catch (err) {
        console.error('⚠️ No se pudieron cargar los ajustes desde MongoDB. Se usan los valores de config.json:', err.message);
    }
    settingsService.watch(config.GUILD_ID);
    await client.login(config.TOKEN);
}

/* Start the bot. If MongoDB is still unreachable after all retries, connectMongo() rejects and the bot never logs in. Any rejection, a failed MongoDB connection or a client.login() failure such as an invalid token, exits with code 1 so a process manager restarts the bot. */
connectMongo().catch((err) => {
    console.error('❌ Error fatal al iniciar el bot:', err);
    process.exit(1);
});
