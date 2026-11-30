/**
 * @file Shared HTTP error type, Spanish user-facing messages, zod parsing helper and server-side error logging.
 * Errors never carry stack traces or secrets to the client; details are only written to the server log.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

/**
 * Global zod customError with Spanish messages, because the frontend shows 4xx messages as they are. Messages written
 * on a schema (for example .min(1, '...')) still take precedence over this map.
 * @param {{code: string, input?: unknown, expected?: string, keys?: string[], origin?: string, minimum?: unknown, maximum?: unknown}} issue - Issue being reported.
 * @returns {string} Spanish message.
 */
function spanishErrorMap(issue) {
    switch (issue.code) {
        case 'invalid_type':
            if (issue.input === undefined) return 'es obligatorio';
            if (issue.input === null) return 'no puede ser nulo';
            return `tipo incorrecto (se esperaba ${issue.expected})`;
        case 'unrecognized_keys':
            return `campos no permitidos: ${issue.keys.join(', ')}`;
        case 'too_small':
            return issue.origin === 'array' ? `debe tener al menos ${issue.minimum} elementos` : `debe tener al menos ${issue.minimum} caracteres`;
        case 'too_big':
            return issue.origin === 'array' ? `puede tener como máximo ${issue.maximum} elementos` : `puede tener como máximo ${issue.maximum} caracteres`;
        case 'invalid_format':
            return 'formato no válido';
        default:
            return 'valor no válido';
    }
}

z.config({ customError: spanishErrorMap });

/**
 * Error with an HTTP status and a stable machine-readable code. The message is shown to the user, so it is in Spanish.
 */
export class HttpError extends Error {
    /**
     * @param {number} status - HTTP status code (400-599).
     * @param {string} code - Stable snake_case code for the client.
     * @param {string} message - Spanish message shown to the user.
     */
    constructor(status, code, message) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
        this.code = code;
    }
}

/**
 * Creates a short request identifier used to correlate client errors with server logs.
 * @returns {string} Eight-character identifier.
 */
export function newRequestId() {
    return randomUUID().slice(0, 8);
}

/**
 * Parses a value with a zod schema and throws a 400 HttpError with the first issue in Spanish.
 * @template T
 * @param {import('zod').ZodType<T>} schema - Schema to apply.
 * @param {unknown} data - Raw input (body, query or params).
 * @param {string} [code='invalid_input'] - Error code returned when validation fails.
 * @returns {T} Parsed value.
 * @throws {HttpError} 400 when the input does not match the schema.
 */
export function parseWith(schema, data, code = 'invalid_input') {
    const result = schema.safeParse(data);
    if (result.success) return result.data;
    const issue = result.error.issues[0];
    const field = issue?.path?.length ? issue.path.join('.') : 'datos';
    throw new HttpError(400, code, `Dato no válido en ${field}: ${issue?.message ?? 'formato incorrecto'}`);
}

/**
 * Writes an error to the server log with the request id. Only the error name, message and stack are logged.
 * @param {string} requestId - Request identifier from newRequestId().
 * @param {unknown} err - Error caught by the handler.
 * @returns {void}
 */
export function logServerError(requestId, err) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error && err.stack ? err.stack : '';
    console.error(`[${requestId}] ${err?.name ?? 'Error'}: ${message}\n${stack}`);
}
