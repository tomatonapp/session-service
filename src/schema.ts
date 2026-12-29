/**
 * The tables a session and its agent actors are kept in, in a SQLite database:
 * a file of the devkit's, which holds them all, or on the site a room's
 * Durable Object's, which holds the session's, and an agent actor's own, which
 * holds its row of `agent_actor`. JSON is kept as text, and read back with
 * its schema wherever it is trusted.
 *
 * `npm run migrations` writes a migration for what changed here; a keeper
 * whose database holds some of these exports them again, for a list of
 * migrations of its own.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** How the session was started, one row, written once. */
export const sessionStart = sqliteTable('session_start', {
	/** Always 1. */
	id: integer('id').primaryKey(),
	/** The JSON of `main.json`, whose tomaton is made again whenever the session is resumed. `init.json` and the initial context are used once and not kept. */
	main: text('main', { mode: 'json' }).notNull(),
	actorCount: integer('actor_count').notNull(),
	/** The `Seeds` the session was opened with. */
	seeds: text('seeds', { mode: 'json' }).notNull(),
});

/** Each actor that is an agent, by its actor index: its agent, and what it left, written when it is opened and each time it chooses an action. */
export const agentActor = sqliteTable('agent_actor', {
	actorIndex: integer('actor_index').primaryKey(),
	/** The agent's JSON. */
	agent: text('agent', { mode: 'json' }).notNull(),
	/** The agent's context, as it left it. */
	context: text('context', { mode: 'json' }).notNull(),
	/** Its random state. */
	random: text('random', { mode: 'json' }).notNull(),
	/** The scene it last chose an action for, none before it chose one. */
	scene: integer('scene'),
	/** The action it chose for that scene. */
	action: text('action', { mode: 'json' }),
});

/** Where the session stands, one row, written when the session starts and when a scene is performed. */
export const sessionStanding = sqliteTable('session_standing', {
	/** Always 1. */
	id: integer('id').primaryKey(),
	/** The scene the session is at, from 1. */
	scene: integer('scene').notNull(),
	/** Whether the session is over or the session failed. */
	isOver: integer('is_over', { mode: 'boolean' }).notNull(),
	hasFailed: integer('has_failed', { mode: 'boolean' }).notNull(),
	/** The indices of the actors who are active in this scene; none once it is over. */
	activeActors: text('active_actors', { mode: 'json' }).notNull(),
	/** The context of the session's tomaton. */
	context: text('context', { mode: 'json' }).notNull(),
	/** The random state the tomaton draws from next. */
	random: text('random', { mode: 'json' }).notNull(),
	/** The random state of the order of each scene's actions. */
	orderRandom: text('order_random', { mode: 'json' }).notNull(),
});

/** The action of each actor who submitted for the scene, emptied when the scene is performed. */
export const submittedAction = sqliteTable('submitted_action', {
	actorIndex: integer('actor_index').primaryKey(),
	action: text('action', { mode: 'json' }).notNull(),
});

/** Each line of the record, added to. */
export const recordLine = sqliteTable('record_line', {
	/** From 0. */
	lineNumber: integer('line_number').primaryKey(),
	/** The line's `type`. */
	type: text('type').notNull(),
	/** The line as JSON. */
	line: text('line', { mode: 'json' }).notNull(),
});
