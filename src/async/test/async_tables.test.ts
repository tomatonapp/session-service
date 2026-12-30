/** The tables of an async session, as the package's migrations make them; that the migrations are what the tables say is tested with sync's. */
import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as syncTables from '../../sync/sync_tables.ts';
import { emptyDatabase } from '../../test/async_sessions.ts';
import * as asyncTables from '../async_tables.ts';

describe('the tables of an async session', () => {
	it('are four, each named for it, and none is a sync session’s', () => {
		const names: ReadonlyArray<string> = Object.values(asyncTables).map(getTableName);
		expect([...names].sort()).toEqual(['async_agent_actor', 'async_second', 'async_session_standing', 'async_session_start']);
		expect(Object.values(syncTables).map(getTableName).filter((name) => names.includes(name))).toEqual([]);
	});

	it('are made by the migrations of the package, and empty', async () => {
		const database = await emptyDatabase();
		expect(Object.values(asyncTables).map((table) => database.select().from(table).all())).toEqual([[], [], [], []]);
	});

	it('hold one row for a viewer and a second', async () => {
		const database = await emptyDatabase();
		const add = ({ viewer, second }: { readonly viewer: number; readonly second: number }) => database.insert(asyncTables.asyncSecond).values({ viewer, second, lines: [] }).run();
		add({ viewer: 0, second: 0 });
		add({ viewer: 0, second: 1 });
		add({ viewer: -1, second: 0 });
		expect(() => add({ viewer: 0, second: 1 })).toThrow();
	});
});
