/**
 * @file Shared HTTP error type, Spanish user-facing messages, zod parsing helper and server-side error logging.
 * Errors never carry stack traces or secrets to the client; details are only written to the server log.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { logWithoutReport, reportError } from './errorReporter.js';

/** Request being handled by the current async chain, so logServerError can add its context without a parameter. */
const requestStorage = new AsyncLocalStorage();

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
 * Runs the rest of the request chain inside a context that holds the request, so logServerError can read the method,
 * route and user without them being passed in. Called by the first middleware of the app.
 * @param {import('express').Request} req - Request being handled.
 * @param {() => void} next - Next middleware to run inside the context.
 * @returns {void}
 */
export function runInRequest(req, next) {
    requestStorage.run({ req }, next);
}

/**
 * Route path of a request without its query string (the mounted base plus the matched route, else the path).
 * @param {import('express').Request|undefined} req - Request, when known.
 * @returns {string|undefined} Route path, or undefined.
 */
function routePathOf(req) {
    if (!req) return undefined;
    if (req.route?.path) return `${req.baseUrl ?? ''}${req.route.path}`;
    return typeof req.path === 'string' ? req.path : undefined;
}

/**
 * Writes an error to the server log with the request id, then reports it to the bot owner with the request context
 * (request id, method, route path without the query string, status and session user ID when present).
 * Only the error name, message and stack are logged or reported.
 * @param {string} requestId - Request identifier from newRequestId().
 * @param {unknown} err - Error caught by the handler.
 * @param {{status?: number, req?: import('express').Request}} [options] - Status sent to the client (default 500) and
 * the request, when the caller has it (otherwise the request from runInRequest() is used).
 * @returns {void}
 */
export function logServerError(requestId, err, { status = 500, req } = {}) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error && err.stack ? err.stack : '';
    const name = err?.name ?? 'Error';
    logWithoutReport(`[${requestId}] ${name}: ${message}\n${stack}`);
    try {
        const request = req ?? requestStorage.getStore()?.req;
        reportError({
            kind: 'error-servidor',
            message: `${name}: ${message}`,
            stack,
            context: {
                requestId,
                method: request?.method,
                route: routePathOf(request),
                status,
                userId: request?.session?.user?.id
            }
        });
    } catch {
        /** Ignored: reporting never breaks the request. */
    }
}
