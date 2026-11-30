/**
 * @file Compatibility layer for prefix commands. Commands are written as slash commands (data + execute(interaction)).
 * This file lets the same command run from a normal chat message such as "c!ban @user reason:...". It parses the text
 * after the command name into the options declared in the command's slash definition, validates them the way Discord
 * would, and builds an object that behaves like a ChatInputCommandInteraction. Used by index.js (createMessageHandler)
 * for commands that only define execute(). Commands that define executeMessage() bypass this file, and with it the
 * permission guard described below.
 *
 * Permission guard: Discord applies setDefaultMemberPermissions only to slash commands. Before execute() runs, the handler
 * created by createMessageHandler checks the command's default member permissions (hasDefaultMemberPermissions in
 * utils/permissions.js). A member who lacks them gets the denial message and the command does not run.
 */
const { hasDefaultMemberPermissions } = require('./permissions');

/* Discord ApplicationCommandOptionType codes. They are copied as constants so that this file does not import discord.js directly (utils/permissions.js does). */
const SUB_COMMAND_GROUP = 1;
const SUB_COMMAND = 2;
const STRING = 3;
const INTEGER = 4;
const BOOLEAN = 5;
const USER = 6;
const CHANNEL = 7;
const ROLE = 8;
const MENTIONABLE = 9;
const NUMBER = 10;

/* Words accepted as "true" or "false" for boolean options in prefix mode, in Spanish and English. */
const BOOLEAN_TRUE = new Set(['true', 'verdadero', 'si', 'sí', 'yes', 'y', '1', 'on']);
const BOOLEAN_FALSE = new Set(['false', 'falso', 'no', 'n', '0', 'off']);

/**
 * Trims a value and removes one pair of matching quotes around it (double or single).
 * @param {*} value Value to clean. It is converted with String(), and null or undefined become "".
 * @returns {string} The cleaned text.
 */
function stripQuotes(value) {
    const trimmed = String(value ?? '').trim();
    if (trimmed.length >= 2) {
        const first = trimmed[0];
        const last = trimmed[trimmed.length - 1];
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1);
    }
    return trimmed;
}

/**
 * Parses a "name:value" or "name=value" token. The name must be 1-32 letters, digits or underscores and is lower-cased.
 * @param {string} token Single argument token.
 * @returns {{key: string, value: string}|null} The parsed pair, or null when the token has no name prefix. The value can be empty.
 */
function keyOf(token) {
    const match = /^([a-zA-Z0-9_]{1,32})\s*[:=]\s*([\s\S]*)$/.exec(token);
    return match ? { key: match[1].toLowerCase(), value: match[2] } : null;
}

/**
 * Returns the slash-command JSON for a command, whether its data is a builder (with toJSON) or already plain.
 * @param {object} command Command object with a data property.
 * @returns {object|null} Command JSON, or null when the command has no data.
 */
function commandData(command) {
    if (!command || !command.data) return null;
    if (typeof command.data.toJSON === 'function') return command.data.toJSON();
    return command.data;
}

/**
 * Resolves a user from a prefix argument, which may be a mention or a raw ID.
 * @param {import('discord.js').Message} message Message that carries the guild and client caches.
 * @param {string} raw Argument text.
 * @returns {object|null} Member or User from the cache, or a stub {id, username, bot, tag} when the ID is not cached. null for empty input.
 */
function resolveUser(message, raw) {
    const id = String(raw ?? '').replace(/[<@!>]/g, '').trim();
    if (!id) return null;
    return message.guild?.members?.cache?.get(id)
        || message.client?.users?.cache?.get(id)
        || { id, username: id, bot: false, tag: id };
}

/**
 * Resolves a channel or role from a prefix argument, which may be a mention or a raw ID.
 * Only the guild caches are checked. An ID that is not cached still gets a stub, so the result is not guaranteed to exist in the guild.
 * @param {import('discord.js').Message} message Message that carries the guild cache.
 * @param {string} raw Argument text.
 * @returns {object|null} Channel or role from the cache, or a stub {id, name, toString}. null for empty input.
 */
function resolveSnowflake(message, raw) {
    const id = String(raw ?? '').replace(/[<@!#>]/g, '').trim();
    if (!id) return null;
    return message.guild?.channels?.cache?.get(id)
        || message.guild?.roles?.cache?.get(id)
        || { id, name: id, toString: () => `<@&${id}>` };
}

/**
 * True when an option limit (min_length, max_value, ...) is present in the option JSON.
 * @param {*} limit Value read from the option JSON.
 * @returns {boolean} False for undefined and null.
 */
function isSet(limit) {
    return limit !== undefined && limit !== null;
}

/**
 * Builds the error for a value that matches none of the option's choices. It lists the choice names, which are the
 * names a user can type (the value is accepted too). For numeric options the value is shown next to each name,
 * for example `Última hora` (3600), because the number is the shorter thing to type.
 * @param {object} option Option JSON with choices.
 * @returns {{error: string}} Spanish user-facing message.
 */
function choiceError(option) {
    const numeric = option.type === INTEGER || option.type === NUMBER;
    const list = option.choices.map(item => (numeric ? `\`${item.name}\` (${item.value})` : `\`${item.name}\``)).join(', ');
    return { error: `Valor inválido para \`${option.name}\`. Opciones: ${list}.` };
}

/**
 * Finds the choice a typed value refers to. An exact value match wins over a name match, so a choice whose name looks
 * like another choice's value cannot shadow it. Names are compared without case.
 * @param {object[]} choices Option choices ({name, value}).
 * @param {function(object): boolean} matchesValue Returns true when the typed text is this choice's value.
 * @param {string} text Typed text, used for the name comparison.
 * @returns {object|undefined} The matching choice.
 */
function findChoice(choices, matchesValue, text) {
    const lower = text.toLowerCase();
    return choices.find(matchesValue) || choices.find(item => String(item.name).toLowerCase() === lower);
}

/* Plain decimal numbers only, as Discord accepts them: no hex ("0x10"), exponent ("1e3"), "Infinity" or empty text. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * Converts one argument to the type declared by its slash-command option, with the same checks that Discord applies.
 * @param {object} option Option JSON (type, name, required, choices, min_value, max_value).
 * @param {string|undefined} raw Raw argument text. undefined means the option was not supplied.
 * @param {import('discord.js').Message} message Used to resolve mentions.
 * @returns {{value?: *, error?: string, missing?: boolean}} One of: value (converted), error (user-facing message in Spanish), or missing: true.
 */
function coerce(option, raw, message) {
    if (raw === undefined) return { missing: true };

    if (option.type === STRING) {
        const value = stripQuotes(raw);
        if (!value) return { missing: true };
        /* Length is counted in code points, so an emoji counts as one character. */
        const length = [...value].length;
        if (isSet(option.max_length) && length > option.max_length) {
            return { error: `El argumento \`${option.name}\` no puede superar ${option.max_length} caracteres.` };
        }
        if (isSet(option.min_length) && length < option.min_length) {
            return { error: `El argumento \`${option.name}\` tiene que tener al menos ${option.min_length} caracteres.` };
        }
        if (option.choices?.length) {
            const choice = findChoice(option.choices, item => item.value === value, value);
            if (!choice) return choiceError(option);
            return { value: choice.value };
        }
        return { value };
    }

    if (option.type === INTEGER || option.type === NUMBER) {
        const text = stripQuotes(raw);
        if (!text) return { missing: true };
        const number = DECIMAL.test(text) ? Number(text) : NaN;
        /* Very long digit strings parse to Infinity, so they count as not numeric too. */
        const numeric = Number.isFinite(number);
        /* Like slash commands, a numeric option with choices accepts a choice's value or its name, and maps it to the value. */
        if (option.choices?.length) {
            const choice = findChoice(option.choices, item => numeric && Number(item.value) === number, text);
            if (!choice) return choiceError(option);
            return { value: Number(choice.value) };
        }
        if (!numeric) return { error: `\`${option.name}\` tiene que ser un número.` };
        if (option.type === INTEGER && !Number.isInteger(number)) return { error: `\`${option.name}\` tiene que ser un número entero.` };
        if (option.min_value !== undefined && option.min_value !== null && number < option.min_value) {
            return { error: `\`${option.name}\` tiene que ser ${option.min_value} o más.` };
        }
        if (option.max_value !== undefined && option.max_value !== null && number > option.max_value) {
            return { error: `\`${option.name}\` no puede superar ${option.max_value}.` };
        }
        return { value: number };
    }

    if (option.type === BOOLEAN) {
        const value = stripQuotes(raw).toLowerCase();
        if (BOOLEAN_TRUE.has(value)) return { value: true };
        if (BOOLEAN_FALSE.has(value)) return { value: false };
        return { error: `\`${option.name}\` tiene que ser verdadero o falso.` };
    }

    if (option.type === USER || option.type === MENTIONABLE) {
        const resolved = resolveUser(message, raw);
        if (!resolved) return { error: `No encontré a ese usuario para \`${option.name}\`. Usá una mención como \`<@123456789>\`.` };
        return { value: resolved };
    }

    if (option.type === CHANNEL || option.type === ROLE) {
        const resolved = resolveSnowflake(message, raw);
        if (!resolved) return { error: `No encontré ese valor para \`${option.name}\`.` };
        return { value: resolved };
    }

    return { value: stripQuotes(raw) };
}

/**
 * Assigns the argument tokens to options.
 * Tokens with a known name (name:value) are bound by name, and a value continues until the next known name.
 * Other tokens fill the first option that has not been assigned yet, in declaration order.
 * @param {string[]} tokens Tokens after the command name and subcommand.
 * @param {object[]} options Option definitions to fill.
 * @returns {{values: Map<string, string>, unknownKeys: string[]}} Raw text per option name, and the names of unknown keyed tokens.
 */
function parseArguments(tokens, options) {
    const byName = new Map(options.map(option => [option.name.toLowerCase(), option]));
    const values = new Map();
    const unknownKeys = [];
    const endIndex = new Map();

    const assign = (option, raw, index) => {
        if (!option || values.has(option.name)) return;
        values.set(option.name, raw);
        endIndex.set(option.name, index);
    };

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        const keyed = keyOf(token);

        /* Unknown name:value tokens are also assigned by position here. buildMessageInteraction rejects the command when unknownKeys is not empty, so this only changes the result of the error path. */
        if (!keyed || !byName.has(keyed.key)) {
            if (keyed) unknownKeys.push(keyed.key);
            assign(options.find(option => !values.has(option.name)), token, index);
            continue;
        }

        let raw = keyed.value;
        while (index + 1 < tokens.length) {
            const nextKeyed = keyOf(tokens[index + 1]);
            if (nextKeyed && byName.has(nextKeyed.key)) break;
            index += 1;
            raw = `${raw} ${tokens[index]}`;
        }
        assign(byName.get(keyed.key), raw, index);
    }

    // La última opción de texto libre sin choices absorbe los tokens sobrantes, para que
    // `!motivo evento cancelado por error` funcione sin comillas.
    const last = options[options.length - 1];
    if (last && last.type === STRING && !last.choices?.length) {
        const consumed = endIndex.has(last.name)
            ? endIndex.get(last.name)
            : (endIndex.size ? Math.max(...endIndex.values()) : -1);
        const leftovers = tokens.slice(consumed + 1).filter(token => {
            const nextKeyed = keyOf(token);
            return !nextKeyed || !byName.has(nextKeyed.key);
        });
        if (leftovers.length) {
            const current = values.get(last.name);
            values.set(last.name, stripQuotes(current ? `${current} ${leftovers.join(' ')}` : leftovers.join(' ')));
        }
    }

    return { values, unknownKeys };
}

/**
 * Builds the "Uso: ..." help line shown when the arguments are wrong. Only the name:value form is shown. The parser
 * also accepts positional tokens (parseArguments assigns them to the first unfilled option), but name:value is the
 * unambiguous form.
 * @param {object} data Command JSON (uses name).
 * @param {object[]} options Options to list.
 * @param {string|null} subcommand Subcommand name, or null.
 * @param {string} prefix Prefix shown in front of the command name.
 * @returns {string} Usage text in Markdown.
 */
function buildUsage(data, options, subcommand, prefix) {
    // El shim solo parsea clave:valor, asi que la ayuda tiene que mostrar esa
    // forma: con sintaxis posicional el comando falla siempre.
    const parts = options.map(option => {
        if (option.type === SUB_COMMAND_GROUP || option.type === SUB_COMMAND) return `[${option.name}]`;
        /* 6 is the USER option type (see the constants at the top of this file). */
        const piece = `${option.name}:${option.type === 6 ? '<mencion>' : '<texto>'}`;
        return option.required ? piece : `[${piece}]`;
    });
    const head = `${prefix}${data.name}${subcommand ? ` ${subcommand}` : ''}`;
    return `Uso: \`${head} ${parts.join(' ')}\``;
}

/**
 * Converts a reply payload written for interaction.reply() into a payload for message.reply() or channel.send().
 * A string becomes { content }. null or undefined become a default "done" message. Interaction-only fields (flags, ephemeral,
 * fetchReply, withResponse) are removed. So an ephemeral reply is sent publicly in prefix mode.
 * @param {string|object|null|undefined} payload Reply content or options.
 * @returns {object} Message payload.
 */
function normalizePayload(payload) {
    if (typeof payload === 'string') return { content: payload };
    if (payload === null || payload === undefined) return { content: '✅ Listo.' };
    if (typeof payload !== 'object') return { content: String(payload) };
    const { flags, ephemeral, fetchReply, withResponse, ...rest } = payload;
    return rest;
}

/**
 * Builds an object that behaves like a ChatInputCommandInteraction from a prefix message, so that a slash
 * command's execute() can run unchanged. It also parses the subcommand, the options, and checks them.
 * @param {import('discord.js').Message} message Message that triggered the command.
 * @param {string[]} [args=[]] Tokens after the command name.
 * @param {object} command Command object that has data.
 * @param {string} [prefix='/'] Prefix shown in usage text.
 * @returns {{interaction?: object, subcommand?: (string|null), error?: string, usage?: string}} On success { interaction, subcommand }. On failure { error, usage }.
 */
function buildMessageInteraction(message, args = [], command, prefix = '/') {
    const data = commandData(command);
    if (!data) return { error: 'Este comando no tiene definición de slash command.' };

    const topLevel = data.options || [];
    const subcommandOptions = topLevel.filter(option => option.type === SUB_COMMAND_GROUP || option.type === SUB_COMMAND);
    const tokens = [...args];

    let subcommand = null;
    let options = topLevel;

    if (subcommandOptions.length) {
        const requested = String(tokens.shift() || '').toLowerCase();
        const group = subcommandOptions.find(option => option.name.toLowerCase() === requested);
        if (!group) {
            return {
                error: `Subcomando \`${requested || '(vacío)'}\` desconocido. Disponibles: ${subcommandOptions.map(option => `\`${option.name}\``).join(', ')}.`,
                usage: buildUsage(data, subcommandOptions, null, prefix)
            };
        }
        subcommand = group.name;
        options = group.options || [];
    }

    const { values: rawValues, unknownKeys } = parseArguments(tokens, options);
    const values = new Map();
    const missing = [];

    for (const option of options) {
        if (!rawValues.has(option.name)) {
            if (option.required) missing.push(option.name);
            continue;
        }
        const result = coerce(option, rawValues.get(option.name), message);
        if (result.error) return { error: result.error, usage: buildUsage(data, options, subcommand, prefix) };
        if (result.missing) {
            if (option.required) missing.push(option.name);
            continue;
        }
        values.set(option.name, result.value);
    }

    if (missing.length) {
        return {
            error: `Faltan argumentos obligatorios: ${missing.map(name => `\`${name}\``).join(', ')}.`,
            usage: buildUsage(data, options, subcommand, prefix)
        };
    }

    if (unknownKeys.length) {
        return {
            error: `No conozco estos argumentos: ${unknownKeys.map(key => `\`${key}\``).join(', ')}.`,
            usage: buildUsage(data, options, subcommand, prefix)
        };
    }

    const read = (name, expected) => {
        const value = values.get(name);
        if (value === undefined) return null;
        if (expected && typeof value !== expected) return null;
        return value;
    };

    /* Subset of CommandInteractionOptionResolver. A getter returns null when the option was not supplied or has an unexpected type. getAttachment is not supported and always returns null. */
    const optionsApi = {
        data: options,
        getSubcommand: () => subcommand,
        getSubcommandRequired: () => subcommand,
        getString: name => read(name, 'string'),
        getInteger: name => read(name, 'number'),
        getNumber: name => read(name, 'number'),
        getBoolean: name => read(name, 'boolean'),
        getUser: name => read(name, 'object'),
        getChannel: name => read(name, 'object'),
        getRole: name => read(name, 'object'),
        getMentionable: name => read(name, 'object'),
        getAttachment: () => null
    };

    /* The first reply goes through message.reply(). Later replies are sent as normal channel messages. */
    let replied = false;
    let deferred = false;

    const send = async payload => {
        const normalized = normalizePayload(payload);
        if (!replied) {
            replied = true;
            return message.reply(normalized);
        }
        return message.channel.send(normalized);
    };

    /* Stub that exposes the subset of interaction properties and methods that commands use. Anything else from the real interaction API (for example update or showModal) is not present. */
    const interaction = {
        id: `prefix-${message.id}`,
        commandName: data.name,
        isChatInputCommand: () => false,
        isAutocomplete: () => false,
        inGuild: () => Boolean(message.guild),
        inCachedGuild: () => Boolean(message.guild),
        guildId: message.guild?.id ?? null,
        channelId: message.channel?.id ?? null,
        user: message.author,
        member: message.member ?? null,
        guild: message.guild ?? null,
        channel: message.channel,
        client: message.client,
        options: optionsApi,
        get replied() { return replied; },
        get deferred() { return deferred; },
        reply: send,
        async deferReply() { deferred = true; },
        async deferUpdate() { deferred = true; },
        /* Edits the user's own message: Discord refuses to let a bot edit another user's message, so any command that
           calls editReply() (for example /seejail) fails in prefix mode. */
        async editReply(payload) { return message.edit(normalizePayload(payload)); },
        async followUp(payload) { return message.channel.send(normalizePayload(payload)); },
        async fetchReply() { return message; }
    };

    return { interaction, subcommand };
}

/**
 * Creates a prefix-message handler for a command that defines only execute(interaction, client).
 * The handler first checks the command's default member permissions (see hasDefaultMemberPermissions) and replies with the
 * denial message without running execute() when the member lacks them. Then it builds the interaction stub, sends the
 * error and usage text when parsing fails, and otherwise runs execute().
 * The prefix in the usage text is the first prefix for the guild (see prefixService).
 * @param {object} command Command object with an execute() function.
 * @returns {(message: import('discord.js').Message, args: string[], client?: object) => Promise<void>} Handler for messages.
 * @throws Does not throw. Errors from execute() are logged, and the user gets a generic error message.
 */
function createMessageHandler(command) {
    return async function executeMessage(message, args, client) {
        const data = commandData(command);
        /* Same check that Discord applies to slash commands through setDefaultMemberPermissions. Without it, prefix mode lets anyone run a command hidden from them in slash mode. */
        if (!hasDefaultMemberPermissions(message.member, command)) {
            await message.reply('❌ No tienes permisos para usar este comando.').catch(() => {});
            return;
        }

        /* Required inside the function, not at the top of the file. There is no circular dependency to avoid: prefixService only requires its model and config.json. Node caches modules, so this returns the same instance index.js loaded; a top-level require would behave the same. */
        const prefixService = require('../services/prefixService');
        const guildPrefix = data ? prefixService.getPrefixes(message.guild?.id)[0] : null;
        const { interaction, error, usage } = buildMessageInteraction(message, args, command, guildPrefix || '/');

        if (error) {
            await message.reply([error, usage].filter(Boolean).join('\n')).catch(() => {});
            return;
        }

        try {
            await command.execute(interaction, client || message.client);
        } catch (err) {
            console.error(`Error ejecutando ${data ? data.name : 'comando'} por prefijo:`, err);
            if (!interaction.replied) {
                await message.reply('❌ Ocurrió un error al ejecutar el comando.').catch(() => {});
            }
        }
    };
}

module.exports = { buildMessageInteraction, createMessageHandler };
