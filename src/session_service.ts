/**
 * The front door of one session kept in one SQLite database (`schema.ts`):
 * it opens the session, takes each actor's action, performs a scene once every
 * active actor has submitted, and ends the session in failure, each one
 * call that resumes the sequencer and the recorder from the tables, has
 * them proceed, and writes back what they left. Whoever keeps the session
 * decides when each call is made, and makes each one transaction of its
 * database.
 *
 * It knows nothing of names, of people, of agents or of when anyone is
 * asked: whoever chooses an actor's action submits it here. Its Effects run
 * synchronously, as those of `tomaton-v1/src/session/` do.
 */
import {
	checkIsActorOrAudience,
	type TomatonAction,
	ActionSequencer,
	type SessionFailure,
	SessionRecorder,
	type SessionRecord,
	type ActorState,
	type RecordLine,
	readTomaton,
	Seeds,
	secretLineOf,
	StoredActionSequencer,
	StoredRecorder,
	type ValidTomaton,
} from '@tomatonapp/tomaton-v1';
import { asc, count, eq } from 'drizzle-orm';
import { Effect, Schema } from 'effect';
import { type LiveSession, liveSessionOf } from './live_session.ts';
import type { SessionDatabase } from './session_tables.ts';
import { sessionStanding, sessionStart, recordLine, submittedAction } from './schema.ts';
import { readStored, refuse, UnfitStoredSession } from './service_failures.ts';

/** Why an action was not submitted. */
export const ACTION_REFUSALS = [
	/** The session has no actor of that index. */
	'not_an_actor',
	/** The actor is not active in the scene. */
	'not_active',
	/** The action was sent for another scene than the one the session is at. */
	'scene_passed',
	/** The session is over. */
	'session_over',
] as const;

export class ActionRefused extends Schema.TaggedError<ActionRefused>()('ActionRefused', { reason: Schema.Literals(ACTION_REFUSALS), message: Schema.String }) {}

/** A scene report: what opening a session, performing a scene and ending a session in failure give whoever keeps the session, to act on, as plain data. */
export interface SceneReport {
	/** The lines of the record the call added, without the `secret` line, which is kept and given to nobody. */
	readonly recorded: SessionRecord;
	/** The live session of each listener the call was given, made from the lines it added. */
	readonly liveSessions: ReadonlyArray<LiveSession>;
	/** The scene the session is at after the call, which an action chosen now is submitted for. */
	readonly scene: number;
	/** The state of each actor who is active and has not submitted, in actor order: none once the session is over. */
	readonly actorStatesYetToSubmit: ReadonlyArray<ActorState>;
	readonly isOver: boolean;
	/** Why the session failed, when the call ended it so. */
	readonly failure?: SessionFailure;
}

/** Where the scene stands, read from the tables without resuming the sequencer, in its own names. */
export interface SceneStanding {
	/** The scene the session is at, from 1; once it is over, one more than the scenes performed. */
	readonly scene: number;
	readonly isOver: boolean;
	/** The index of each actor who is active in the scene, in actor order; none once the session is over. */
	readonly activeActors: ReadonlyArray<number>;
	/** Whether the session is not over and every active actor has submitted. */
	readonly isSceneReady: boolean;
	/** The index of each actor who is active and has not submitted, in actor order. */
	readonly actorsYetToSubmit: ReadonlyArray<number>;
}

/** What a session is opened with: the database, the tomaton's JSON, the number of actors, every seed, and who is told of the start. */
export interface SessionOpenedWith {
	readonly database: SessionDatabase;
	readonly tomatonInput: unknown;
	readonly actorCount: number;
	readonly seeds: Seeds;
	readonly listeners: ReadonlyArray<number>;
}

/** A sequencer resumed from the tables, with the recorder that watches it. */
interface Resumed {
	readonly sequencer: ActionSequencer;
	readonly recorder: SessionRecorder;
}

const ActiveActors = Schema.Array(Schema.Int);
const SubmittedActionRow = Schema.Struct({ actorIndex: Schema.Int, action: Schema.Record(Schema.String, Schema.Unknown) });

const refuseAction = ({ reason, message }: { readonly reason: (typeof ACTION_REFUSALS)[number]; readonly message: string }) => Effect.fail(new ActionRefused({ reason, message }));

/** The row of how the session was started, if one was. */
const readStartRow = (database: SessionDatabase) => Effect.sync(() => database.select().from(sessionStart).where(eq(sessionStart.id, 1)).get());

/** The row of how the session was started; `ServiceRefused` `no_session` when there is none. */
const requireStartRow = (database: SessionDatabase) =>
	readStartRow(database).pipe(Effect.flatMap((row) => (row === undefined ? refuse({ reason: 'no_session', message: 'no session was started here' }) : Effect.succeed(row))));

/** The row of where the session stands; `UnfitStoredSession` when a session was started and there is none. */
const requireStandingRow = (database: SessionDatabase) =>
	Effect.sync(() => database.select().from(sessionStanding).where(eq(sessionStanding.id, 1)).get()).pipe(
		Effect.flatMap((row) => (row === undefined ? Effect.fail(new UnfitStoredSession({ table: 'session_standing', message: 'a session was started and there is no row of where it stands' })) : Effect.succeed(row))),
	);

/** The action of each actor who submitted for the scene, in actor order. */
const readSubmittedActions = (database: SessionDatabase) =>
	Effect.forEach(database.select().from(submittedAction).orderBy(asc(submittedAction.actorIndex)).all(), (row) => readStored({ schema: SubmittedActionRow, value: row, table: 'submitted_action' }));

/** Where the scene stands: the columns of `session_standing` that say so, and who submitted. */
const readSceneStandingOf = Effect.fnUntraced(function* (database: SessionDatabase) {
	yield* requireStartRow(database);
	const row = yield* requireStandingRow(database);
	const activeActors = row.isOver ? [] : yield* readStored({ schema: ActiveActors, value: row.activeActors, table: 'session_standing' });
	const submitted = new Set((yield* readSubmittedActions(database)).map(({ actorIndex }) => actorIndex));
	const actorsYetToSubmit = activeActors.filter((actorIndex) => !submitted.has(actorIndex)).sort((left, right) => left - right);
	const standing: SceneStanding = { scene: row.scene, isOver: row.isOver, activeActors, isSceneReady: !row.isOver && actorsYetToSubmit.length === 0, actorsYetToSubmit };
	return standing;
});

/** Every line of the record, in order. Each was written from a line of a record, so it is not read again. */
const readRecordLines = (database: SessionDatabase): SessionRecord =>
	database
		.select({ line: recordLine.line })
		.from(recordLine)
		.orderBy(asc(recordLine.lineNumber))
		.all()
		.map(({ line }) => line as RecordLine);

/** Adds `lines` after the last line of the record, one row each. */
const addRecordLines = ({ database, lines }: { readonly database: SessionDatabase; readonly lines: ReadonlyArray<RecordLine> }): void => {
	const held = database.select({ lines: count() }).from(recordLine).get()?.lines ?? 0;
	lines.forEach((line, index) => {
		database
			.insert(recordLine)
			.values({ lineNumber: held + index, type: line.type, line })
			.run();
	});
};

/** The lines of a call to keep: those recorded, and right after an `end` or a `failed` the `secret` line, every seed. */
const linesToKeepOf = ({ recorded, seeds }: { readonly recorded: SessionRecord; readonly seeds: Seeds }): SessionRecord =>
	recorded.some((line) => line.type === 'end' || line.type === 'failed') ? [...recorded, secretLineOf(seeds)] : recorded;

/** Writes where the session stands now, as the sequencer and the recorder hold it, in place of what was there. */
const writeStanding = ({ database, sequencer, recorder }: { readonly database: SessionDatabase; readonly sequencer: ActionSequencer; readonly recorder: SessionRecorder }): void => {
	const { runner, scene, orderRandom, hasFailed } = sequencer.stored;
	const standing = {
		scene,
		isOver: sequencer.isOver,
		hasFailed,
		activeActors: sequencer.actorStates.filter((state) => state.isActive).map((state) => state.actorIndex),
		runnerState: runner,
		orderRandom,
		recorder: recorder.stored,
	};
	database
		.insert(sessionStanding)
		.values({ id: 1, ...standing })
		.onConflictDoUpdate({ target: sessionStanding.id, set: standing })
		.run();
};

/** Refuses each listener that is neither an actor of a session of `actorCount` nor the audience. */
const checkListeners = ({ listeners, actorCount }: { readonly listeners: ReadonlyArray<number>; readonly actorCount: number }) =>
	Effect.forEach(listeners, (actorIndex) => checkIsActorOrAudience({ actorCount, actorIndex }), { discard: true });

/** Refuses seeds without one for each actor. */
const checkSeeds = ({ seeds, actorCount }: { readonly seeds: Seeds; readonly actorCount: number }) =>
	seeds.actorSeeds.length === actorCount
		? Effect.void
		: refuse({ reason: 'seeds_do_not_match', message: `a session of ${actorCount} actors has a seed for each, and ${seeds.actorSeeds.length} were given` });

/** Refuses an action for `scene` from the actor at `actorIndex` unless the session is not over, has that actor, is at that scene, and has them active. */
const checkAction = ({ actorIndex, scene, actorCount, standing }: { readonly actorIndex: number; readonly scene: number; readonly actorCount: number; readonly standing: SceneStanding }) => {
	if (standing.isOver) {
		return refuseAction({ reason: 'session_over', message: 'the session is over' });
	}
	if (!Number.isInteger(actorIndex) || actorIndex < 0 || actorIndex >= actorCount) {
		return refuseAction({ reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of ${actorCount}` });
	}
	if (scene !== standing.scene) {
		return refuseAction({ reason: 'scene_passed', message: `this was sent for scene ${scene}, and the session is at scene ${standing.scene} now` });
	}
	if (!standing.activeActors.includes(actorIndex)) {
		return refuseAction({ reason: 'not_active', message: `actor ${actorIndex} is not active now` });
	}
	return Effect.void;
};

/** The state of each actor the sequencer's scene waits for, in actor order. */
const actorStatesYetToSubmitOf = (sequencer: ActionSequencer): ReadonlyArray<ActorState> =>
	sequencer.actorsYetToSubmit.flatMap((actorIndex) => {
		const state = sequencer.actorStates[actorIndex];
		return state === undefined ? [] : [state];
	});

/** The live session of each listener, made from the lines a call recorded. */
const liveSessionsOf = ({ sequencer, recorded, listeners }: { readonly sequencer: ActionSequencer; readonly recorded: SessionRecord; readonly listeners: ReadonlyArray<number> }) =>
	Effect.forEach(listeners, (actorIndex) => liveSessionOf({ sequencer, record: recorded, actorIndex }));

/** The scene report of a call: what it recorded, the live session of each listener, the scene, the states of the actors it waits for, and whether and why the session ended. */
const sceneReportOf = Effect.fnUntraced(function* ({ sequencer, recorded, listeners }: { readonly sequencer: ActionSequencer; readonly recorded: SessionRecord; readonly listeners: ReadonlyArray<number> }) {
	const failed = recorded.find((line) => line.type === 'failed');
	const sceneReport: SceneReport = {
		recorded,
		liveSessions: yield* liveSessionsOf({ sequencer, recorded, listeners }),
		scene: sequencer.scene,
		actorStatesYetToSubmit: actorStatesYetToSubmitOf(sequencer),
		isOver: sequencer.isOver,
		...(failed === undefined ? {} : { failure: failed.failure }),
	};
	return sceneReport;
});

export class SessionService {
	readonly tomaton: ValidTomaton;
	readonly #database: SessionDatabase;

	private constructor({ database, tomaton }: { readonly database: SessionDatabase; readonly tomaton: ValidTomaton }) {
		this.#database = database;
		this.tomaton = tomaton;
	}

	/**
	 * Opens a session of `tomatonInput` among `actorCount` actors in `database`,
	 * whose tables are made: reads the tomaton, opens the recorder and the
	 * sequencer, and writes every table of the session. Gives the service and
	 * the scene report of the start. Refused in a database that has a session;
	 * writes nothing when the session cannot be opened.
	 */
	static open({ database, tomatonInput, actorCount, seeds, listeners }: SessionOpenedWith) {
		return Effect.gen(function* () {
			if ((yield* readStartRow(database)) !== undefined) {
				return yield* refuse({ reason: 'has_session', message: 'a session was started here already' });
			}
			const tomaton = yield* readTomaton(tomatonInput);
			yield* checkSeeds({ seeds, actorCount });
			yield* checkListeners({ listeners, actorCount });
			const recorder = SessionRecorder.open();
			const sequencer = yield* ActionSequencer.open({ tomaton, actorCount, seed: seeds.sessionSeed, orderSeed: seeds.orderSeed, recorder });
			recorder.watch(sequencer.progressStore);
			database.insert(sessionStart).values({ id: 1, tomaton: tomatonInput, actorCount, seeds }).run();
			writeStanding({ database, sequencer, recorder });
			addRecordLines({ database, lines: recorder.record });
			const sceneReport = yield* sceneReportOf({ sequencer, recorded: recorder.record, listeners });
			return { service: new SessionService({ database, tomaton }), sceneReport };
		});
	}

	/** The service of the session `database` holds, its tomaton read again. Refused where no session was started. */
	static resume(database: SessionDatabase) {
		return Effect.gen(function* () {
			const startRow = yield* requireStartRow(database);
			const tomaton = yield* readTomaton(startRow.tomaton);
			return new SessionService({ database, tomaton });
		});
	}

	/** Whether a session was started in `database`, over or not. */
	static canResume(database: SessionDatabase): Effect.Effect<boolean> {
		return readStartRow(database).pipe(Effect.map((row) => row !== undefined));
	}

	/** The sequencer as the tables hold it, with a recorder resumed to watch it. */
	#resume() {
		const database = this.#database;
		const tomaton = this.tomaton;
		return Effect.gen(function* () {
			const row = yield* requireStandingRow(database);
			const stored = yield* readStored({
				schema: StoredActionSequencer,
				value: { runner: row.runnerState, scene: row.scene, orderRandom: row.orderRandom, submittedActions: yield* readSubmittedActions(database), hasFailed: row.hasFailed },
				table: 'session_standing',
			});
			const recorder = SessionRecorder.resume({ stored: yield* readStored({ schema: StoredRecorder, value: row.recorder, table: 'session_standing' }) });
			const sequencer = yield* ActionSequencer.resume({ tomaton, stored, recorder });
			recorder.watch(sequencer.progressStore);
			const resumed: Resumed = { sequencer, recorder };
			return resumed;
		});
	}

	/** Writes what performing a scene or ending the session changed, as the sequencer and the recorder hold it after: where the session stands, the actions submitted for the scene, and the lines recorded, with the `secret` line once the session is over. */
	#writeScene(resumed: Resumed) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const { sequencer, recorder } = resumed;
			const lines = linesToKeepOf({ recorded: recorder.record, seeds: yield* service.readSeeds() });
			writeStanding({ database, sequencer, recorder });
			database.delete(submittedAction).run();
			for (const [actorIndex, action] of sequencer.submittedActions) {
				database.insert(submittedAction).values({ actorIndex, action }).run();
			}
			addRecordLines({ database, lines });
		});
	}

	/**
	 * Writes `action` as the action of the actor at `actorIndex` for `scene`,
	 * in place of one they submitted, and applies nothing; gives whether the
	 * scene can be performed now. Refuses an index that is nobody's, an actor who
	 * is not active, a scene that has passed and a session that is over.
	 * Whether the one sending is that actor's person or agent is the keeper's
	 * to check.
	 */
	submit({ actorIndex, scene, action }: { readonly actorIndex: number; readonly scene: number; readonly action: TomatonAction }) {
		const database = this.#database;
		return Effect.gen(function* () {
			const startRow = yield* requireStartRow(database);
			yield* checkAction({ actorIndex, scene, actorCount: startRow.actorCount, standing: yield* readSceneStandingOf(database) });
			database
				.insert(submittedAction)
				.values({ actorIndex, action })
				.onConflictDoUpdate({ target: submittedAction.actorIndex, set: { action } })
				.run();
			return { isSceneReady: (yield* readSceneStandingOf(database)).isSceneReady };
		});
	}

	/**
	 * Performs a scene with the actions submitted, and writes what it did. When
	 * the tomaton's own rules fail, or the session has reached its scene limit, the
	 * session ends in failure, which is written all the same and given in the
	 * scene report. Refused when the scene is not ready.
	 */
	performScene({ listeners }: { readonly listeners: ReadonlyArray<number> }) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const startRow = yield* requireStartRow(database);
			const standing = yield* readSceneStandingOf(database);
			if (!standing.isSceneReady) {
				return yield* refuse({ reason: 'scene_not_ready', message: `scene ${standing.scene} waits for actors who have not submitted, or the session is over` });
			}
			yield* checkListeners({ listeners, actorCount: startRow.actorCount });
			const resumed = yield* service.#resume();
			yield* resumed.sequencer.performScene().pipe(Effect.catchTag('TomatonFailed', () => Effect.void));
			yield* service.#writeScene(resumed);
			return yield* sceneReportOf({ sequencer: resumed.sequencer, recorded: resumed.recorder.record, listeners });
		});
	}

	/** Ends the session in failure, for `failure`, in the scene it is at, and writes as `performScene` does. A session that is over is left as it is. */
	endSessionInFailure({ failure, listeners }: { readonly failure: SessionFailure; readonly listeners: ReadonlyArray<number> }) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const startRow = yield* requireStartRow(database);
			yield* checkListeners({ listeners, actorCount: startRow.actorCount });
			const resumed = yield* service.#resume();
			if (resumed.sequencer.isOver) {
				return yield* sceneReportOf({ sequencer: resumed.sequencer, recorded: [], listeners });
			}
			yield* resumed.sequencer.endSessionInFailure(failure);
			yield* service.#writeScene(resumed);
			return yield* sceneReportOf({ sequencer: resumed.sequencer, recorded: resumed.recorder.record, listeners });
		});
	}

	/** Where the scene stands, resuming nothing. */
	readSceneStanding() {
		return readSceneStandingOf(this.#database);
	}

	/** The state of each actor who is active and has not submitted for the scene, in actor order: none once the session is over. */
	readActorStatesYetToSubmit() {
		return this.#resume().pipe(Effect.map(({ sequencer }) => actorStatesYetToSubmitOf(sequencer)));
	}

	/** The seeds the session was opened with. They stay on the server, like the record. */
	readSeeds() {
		return requireStartRow(this.#database).pipe(Effect.flatMap((row) => readStored({ schema: Seeds, value: row.seeds, table: 'session_start' })));
	}

	/** The session as the actor at `actorIndex`, or the audience, is shown it now, with every view so far. */
	readLiveSession(actorIndex: number) {
		const database = this.#database;
		return this.#resume().pipe(Effect.flatMap(({ sequencer }) => liveSessionOf({ sequencer, record: readRecordLines(database), actorIndex })));
	}

	/** The live session of each of `listeners` as the session stands now, with no views: what they are told after a call that recorded nothing, such as an action submitted. */
	readLiveSessionsWithoutViews(listeners: ReadonlyArray<number>) {
		return this.#resume().pipe(Effect.flatMap(({ sequencer }) => liveSessionsOf({ sequencer, recorded: [], listeners })));
	}

	/** Every line of the record so far, in order, with the `secret` line last once the session is over. */
	readRecord(): Effect.Effect<SessionRecord> {
		return Effect.sync(() => readRecordLines(this.#database));
	}

	/** Whether the session is over. */
	isOver(): Effect.Effect<boolean> {
		return Effect.sync(() => this.#database.select({ isOver: sessionStanding.isOver }).from(sessionStanding).where(eq(sessionStanding.id, 1)).get()?.isOver ?? false);
	}
}
