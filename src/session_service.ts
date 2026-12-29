/**
 * The front door of one session kept in one SQLite database (`schema.ts`):
 * it opens the session, takes each actor's action, performs a scene once every
 * active actor has submitted, and ends the session in failure, each one
 * call that resumes the sequencer from the tables, has it proceed, and
 * writes back what it left. Whoever keeps the session
 * decides when each call is made, and makes each one transaction of its
 * database.
 *
 * It knows nothing of names, of people, of agents or of when anyone is
 * asked: whoever chooses an actor's action submits it here. It validates no
 * file of an app: those it is given were validated before. Its Effects run
 * synchronously, as those of `session/` do.
 */
import { asc, count, eq } from 'drizzle-orm';
import { Effect, Schema } from 'effect';
import { type LiveSession, liveSessionOf } from './live_session.ts';
import type { SessionDatabase } from './session_tables.ts';
import { sessionStanding, sessionStart, recordLine, submittedAction } from './schema.ts';
import { readStored, refuse, UnfitStoredSession } from './service_failures.ts';
import { ActionSequencer, StoredActionSequencer } from './session/action_sequencer.ts';
import type { ActorAction, ActorState, TomatonAction } from './session/actors.ts';
import { ActorFailed, AGENT_ACTION_PATH } from './session/agent_actor.ts';
import { Seeds } from './session/seeds.ts';
import type { SessionFailure } from './session/session_failure.ts';
import { type RecordLine, type SessionRecord, secretLineOf } from './session/session_record.ts';
import { makeSessionTomaton, type SessionTomaton } from './session/session_tomaton.ts';
import { checkIsActorOrAudience } from './session/shown_session.ts';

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
	/** What was sent is not of the type `Action` of the tomaton, is past a limit of it, or is too large. */
	'not_an_action',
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

/** What a session needs of an app: the JSON of three files of its `schema/`. */
export interface SessionApp {
	/** `main.json`: the rules. */
	readonly main: unknown;
	/** `init.json`: what prepares a session. */
	readonly init: unknown;
	/** `initial-context.json`: what `init` starts from. */
	readonly initialContext: unknown;
}

/** What a session is opened with: the database, the app, the number of actors, which the caller holds to what the app's manifest takes, every seed, and who is told of the start. */
export interface SessionOpenedWith {
	readonly database: SessionDatabase;
	readonly app: SessionApp;
	readonly actorCount: number;
	readonly seeds: Seeds;
	readonly listeners: ReadonlyArray<number>;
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

/** Writes where the session stands now, as the sequencer holds it, in place of what was there. */
const writeStanding = ({ database, sequencer }: { readonly database: SessionDatabase; readonly sequencer: ActionSequencer }): void => {
	const { submittedActions, ...standing } = sequencer.stored;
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

/** Refuses whatever is sent for `scene` by the actor at `actorIndex` unless the session is not over, has that actor, is at that scene, and has them active. */
const checkIsAwaited = ({ actorIndex, scene, actorCount, standing }: { readonly actorIndex: number; readonly scene: number; readonly actorCount: number; readonly standing: SceneStanding }) => {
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
const actorStatesYetToSubmitOf = (sequencer: ActionSequencer) => Effect.forEach(sequencer.actorsYetToSubmit, (actorIndex) => sequencer.actorStateOf(actorIndex));

/** The live session of each listener, made from the lines a call recorded. */
const liveSessionsOf = ({ sequencer, recorded, listeners }: { readonly sequencer: ActionSequencer; readonly recorded: SessionRecord; readonly listeners: ReadonlyArray<number> }) =>
	Effect.forEach(listeners, (actorIndex) => liveSessionOf({ sequencer, record: recorded, actorIndex }));

/** The scene report of a call: what the sequencer recorded in it, the live session of each listener, the scene, the states of the actors it waits for, and whether and why the session ended. */
const sceneReportOf = Effect.fnUntraced(function* ({ sequencer, listeners }: { readonly sequencer: ActionSequencer; readonly listeners: ReadonlyArray<number> }) {
	const { recorded } = sequencer;
	const failed = recorded.find((line) => line.type === 'failed');
	const sceneReport: SceneReport = {
		recorded,
		liveSessions: yield* liveSessionsOf({ sequencer, recorded, listeners }),
		scene: sequencer.scene,
		actorStatesYetToSubmit: yield* actorStatesYetToSubmitOf(sequencer),
		isOver: sequencer.isOver,
		...(failed === undefined ? {} : { failure: failed.failure }),
	};
	return sceneReport;
});

export class SessionService {
	readonly #sessionTomaton: SessionTomaton;
	readonly #database: SessionDatabase;

	private constructor({ database, sessionTomaton }: { readonly database: SessionDatabase; readonly sessionTomaton: SessionTomaton }) {
		this.#database = database;
		this.#sessionTomaton = sessionTomaton;
	}

	/**
	 * Opens a session of `app` among `actorCount` actors in `database`, whose
	 * tables are made, and writes every table of the session. Gives the service
	 * and the scene report of the start. Refused in a database that has a
	 * session; writes nothing when the session cannot be opened, as when the
	 * rules fail at its start.
	 */
	static open({ database, app, actorCount, seeds, listeners }: SessionOpenedWith) {
		return Effect.gen(function* () {
			if ((yield* readStartRow(database)) !== undefined) {
				return yield* refuse({ reason: 'has_session', message: 'a session was started here already' });
			}
			yield* checkSeeds({ seeds, actorCount });
			yield* checkListeners({ listeners, actorCount });
			const { main, init, initialContext } = app;
			const sessionTomaton = yield* makeSessionTomaton({ main, actorCount });
			const sequencer = yield* ActionSequencer.open({ sessionTomaton, init, initialContext, seed: seeds.sessionSeed, orderSeed: seeds.orderSeed });
			const sceneReport = yield* sceneReportOf({ sequencer, listeners });
			database.insert(sessionStart).values({ id: 1, main, actorCount, seeds }).run();
			writeStanding({ database, sequencer });
			addRecordLines({ database, lines: linesToKeepOf({ recorded: sequencer.recorded, seeds }) });
			return { service: new SessionService({ database, sessionTomaton }), sceneReport };
		});
	}

	/** The service of the session `database` holds, its tomaton made again. Refused where no session was started. */
	static resume(database: SessionDatabase) {
		return Effect.gen(function* () {
			const { main, actorCount } = yield* requireStartRow(database);
			return new SessionService({ database, sessionTomaton: yield* makeSessionTomaton({ main, actorCount }) });
		});
	}

	/** Whether a session was started in `database`, over or not. */
	static canResume(database: SessionDatabase): Effect.Effect<boolean> {
		return readStartRow(database).pipe(Effect.map((row) => row !== undefined));
	}

	/** The sequencer as the tables hold it. */
	#resume() {
		const database = this.#database;
		const sessionTomaton = this.#sessionTomaton;
		return Effect.gen(function* () {
			const row = yield* requireStandingRow(database);
			const stored = yield* readStored({ schema: StoredActionSequencer, value: { ...row, submittedActions: yield* readSubmittedActions(database) }, table: 'session_standing' });
			return yield* ActionSequencer.resume({ sessionTomaton, stored });
		});
	}

	/** Writes what performing a scene or ending the session changed, as the sequencer holds it after: where the session stands, the actions submitted for the scene, and the lines recorded, with the `secret` line once the session is over. */
	#writeScene(sequencer: ActionSequencer) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const lines = linesToKeepOf({ recorded: sequencer.recorded, seeds: yield* service.readSeeds() });
			writeStanding({ database, sequencer });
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
	 * is not active, a scene that has passed, a session that is over, and what
	 * is not an action of the tomaton. Whether the one sending is that actor's
	 * person is the keeper's to check. An agent's is submitted with
	 * `submitAgentAction`.
	 */
	submit({ actorIndex, scene, action }: { readonly actorIndex: number; readonly scene: number; readonly action: TomatonAction }) {
		return this.#submitAction({ actorIndex, scene, action }).pipe(Effect.catchTag('Refused', ({ reason, message }) => refuseAction({ reason, message })));
	}

	/**
	 * Submits the action an agent chose, as `submit` does a person's, but for
	 * one that is not an action of the tomaton: that is the agent's failure
	 * (`ActorFailed`), which its keeper ends the session with, since an agent
	 * asked again would choose the same.
	 */
	submitAgentAction({ actorIndex, scene, action }: { readonly actorIndex: number; readonly scene: number; readonly action: TomatonAction }) {
		return this.#submitAction({ actorIndex, scene, action }).pipe(Effect.catchTag('Refused', ({ message }) => Effect.fail(new ActorFailed({ actorIndex, path: AGENT_ACTION_PATH, message }))));
	}

	/** Submits an action, a person's or an agent's; `Refused` for one that is not an action of the tomaton. */
	#submitAction({ actorIndex, scene, action }: ActorAction & { readonly scene: number }) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const { actorCount } = yield* requireStartRow(database);
			yield* checkIsAwaited({ actorIndex, scene, actorCount, standing: yield* readSceneStandingOf(database) });
			const sequencer = yield* service.#resume();
			yield* sequencer.submit({ actorIndex, scene, action });
			database
				.insert(submittedAction)
				.values({ actorIndex, action })
				.onConflictDoUpdate({ target: submittedAction.actorIndex, set: { action } })
				.run();
			return { isSceneReady: sequencer.isSceneReady };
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
			const { actorCount } = yield* requireStartRow(database);
			const standing = yield* readSceneStandingOf(database);
			if (!standing.isSceneReady) {
				return yield* refuse({ reason: 'scene_not_ready', message: `scene ${standing.scene} waits for actors who have not submitted, or the session is over` });
			}
			yield* checkListeners({ listeners, actorCount });
			const sequencer = yield* service.#resume();
			yield* sequencer.performScene({ listeners });
			yield* service.#writeScene(sequencer);
			return yield* sceneReportOf({ sequencer, listeners });
		});
	}

	/** Ends the session in failure, for `failure`, in the scene it is at, and writes as `performScene` does. A session that is over is left as it is. */
	endSessionInFailure({ failure, listeners }: { readonly failure: SessionFailure; readonly listeners: ReadonlyArray<number> }) {
		const database = this.#database;
		const service = this;
		return Effect.gen(function* () {
			const { actorCount } = yield* requireStartRow(database);
			yield* checkListeners({ listeners, actorCount });
			const sequencer = yield* service.#resume();
			if (!sequencer.isOver) {
				yield* sequencer.endSessionInFailure(failure);
				yield* service.#writeScene(sequencer);
			}
			return yield* sceneReportOf({ sequencer, listeners });
		});
	}

	/** Where the scene stands, resuming nothing. */
	readSceneStanding() {
		return readSceneStandingOf(this.#database);
	}

	/** The state of each actor who is active and has not submitted for the scene, in actor order: none once the session is over. */
	readActorStatesYetToSubmit() {
		return this.#resume().pipe(Effect.flatMap(actorStatesYetToSubmitOf));
	}

	/** The seeds the session was opened with. They stay on the server, like the record. */
	readSeeds() {
		return requireStartRow(this.#database).pipe(Effect.flatMap((row) => readStored({ schema: Seeds, value: row.seeds, table: 'session_start' })));
	}

	/** The session as the actor at `actorIndex`, or the audience, is shown it now, with every view so far. */
	readLiveSession(actorIndex: number) {
		const database = this.#database;
		return this.#resume().pipe(Effect.flatMap((sequencer) => liveSessionOf({ sequencer, record: readRecordLines(database), actorIndex })));
	}

	/** The live session of each of `listeners` as the session stands now, with no views: what they are told after a call that recorded nothing, such as an action submitted. */
	readLiveSessionsWithoutViews(listeners: ReadonlyArray<number>) {
		return this.#resume().pipe(Effect.flatMap((sequencer) => liveSessionsOf({ sequencer, recorded: [], listeners })));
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
