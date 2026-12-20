/**
 * The session service's entry for Node, the one folder of it that imports from
 * `node:`: a SQLite file, or a database in memory, kept as a room's Durable
 * Object keeps its session.
 */
export { IN_MEMORY, sessionDatabaseAt, openSessionDatabase, openSqliteStorage, type SqliteCursor, type SqliteStorage } from './sqlite_storage.ts';
