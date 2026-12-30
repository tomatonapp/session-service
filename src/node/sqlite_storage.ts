/**
 * A SQLite database of Node's own (`node:sqlite`), a file or one in memory,
 * behind the part of a Durable Object's storage that Drizzle's driver for
 * one calls, so that the devkit and the tests keep a session as a room's
 * object does.
 */
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/durable-sqlite';
import { Effect } from 'effect';
import { type SessionDatabase, migrateSessionTables } from '../shared/database/session_tables.ts';

/** The path of a database kept in memory, for as long as it is held. */
export const IN_MEMORY = ':memory:';

/** The rows a statement gave, as a Durable Object's `sql.exec` gives them: as objects by column name, one at a time or all at once, or as arrays of values. */
export interface SqliteCursor {
	readonly columnNames: ReadonlyArray<string>;
	toArray(): Array<Record<string, SQLOutputValue>>;
	next(): IteratorResult<Record<string, SQLOutputValue>>;
	raw(): { toArray(): Array<Array<SQLOutputValue>> };
}

/** What Drizzle's driver for a Durable Object calls of its storage: a statement run with its values, and a transaction around a function. */
export interface SqliteStorage {
	readonly sql: { exec(query: string, ...bindings: ReadonlyArray<SQLInputValue>): SqliteCursor };
	transactionSync<Value>(closure: () => Value): Value;
}

/** A cursor of `rows`, arrays of values in the order of `columnNames`. */
const cursorOf = ({ rows, columnNames }: { readonly rows: ReadonlyArray<Array<SQLOutputValue>>; readonly columnNames: ReadonlyArray<string> }): SqliteCursor => {
	const objects = rows.map((row) => Object.fromEntries(columnNames.map((name, index) => [name, row[index] ?? null])));
	let read = 0;
	return {
		columnNames,
		toArray: () => objects.slice(read),
		next: () => {
			const value = objects[read];
			read += 1;
			return value === undefined ? { done: true, value: undefined } : { done: false, value };
		},
		raw: () => ({ toArray: () => rows.slice(read) }),
	};
};

/** Runs `query` with `bindings` at once, as a Durable Object does, and gives the rows it gave: none for a statement that gives no columns. */
const execOf =
	(database: DatabaseSync) =>
	(query: string, ...bindings: ReadonlyArray<SQLInputValue>): SqliteCursor => {
		const statement = database.prepare(query);
		const columnNames = statement.columns().map(({ name }) => name);
		if (columnNames.length === 0) {
			statement.run(...bindings);
			return cursorOf({ rows: [], columnNames });
		}
		statement.setReturnArrays(true);
		return cursorOf({ rows: statement.all(...bindings) as unknown as Array<Array<SQLOutputValue>>, columnNames });
	};

/** Runs `closure` in a transaction of `database`, committed when it returns and rolled back when it throws; one inside another is a savepoint. */
const transactionOf = (database: DatabaseSync) => {
	let depth = 0;
	return <Value>(closure: () => Value): Value => {
		const savepoint = `nested_${depth}`;
		database.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
		depth += 1;
		try {
			const value = closure();
			depth -= 1;
			database.exec(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
			return value;
		} catch (error) {
			depth -= 1;
			database.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
			throw error;
		}
	};
};

/** How long a statement waits for a file another process is writing, in milliseconds, before it fails. */
const WAIT_FOR_OTHER_WRITER_MILLISECONDS = 5_000;

/** The SQLite database at `path`, made when it is not there, or one in memory for `IN_MEMORY`, as a Durable Object's storage. */
export const openSqliteStorage = (path: string): SqliteStorage => {
	const database = new DatabaseSync(path, { timeout: WAIT_FOR_OTHER_WRITER_MILLISECONDS });
	return { sql: { exec: execOf(database) }, transactionSync: transactionOf(database) };
};

/** The database a session is kept in at `path`, as it is: its tables are not made, so it is opened at once, for a file whose tables `openSessionDatabase` made. */
export const sessionDatabaseAt = (path: string): SessionDatabase =>
	// Drizzle's types name Cloudflare's storage, of which this is the part its driver calls.
	drizzle(openSqliteStorage(path) as unknown as Parameters<typeof drizzle>[0]);

/** The database a session is kept in, at `path` or in memory, with its tables made when they are not there. */
export const openSessionDatabase = (path: string) =>
	Effect.gen(function* () {
		const database = sessionDatabaseAt(path);
		yield* migrateSessionTables(database);
		return database;
	});
