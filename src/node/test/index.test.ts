/** What the session service's entry for Node gives. */
import { describe, expect, it } from 'vitest';
import * as node from '../index.ts';

describe('@tomatonapp/session-service/node', () => {
	it("exports a SQLite database of Node's own and the database a session is kept in, opened on it", () => {
		expect(Object.keys(node).sort()).toEqual(['IN_MEMORY', 'openSessionDatabase', 'openSqliteStorage', 'sessionDatabaseAt']);
	});
});
