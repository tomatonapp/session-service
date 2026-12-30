/**
 * The tables an async session and its agent actors are kept in, in the same
 * database a sync session's would be. A keeper holds the session in memory, and
 * these are written as each second of it ends. JSON is kept as text, and read
 * back with its schema wherever it is trusted.
 *
 * `npm run migrations` writes a migration for what changed here; a keeper
 * whose database holds some of these exports them again, for a list of
 * migrations of its own.
 */
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** How the session was started, one row, written once. */
export const asyncSessionStart = sqliteTable('async_session_start', {
	/** Always 1. */
	id: integer('id').primaryKey(),
	/** The JSON of `main.json`, whose tomaton is made again whenever the session is resumed. `init.json` and the initial context are used once and not kept. */
	main: text('main', { mode: 'json' }).notNull(),
	actorCount: integer('actor_count').notNull(),
	/** The `Seeds` the session was opened with. */
	seeds: text('seeds', { mode: 'json' }).notNull(),
	/** How long the session lasts at most, of its own time. */
	sessionMilliseconds: integer('session_milliseconds').notNull(),
});

/** Where the session stood when it was last saved, one row, written when it starts, as each second ends, and when it is over: a `StoredTickSequencer`. */
export const asyncSessionStanding = sqliteTable('async_session_standing', {
	/** Always 1. */
	id: integer('id').primaryKey(),
	elapsedMilliseconds: integer('elapsed_milliseconds').notNull(),
	/** Whether the session is over or the session failed. */
	isOver: integer('is_over', { mode: 'boolean' }).notNull(),
	hasFailed: integer('has_failed', { mode: 'boolean' }).notNull(),
	/** The context of the session's tomaton. */
	context: text('context', { mode: 'json' }).notNull(),
	/** The random state the tomaton draws from next. */
	random: text('random', { mode: 'json' }).notNull(),
	/** The random state of the order of each tick's actions. */
	orderRandom: text('order_random', { mode: 'json' }).notNull(),
	/** What each viewer was last shown. */
	lastViews: text('last_views', { mode: 'json' }).notNull(),
	/** The result, none until the session is over, and none when it failed. */
	result: text('result', { mode: 'json' }),
	/** Why the session failed, none when it did not. */
	failure: text('failure', { mode: 'json' }),
});

/** What one viewer was shown in one second of the session, written once the second ends. A row for each viewer, since a row holds only so much. */
export const asyncSecond = sqliteTable(
	'async_second',
	{
		/** The index of an actor, `AUDIENCE`, or `REVEALED`. */
		viewer: integer('viewer').notNull(),
		/** From 0. */
		second: integer('second').notNull(),
		/** The lines of the second, in order. */
		lines: text('lines', { mode: 'json' }).notNull(),
	},
	({ viewer, second }) => [primaryKey({ columns: [viewer, second] })],
);

/** Each actor that is an agent, by its actor index: its agent, and what it left when it was last saved. */
export const asyncAgentActor = sqliteTable('async_agent_actor', {
	actorIndex: integer('actor_index').primaryKey(),
	/** The agent's JSON. */
	agent: text('agent', { mode: 'json' }).notNull(),
	/** The agent's context, as it left it. */
	context: text('context', { mode: 'json' }).notNull(),
	/** Its random state. */
	random: text('random', { mode: 'json' }).notNull(),
});
