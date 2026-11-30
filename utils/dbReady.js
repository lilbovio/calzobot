/**
 * @file Database readiness check for the moderation commands. The commands call isDbReady() before they touch MongoDB,
 * so that during an outage (after startup) the user gets DB_UNAVAILABLE instead of an unhandled error or a command
 * that hangs. Only the connection state is read; no query is run.
 */
const mongoose = require('mongoose');

/* Reply shown when a command needs the database and the connection is down. */
const DB_UNAVAILABLE = '⚠️ La base de datos no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.';

/**
 * Checks whether the MongoDB connection is open right now.
 * @returns {boolean} true when mongoose.connection.readyState is 1 (connected). false while connecting, disconnected or disconnecting.
 */
function isDbReady() {
    return mongoose.connection.readyState === 1;
}

module.exports = { isDbReady, DB_UNAVAILABLE };
