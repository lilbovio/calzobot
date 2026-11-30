/**
 * @file Loads dashboard/.env and validates every environment variable with zod.
 * On failure the process exits with a list of the invalid variable names (never their values).
 */
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const snowflake = z.string().regex(/^\d{17,20}$/, 'debe ser un ID de Discord (17-20 dígitos)');

const envSchema = z.object({
    SERVER_PORT: z.preprocess(
        (value) => (value === undefined || value === '' ? 3000 : value),
        z.coerce.number().int().min(1).max(65535)
    ),
    PUBLIC_URL: z.string().url('debe ser una URL absoluta').transform((value) => value.replace(/\/+$/, '')),
    MONGO_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'debe empezar por mongodb:// o mongodb+srv://'),
    MONGO_DNS_SERVERS: z.string().optional().default(''),
    DISCORD_CLIENT_ID: snowflake,
    DISCORD_CLIENT_SECRET: z.string().min(1, 'no puede estar vacío'),
    DISCORD_BOT_TOKEN: z.string().min(1, 'no puede estar vacío'),
    GUILD_ID: snowflake,
    OWNER_ID: snowflake,
    SESSION_SECRET: z.string().min(32, 'debe tener al menos 32 caracteres'),
    TRUST_PROXY: z.preprocess(
        (value) => (value === undefined || value === '' ? '1' : value),
        z.string().regex(/^(\d{1,2}|[\w.:/,\s-]+)$/, 'debe ser un número de saltos o una lista de IP/CIDR')
            .transform((value) => (/^\d{1,2}$/.test(value) ? Number(value) : value.split(',').map((entry) => entry.trim()).filter(Boolean)))
    ),
    DEFAULT_PREFIX: z.preprocess(
        (value) => (value === undefined || value === '' ? 'c!' : value),
        z.string().max(5, 'debe tener entre 1 y 5 caracteres').regex(/^\S+$/, 'no puede contener espacios')
    )
});

/**
 * Validated configuration. Secrets are kept here only; never send this object to a client or log it.
 * @type {Readonly<z.infer<typeof envSchema>>}
 */
export const config = loadConfig();

/**
 * Parses process.env with the schema. Exits the process with code 78 (EX_CONFIG) and a readable list when invalid.
 * scripts/start-all.js relies on that code to stop restarting the dashboard, since a restart cannot fix the configuration.
 * @returns {Readonly<z.infer<typeof envSchema>>} Frozen validated configuration.
 */
function loadConfig() {
    const result = envSchema.safeParse(process.env);
    if (result.success) return Object.freeze(result.data);

    console.error('Configuración inválida en dashboard/.env. Revisa estas variables:');
    for (const issue of result.error.issues) {
        console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    console.error('Consulta dashboard/.env.example para ver todas las variables necesarias.');
    process.exit(78);
}
