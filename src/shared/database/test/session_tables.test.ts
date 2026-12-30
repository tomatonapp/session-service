/** An effect run in one transaction of the database a session is kept in, and the making of its tables, from the package's migrations or a keeper's own list, on a database of its own. */
import { drizzle } from 'drizzle-orm/durable-sqlite';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../../../migrations/migrations.ts';
import { inTransaction, type SessionDatabase, type Migrations, migrateSessionTables, migrateTables } from '../session_tables.ts';
import { IN_MEMORY, openSqliteStorage, type SqliteStorage } from '../../../node/index.ts';

/** A database in memory with no table, and the storage under it. */
const emptyDatabase = (): { readonly storage: SqliteStorage; readonly database: SessionDatabase } => {
	const storage = openSqliteStorage(IN_MEMORY);
	return { storage, database: drizzle(storage as unknown as Parameters<typeof drizzle>[0]) };
};

/** The names of the package's tables, in order. */
const SESSION_TABLES = ['agent_actor', 'async_agent_actor', 'async_second', 'async_session_standing', 'async_session_start', 'record_line', 'session_standing', 'session_start', 'submitted_action'];

/** The names of the tables of `storage`, Drizzle's own among them, in order. */
const tablesOf = (storage: SqliteStorage): ReadonlyArray<unknown> =>
	storage.sql
		.exec("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
		.toArray()
		.map(({ name }) => name);

describe('inTransaction', () => {
	/** A database in memory with the session's tables, and the number of its record's rows. */
	const migrated = async () => {
		const { storage, database } = emptyDatabase();
		await Effect.runPromise(migrateSessionTables(database));
		const linesOf = () => storage.sql.exec('SELECT count(*) AS lines FROM record_line').toArray()[0]?.lines;
		const addLine = (lineNumber: number) => Effect.sync(() => storage.sql.exec('INSERT INTO record_line (line_number, type, line) VALUES (?, ?, ?)', lineNumber, 'start', '{}'));
		return { database, linesOf, addLine };
	};

	it('commits what an effect that succeeds wrote, and gives what it gave', async () => {
		const { database, linesOf, addLine } = await migrated();
		expect(Effect.runSync(inTransaction({ database, effect: addLine(0).pipe(Effect.as('done')) }))).toBe('done');
		expect(linesOf()).toBe(1);
	});

	it('rolls back what an effect that fails wrote, and fails with what it failed with', async () => {
		const { database, linesOf, addLine } = await migrated();
		const failed = Effect.runSync(Effect.flip(inTransaction({ database, effect: addLine(0).pipe(Effect.andThen(Effect.fail('refused'))) })));
		expect([failed, linesOf()]).toEqual(['refused', 0]);
	});

	it('rolls back what an effect that dies wrote, and dies with what it died with', async () => {
		const { database, linesOf, addLine } = await migrated();
		const died = () => Effect.runSync(inTransaction({ database, effect: addLine(0).pipe(Effect.andThen(Effect.die(new Error('broken')))) }));
		expect(died).toThrow('broken');
		expect(linesOf()).toBe(0);
	});

	it('runs nothing until it is run', async () => {
		const { database, linesOf, addLine } = await migrated();
		inTransaction({ database, effect: addLine(0) });
		expect(linesOf()).toBe(0);
	});
});

describe('migrateSessionTables', () => {
	it('makes every table a session of either type and its agent actors are kept in, and the one Drizzle keeps the migrations it made in', async () => {
		const { storage, database } = emptyDatabase();
		await Effect.runPromise(migrateSessionTables(database));
		expect(tablesOf(storage)).toEqual(['__drizzle_migrations', ...SESSION_TABLES]);
	});

	it('leaves a database that has them all as it is', async () => {
		const { storage, database } = emptyDatabase();
		await Effect.runPromise(migrateSessionTables(database));
		storage.sql.exec('INSERT INTO record_line (line_number, type, line) VALUES (0, ?, ?)', 'start', '{}');
		await Effect.runPromise(migrateSessionTables(database));
		expect(storage.sql.exec('SELECT count(*) AS lines FROM record_line').toArray()).toEqual([{ lines: 1 }]);
	});

	it('fails with why when a table cannot be made', async () => {
		const { storage, database } = emptyDatabase();
		storage.sql.exec('CREATE TABLE agent_actor (other integer)');
		const failure = await Effect.runPromise(Effect.flip(migrateSessionTables(database)));
		expect([failure._tag, failure.message.length > 0]).toEqual(['MigrationFailed', true]);
	});
});

describe('migrateTables', () => {
	/** The package's migrations, and after them one of a keeper's own, written later, which makes a table of its own beside the session's. */
	const OWN_INDEX = MIGRATIONS.journal.entries.length;
	const lastWritten = Math.max(...MIGRATIONS.journal.entries.map(({ when }) => when));
	const withOwnTable: Migrations = {
		journal: { entries: [...MIGRATIONS.journal.entries, { idx: OWN_INDEX, when: lastWritten + 1, tag: 'own_table', breakpoints: true }] },
		migrations: { ...MIGRATIONS.migrations, [`m${String(OWN_INDEX).padStart(4, '0')}`]: 'CREATE TABLE own_table (id integer PRIMARY KEY)' },
	};

	it("runs a keeper's own list, the session's tables among it, and then only what a database has not run", async () => {
		const { storage, database } = emptyDatabase();
		await Effect.runPromise(migrateSessionTables(database));
		await Effect.runPromise(migrateTables({ database, migrations: withOwnTable }));
		await Effect.runPromise(migrateTables({ database, migrations: withOwnTable }));
		expect(tablesOf(storage)).toEqual(['__drizzle_migrations', ...SESSION_TABLES, 'own_table'].sort());
	});
});
