/** A SQLite database of Node's own behind the part of a Durable Object's storage Drizzle calls: its statements, its transactions, and a session kept in a file between two opens. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PASS, take } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { afterEach, describe, expect, it } from 'vitest';
import { SyncSessionService } from '../../sync/sync_session_service.ts';
import { submittedAction } from '../../sync/sync_tables.ts';
import { openIn, TAKES_ONE } from '../../test/services.ts';
import { IN_MEMORY, sessionDatabaseAt, openSessionDatabase, openSqliteStorage } from '../sqlite_storage.ts';

let folders: Array<string> = [];

afterEach(() => {
	for (const folder of folders) {
		rmSync(folder, { recursive: true, force: true });
	}
	folders = [];
});

/** A database in memory with one table of two rows. */
const withRows = () => {
	const storage = openSqliteStorage(IN_MEMORY);
	storage.sql.exec('CREATE TABLE line (number integer PRIMARY KEY, text text)');
	storage.sql.exec('INSERT INTO line (number, text) VALUES (?, ?), (?, ?)', 1, 'one', 2, 'two');
	return storage;
};

/** The texts of the table `withRows` made, in order. */
const textsOf = (storage: ReturnType<typeof openSqliteStorage>): ReadonlyArray<unknown> =>
	storage.sql
		.exec('SELECT text FROM line ORDER BY number')
		.toArray()
		.map(({ text }) => text);

describe('openSqliteStorage', () => {
	it('gives the rows of a statement by column name, all at once or one at a time, and as arrays of values', () => {
		const storage = withRows();
		const select = 'SELECT number, text FROM line ORDER BY number';
		const cursor = storage.sql.exec(select);
		expect([cursor.columnNames, cursor.next().value, cursor.toArray()]).toEqual([['number', 'text'], { number: 1, text: 'one' }, [{ number: 2, text: 'two' }]]);
		expect(storage.sql.exec(select).raw().toArray()).toEqual([
			[1, 'one'],
			[2, 'two'],
		]);
		expect(storage.sql.exec('SELECT number FROM line WHERE number = 9').next().done).toBe(true);
	});

	it('runs a statement that gives no rows at once, before anything is read of it', () => {
		const storage = withRows();
		storage.sql.exec('DELETE FROM line WHERE number = ?', 1);
		expect(textsOf(storage)).toEqual(['two']);
	});

	it('commits what a transaction wrote when it returns, and gives what it returned', () => {
		const storage = withRows();
		expect(storage.transactionSync(() => storage.sql.exec("UPDATE line SET text = 'first' WHERE number = 1") && 'done')).toBe('done');
		expect(textsOf(storage)).toEqual(['first', 'two']);
	});

	it('rolls back what a transaction wrote when it throws, and throws on', () => {
		const storage = withRows();
		const failing = () =>
			storage.transactionSync(() => {
				storage.sql.exec("UPDATE line SET text = 'first' WHERE number = 1");
				throw new Error('refused');
			});
		expect(failing).toThrow('refused');
		expect(textsOf(storage)).toEqual(['one', 'two']);
	});

	it('rolls back a transaction inside another alone, keeping what the outer one wrote', () => {
		const storage = withRows();
		storage.transactionSync(() => {
			storage.sql.exec("UPDATE line SET text = 'first' WHERE number = 1");
			try {
				storage.transactionSync(() => {
					storage.sql.exec("UPDATE line SET text = 'second' WHERE number = 2");
					throw new Error('refused');
				});
			} catch {
				// The inner one is refused, and the outer one goes on.
			}
		});
		expect(textsOf(storage)).toEqual(['first', 'two']);
	});
});

describe('openSessionDatabase', () => {
	it('keeps a session in a file, read again by a database opened on it later', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'session-service-file-'));
		folders.push(folder);
		const path = join(folder, 'room.sqlite');
		const { service } = Effect.runSync(openIn({ database: await Effect.runPromise(openSessionDatabase(path)), agentNumbers: [undefined, TAKES_ONE] }));
		Effect.runSync(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const reopened = Effect.runSync(SyncSessionService.resume(await Effect.runPromise(openSessionDatabase(path))));
		expect(Effect.runSync(reopened.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0], isSceneReady: true, actorsYetToSubmit: [] });
	});
});

describe('sessionDatabaseAt', () => {
	it('opens at once a file whose tables were made, as it is', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'session-service-file-'));
		folders.push(folder);
		const path = join(folder, 'room.sqlite');
		Effect.runSync(openIn({ database: await Effect.runPromise(openSessionDatabase(path)), agentNumbers: [undefined, TAKES_ONE] }));
		expect(Effect.runSync(SyncSessionService.canResume(sessionDatabaseAt(path)))).toBe(true);
	});

	it('makes no table', () => {
		const database = sessionDatabaseAt(IN_MEMORY);
		expect(database.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
	});

	it('runs calls in a transaction, as a keeper does, and keeps nothing of them when one throws after they wrote', async () => {
		const database = await Effect.runPromise(openSessionDatabase(IN_MEMORY));
		const { service } = Effect.runSync(openIn({ database, agentNumbers: [undefined, TAKES_ONE] }));
		const failing = () =>
			database.transaction(() => {
				Effect.runSync(service.submit({ actorIndex: 0, scene: 1, action: PASS }));
				Effect.runSync(service.submit({ actorIndex: 1, scene: 1, action: PASS }));
			});
		expect(failing).toThrow();
		expect(database.select().from(submittedAction).all()).toEqual([]);
	});
});
