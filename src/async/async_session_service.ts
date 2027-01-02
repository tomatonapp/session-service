/**
 * The front door of one async session: it holds the session in memory between
 * calls, as `TickSequencer`, and saves it in one SQLite database
 * (`async_tables.ts`) as each second of it ends, and when it is over. Whoever
 * keeps the session holds this for as long as the session goes on, and says
 * when each tick is performed.
 *
 * It knows nothing of names, of people, of agents or of a clock. It validates
 * no file of an app: those it is given were validated before. Its Effects run
 * synchronously, as those of `async/session/` do.
 */
import type { Config } from '@tomatonapp/tomaton-app';
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import { Effect } from 'effect';
import type { ActorAction } from '../shared/actors/actors.ts';
import { checkSeeds, readStored, refuse, UnfitStoredSession } from '../shared/database/service_failures.ts';
import { inTransaction, type SessionDatabase } from '../shared/database/session_tables.ts';
import type { SessionFailure } from '../shared/rules/session_failure.ts';
import type { SessionApp } from '../shared/rules/session_tomaton.ts';
import { Seeds } from '../shared/tomaton/seeds.ts';
import { asyncSecond, asyncSessionStanding, asyncSessionStart } from './async_tables.ts';
import type { SecondLine } from './session/session_seconds.ts';
import { makeAsyncSessionTomaton } from './session/tick_rules.ts';
import { StoredTickSequencer, TickSequencer } from './session/tick_sequencer.ts';

/** What an async session is opened with: the database, the app, what was chosen for the session, which the caller validated against the app's `Config`, the number of actors and the session's length, both of which the caller holds to what the app's manifest takes, and every seed. */
export interface AsyncSessionOpenedWith {
	readonly database: SessionDatabase;
	readonly app: SessionApp;
	readonly config: Config;
	readonly actorCount: number;
	readonly seeds: Seeds;
	readonly sessionMilliseconds: number;
}

/** Where an async session stands, as anyone may be told it. */
export interface TickStanding {
	/** The session's time now. */
	readonly elapsedMilliseconds: number;
	/** How long it lasts at most. */
	readonly sessionMilliseconds: number;
	readonly isOver: boolean;
	/** One score for each actor, once the session is over. None when it failed. */
	readonly result?: ReadonlyArray<number>;
}

/** What one viewer was shown in one second of a session, as it is kept. */
export interface KeptSecond {
	/** From 0. */
	readonly second: number;
	/** Each view with its time, in order: the one of the second's first tick, and then each that differed from the one before. */
	readonly lines: ReadonlyArray<SecondLine>;
}

/** The row of how the session was started, if one was. */
const readStartRow = (database: SessionDatabase) => Effect.sync(() => database.select().from(asyncSessionStart).where(eq(asyncSessionStart.id, 1)).get());

/** The row of how the session was started; `ServiceRefused` `no_session` when there is none. */
const requireStartRow = (database: SessionDatabase) =>
	readStartRow(database).pipe(Effect.flatMap((row) => (row === undefined ? refuse({ reason: 'no_session', message: 'no async session was started here' }) : Effect.succeed(row))));

/** Where the session stood when it was last saved; `UnfitStoredSession` when a session was started and that is not kept. */
const requireStanding = (database: SessionDatabase) =>
	Effect.sync(() => database.select().from(asyncSessionStanding).where(eq(asyncSessionStanding.id, 1)).get()).pipe(
		Effect.flatMap((row) =>
			row === undefined
				? Effect.fail(new UnfitStoredSession({ table: 'async_session_standing', message: 'an async session was started and there is no row of where it stands' }))
				: readStored({ schema: StoredTickSequencer, value: row, table: 'async_session_standing' }),
		),
	);

/** Writes where the session stands now, as the sequencer holds it, in place of what was there. */
const writeStanding = ({ database, sequencer }: { readonly database: SessionDatabase; readonly sequencer: TickSequencer }): void => {
	const standing = sequencer.stored;
	database
		.insert(asyncSessionStanding)
		.values({ id: 1, ...standing })
		.onConflictDoUpdate({ target: asyncSessionStanding.id, set: standing })
		.run();
};

/** Adds the seconds the sequencer finished, a row for each viewer of each. */
const addFinishedSeconds = ({ database, sequencer }: { readonly database: SessionDatabase; readonly sequencer: TickSequencer }): void => {
	for (const { second, linesByViewer } of sequencer.finishedSeconds) {
		for (const [viewer, { lines }] of linesByViewer) {
			database.insert(asyncSecond).values({ viewer, second, lines }).run();
		}
	}
};

export class AsyncSessionService {
	readonly #database: SessionDatabase;
	readonly #sequencer: TickSequencer;

	private constructor({ database, sequencer }: { readonly database: SessionDatabase; readonly sequencer: TickSequencer }) {
		this.#database = database;
		this.#sequencer = sequencer;
	}

	/**
	 * Opens an async session of `app`, prepared with `config`, among
	 * `actorCount` actors in `database`, whose tables are made, and writes how it was started and where it stands,
	 * at 0 ms. Gives the service and the report of the start, with every
	 * viewer's view. Refused in a database that has an async session; writes
	 * nothing when the session cannot be opened, as when the rules fail at its
	 * start.
	 */
	static open({ database, app: { main, init, initialContext }, config, actorCount, seeds, sessionMilliseconds }: AsyncSessionOpenedWith) {
		return Effect.gen(function* () {
			if (yield* AsyncSessionService.canResume(database)) {
				return yield* refuse({ reason: 'has_session', message: 'an async session was started here already' });
			}
			yield* checkSeeds({ seeds, actorCount });
			const sessionTomaton = yield* makeAsyncSessionTomaton({ main, actorCount, sessionMilliseconds });
			const { sequencer, tickReport } = yield* TickSequencer.open({ sessionTomaton, init, initialContext, config, seed: seeds.sessionSeed, orderSeed: seeds.orderSeed });
			const writes = Effect.sync(() => {
				database.insert(asyncSessionStart).values({ id: 1, main, actorCount, seeds, sessionMilliseconds }).run();
				writeStanding({ database, sequencer });
			});
			yield* inTransaction({ database, effect: writes });
			return { service: new AsyncSessionService({ database, sequencer }), tickReport };
		});
	}

	/** The service of the async session `database` holds, as it stood when it was last saved: the ticks and the actions after that are lost. Refused where none was started. */
	static resume(database: SessionDatabase) {
		return Effect.gen(function* () {
			const { main, actorCount, sessionMilliseconds } = yield* requireStartRow(database);
			const stored = yield* requireStanding(database);
			const sessionTomaton = yield* makeAsyncSessionTomaton({ main, actorCount, sessionMilliseconds });
			return new AsyncSessionService({ database, sequencer: TickSequencer.resume({ sessionTomaton, stored }) });
		});
	}

	/** Whether an async session was started in `database`, over or not. */
	static canResume(database: SessionDatabase): Effect.Effect<boolean> {
		return readStartRow(database).pipe(Effect.map((row) => row !== undefined));
	}

	/** Writes where the session stands, with the seconds it finished, in one transaction. Uninterrupted, so that a second written is never held as one to write. */
	#save(): Effect.Effect<void> {
		const database = this.#database;
		const sequencer = this.#sequencer;
		const writes = Effect.sync(() => {
			addFinishedSeconds({ database, sequencer });
			writeStanding({ database, sequencer });
		});
		return inTransaction({ database, effect: writes }).pipe(
			Effect.andThen(Effect.sync(() => sequencer.releaseFinishedSeconds())),
			Effect.uninterruptible,
		);
	}

	/**
	 * Sets `action` as what the actor at `actorIndex` does at the next tick, in
	 * place of one they submitted since the last; runs no rules and writes
	 * nothing. Refuses an index that is nobody's, a session that is over, and
	 * what is not an action of the tomaton. Whether the one sending is that
	 * actor's person is the keeper's to check.
	 */
	submit({ actorIndex, action }: ActorAction) {
		return this.#sequencer.submit({ actorIndex, action });
	}

	/** Performs a tick, and gives its report. It saves the session when the tick is the last of its second, or ends the session. When the rules fail, the session ends in failure, which the report says. Refused once the session is over. */
	performTick() {
		const service = this;
		return Effect.gen(function* () {
			const tickReport = yield* service.#sequencer.performTick();
			if (tickReport.isOver || service.#sequencer.finishedSeconds.length > 0) {
				yield* service.#save();
			}
			return tickReport;
		});
	}

	/** Ends the session in failure, for `failure`, at the time it is at, saves it, and gives the report of it. A session that is over is left as it is. */
	endSessionInFailure(failure: SessionFailure) {
		const service = this;
		return Effect.gen(function* () {
			const tickReport = yield* service.#sequencer.endSessionInFailure(failure);
			yield* service.#save();
			return tickReport;
		});
	}

	/** What `viewer`, the index of an actor or `AUDIENCE`, is shown now; for `REVEALED`, the revealed view, once the session is over. Refuses (`ViewerRefused`) whoever may not be shown it. */
	readCurrentView(viewer: number) {
		return this.#sequencer.currentViewOf(viewer);
	}

	/** What `viewer` was shown in the kept seconds from second `from`, at most `count` of them, in order: none for a second that is not kept yet. Refuses as `readCurrentView` does. */
	readSeconds({ viewer, from, count }: { readonly viewer: number; readonly from: number; readonly count: number }) {
		const database = this.#database;
		return this.#sequencer.checkMayBeShown(viewer).pipe(
			Effect.map((): ReadonlyArray<KeptSecond> =>
				database
					.select({ second: asyncSecond.second, lines: asyncSecond.lines })
					.from(asyncSecond)
					.where(and(eq(asyncSecond.viewer, viewer), gte(asyncSecond.second, from), lt(asyncSecond.second, from + count)))
					.orderBy(asc(asyncSecond.second))
					.all()
					// Each was written from the lines of a second, so it is not read again.
					.map(({ second, lines }) => ({ second, lines: lines as ReadonlyArray<SecondLine> })),
			),
		);
	}

	/** Where the session stands now. */
	readStanding(): Effect.Effect<TickStanding> {
		return Effect.sync(() => {
			const { elapsedMilliseconds, sessionMilliseconds, isOver, result } = this.#sequencer;
			return { elapsedMilliseconds, sessionMilliseconds, isOver, ...(result === undefined ? {} : { result }) };
		});
	}

	/** Why the session failed, for its keeper's log alone, since it names places in the app's JSON: nothing for a session that did not fail. */
	readFailure(): Effect.Effect<SessionFailure | undefined> {
		return Effect.sync(() => this.#sequencer.failure);
	}

	/** The seeds the session was opened with. They stay on the server. */
	readSeeds() {
		return requireStartRow(this.#database).pipe(Effect.flatMap((row) => readStored({ schema: Seeds, value: row.seeds, table: 'async_session_start' })));
	}
}
