/**
 * @file Event loader. It scans events/ and events/auditored/ for modules and subscribes each valid one
 * to the discord.js client. This is the only place where event modules are attached; index.js calls it
 * once, before login.
 */
const fs = require('fs');
const path = require('path');

/**
 * Loads every event module from events/ and events/auditored/ and subscribes it to the client.
 * Each module must export an object of the form { name: string, execute: Function, once?: boolean }.
 * Modules that cannot be required or that do not match this shape are logged and skipped.
 * @param {import('discord.js').Client} client Client that receives the listeners.
 * @returns {void}
 */
module.exports = (client) => {
    /* Directories to scan. The second one is optional: a missing directory is skipped. Subdirectories other than these two are not scanned. */
    const eventDirs = [
        path.join(__dirname, '..', 'events'),
        path.join(__dirname, '..', 'events', 'auditored') // opcional, si existe
    ];

    // Recolectar archivos .js existentes en las rutas
    const eventFiles = eventDirs.flatMap(dir =>
        fs.existsSync(dir)
            ? fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => path.join(dir, f))
            : []
    );

    for (const filePath of eventFiles) {
        let event;
        try {
            /* Evict the cached module so that each call evaluates the file again. loadEvents() is only called once, from index.js, so this is defensive. */
            delete require.cache[require.resolve(filePath)];
            event = require(filePath);
        } catch (err) {
            console.error('Error cargando event:', filePath, err);
            continue;
        }

        /* Shape check: the module needs a name (discord.js event name) and an execute function. */
        if (!event || !event.name || typeof event.execute !== 'function') {
            console.warn('Event inválido o sin execute():', filePath);
            continue;
        }

        try {
            /* once: the listener is removed after its first call. Every listener receives the event arguments from discord.js followed by the client, so handlers are called as (...eventArgs, client). */
            if (event.once) {
                client.once(event.name, (...args) => event.execute(...args, client));
            } else {
                client.on(event.name, (...args) => event.execute(...args, client));
            }
            console.log(`Event cargado: ${event.name} ${event.once ? '(once)' : ''} -> ${path.relative(process.cwd(), filePath)}`);
        } catch (err) {
            console.error('Error registrando event:', filePath, err);
        }
    }
};
