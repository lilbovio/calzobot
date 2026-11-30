/**
 * @file Shared response helpers: user lookups for UserLite fields, activity mapping, and keyset pagination
 * (cursor = ObjectId of the last item, newest first).
 */
import { Types } from 'mongoose';
import { z } from 'zod';
import { getUserLite } from './discord.js';

export const PAGE_SIZE = 25;
/** Maximum Discord user lookups running at the same time for one request (protects the shared bot token). */
const LOOKUP_CONCURRENCY = 5;

/**
 * Treats an empty query value (`?cursor=`) as absent.
 * @param {unknown} value - Raw query value.
 * @returns {unknown} undefined for '', otherwise the value unchanged.
 */
const emptyToUndefined = (value) => (value === '' ? undefined : value);

/** Query/body cursor: a 24-character ObjectId hex string. */
export const cursorSchema = z.preprocess(emptyToUndefined, z.string().regex(/^[a-f\d]{24}$/, 'cursor no válido').optional());

/** Discord snowflake: 17 to 20 digits. */
export const snowflakeSchema = z.string().regex(/^\d{17,20}$/, 'ID de Discord no válido');

/** Optional snowflake for query strings: an empty value counts as absent. */
export const optionalQuerySnowflake = z.preprocess(emptyToUndefined, snowflakeSchema.optional());

/**
 * Builds the Mongo filter that continues a keyset page.
 * @param {string|undefined} cursor - ObjectId hex from a previous nextCursor.
 * @returns {object} Filter fragment on _id.
 */
export function cursorFilter(cursor) {
    return cursor ? { _id: { $lt: new Types.ObjectId(cursor) } } : {};
}

/**
 * Splits a query result that was fetched with limit PAGE_SIZE + 1.
 * @template T
 * @param {Array<T & {_id: unknown}>} docs - Documents, newest first.
 * @returns {{docs: T[], nextCursor: string|null}} The page and the cursor for the next one.
 */
export function splitPage(docs) {
    const hasMore = docs.length > PAGE_SIZE;
    const page = hasMore ? docs.slice(0, PAGE_SIZE) : docs;
    const nextCursor = hasMore ? String(page[page.length - 1]._id) : null;
    return { docs: page, nextCursor };
}

/**
 * Looks up UserLite objects for many IDs, at most LOOKUP_CONCURRENCY at a time. Unknown users and failures map to null.
 * @param {Array<string|null|undefined>} ids - User IDs (duplicates and empty values are ignored).
 * @returns {Promise<Map<string, {id: string, username: string, globalName: string|null, avatarUrl: string}|null>>} Map by ID.
 */
export async function lookupUsers(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    const result = new Map();
    let index = 0;
    const worker = async () => {
        while (index < unique.length) {
            const id = unique[index];
            index += 1;
            result.set(id, await getUserLite(id).catch(() => null));
        }
    };
    await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, unique.length) }, worker));
    return result;
}

/**
 * Maps settingschanges documents to the Activity shape of the contract.
 * @param {Array<object>} docs - Lean settingschanges documents.
 * @returns {Promise<Array<object>>} Activity items.
 */
export async function toActivityItems(docs) {
    const users = await lookupUsers(docs.map((doc) => doc.actorId));
    return docs.map((doc) => ({
        id: String(doc._id),
        key: doc.key,
        oldValue: doc.oldValue ?? null,
        newValue: doc.newValue ?? null,
        actorId: doc.actorId ?? null,
        actor: users.get(doc.actorId) ?? null,
        source: doc.source ?? null,
        createdAt: doc.createdAt ?? null
    }));
}
