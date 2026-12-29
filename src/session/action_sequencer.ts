/**
 * The sequencer: it keeps the actions the actors submit, performs a scene with
 * them when it is asked to, and works out how the session stands for an actor.
 *
 * It does not know who takes part: whoever knows the actors asks it for their
 * states, hands it their actions, and tells it when to perform a scene. It
 * never waits: every Effect of it can be run with `Effect.runSync`.
 */
import type { TomatonFailed } from '@tomatonapp/tomaton';
import { type RandomState, seedRandom } from '@tomatonapp/tomaton-app';
import { Effect, Schema } from 'effect';
import { type ActorAction, type ActorState, AUDIENCE, type TomatonAction } from './actors.ts';
import { jsonSizeOf } from './json_size.ts';
import { DEFAULT_SCENE_LIMIT, MAX_FAILURE_MESSAGE_LENGTH, MAX_RECORD_LINE_BYTES } from './limits.ts';
import { shuffled, StoredRandomState } from './random_state.ts';
import { StoredTomatonState, type TomatonState } from './seeded_tomaton.ts';
import { failTomaton, type SessionFailure } from './session_failure.ts';
import type { AppliedAction, RecordLine, SessionRecord, StartLine } from './session_record.ts';
import { applyAction, checkAction, prepareState, readInfo, readResult, readStartViews, readWhoIsActive, type SessionTomaton } from './session_tomaton.ts';

/** Why the sequencer would not do what it was asked. */
export const ACTION_SEQUENCER_REFUSALS = [
	/** Something was submitted for an actor the session does not have. */
	'not_an_actor',
	/** Something was submitted for a scene that is no longer the current one: the session has gone on since. */
	'scene_passed',
] as const;

export class ActionSequencerRefused extends Schema.TaggedError<ActionSequencerRefused>()('ActionSequencerRefused', { reason: Schema.Literals(ACTION_SEQUENCER_REFUSALS), message: Schema.String }) {}

const refuse = ({ reason, message }: { readonly reason: (typeof ACTION_SEQUENCER_REFUSALS)[number]; readonly message: string }) => Effect.fail(new ActionSequencerRefused({ reason, message }));

/** What the actors have submitted for the current scene: the action of each actor who has, by actor index. */
export type SubmittedActions = ReadonlyMap<number, TomatonAction>;

/** What is stored of a sequencer, as plain JSON. */
export const StoredActionSequencer = Schema.Struct({
	/** The context of the session's tomaton, and the random state it draws from next. */
	...StoredTomatonState.fields,
	/** The scene the session is at: 1 before any scene is performed, and one more after each. */
	scene: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
	/** The random state the order of the next scene's actions is drawn from. */
	orderRandom: StoredRandomState,
	/** The index of each actor who is active in the scene, in actor order: none once the session is over. */
	activeActors: Schema.Array(Schema.Int),
	/** What each actor who has submitted for the current scene sent, in actor order. */
	submittedActions: Schema.Array(Schema.Struct({ actorIndex: Schema.Int, action: Schema.Record(Schema.String, Schema.Unknown) })),
	/** Whether the session is over, with its result or because it failed. */
	isOver: Schema.Boolean,
	/** Whether the session failed, which ended it without a result. Why it failed is in its record. */
	hasFailed: Schema.Boolean,
});
export type StoredActionSequencer = typeof StoredActionSequencer.Type;

/** What was submitted, in actor order. */
const inActorOrder = (submittedActions: SubmittedActions): ReadonlyArray<ActorAction> => [...submittedActions].sort(([left], [right]) => left - right).map(([actorIndex, action]) => ({ actorIndex, action }));

/** Refuses an index that is no actor's of a session of `actorCount`. */
const checkIsActor = ({ actorIndex, actorCount }: { readonly actorIndex: number; readonly actorCount: number }) =>
	Number.isInteger(actorIndex) && actorIndex >= 0 && actorIndex < actorCount ? Effect.void : refuse({ reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of ${actorCount} actors` });

/** Why a session failed when the rules did (`tomatonFailed`), on `actorAction` when they failed on an action. */
const tomatonFailureOf = ({ tomatonFailed: { path, message }, actorAction }: { readonly tomatonFailed: TomatonFailed; readonly actorAction?: ActorAction }): SessionFailure => ({
	type: 'tomaton',
	...(actorAction === undefined ? {} : { actorAction }),
	path,
	message,
});

/** A failure as it is recorded: with a message that is no longer than one line of the record can hold. */
const recordedFailureOf = (failure: SessionFailure): SessionFailure =>
	failure.type === 'scene_limit' || failure.message.length <= MAX_FAILURE_MESSAGE_LENGTH ? failure : { ...failure, message: `${failure.message.slice(0, MAX_FAILURE_MESSAGE_LENGTH)}…` };

/** Refuses a line of the record of `bytes` when it is too large to be kept, as a mistake of the views, which are most of it. */
const checkLineSize = (bytes: number): Effect.Effect<void, TomatonFailed> =>
	bytes > MAX_RECORD_LINE_BYTES ? failTomaton({ path: 'main.extractors.views', message: `the views of one scene take more than ${MAX_RECORD_LINE_BYTES} bytes in the record` }) : Effect.void;

/** What a sequencer is made from. */
interface Held {
	readonly sessionTomaton: SessionTomaton;
	readonly state: TomatonState;
	readonly orderRandom: RandomState;
	readonly scene: number;
	readonly sceneLimit: number;
}

export class ActionSequencer {
	readonly #sessionTomaton: SessionTomaton;
	#state: TomatonState;
	/** What the order of each scene's actions is drawn from. It is apart from the session's random state and from every actor's. */
	#orderRandom: RandomState;
	#scene: number;
	/** How many scenes are performed in the session before it is ended in failure. */
	readonly #sceneLimit: number;
	#activeActors: ReadonlyArray<number> = [];
	#submittedActions: SubmittedActions = new Map();
	#isOver = false;
	#hasFailed = false;
	#recorded: ReadonlyArray<RecordLine> = [];
	/** The state of each actor it was asked for since the session last changed. */
	readonly #actorStates = new Map<number, ActorState>();

	private constructor({ sessionTomaton, state, orderRandom, scene, sceneLimit }: Held) {
		this.#sessionTomaton = sessionTomaton;
		this.#state = state;
		this.#orderRandom = orderRandom;
		this.#scene = scene;
		this.#sceneLimit = sceneLimit;
	}

	/**
	 * Starts a session: prepares its first state from `initialContext` with
	 * `init`, the JSON of `init.json`, and records the start, with its first
	 * views, and the end too when it is over already. `seed` is the session's
	 * and `orderSeed` what the order of each scene's actions is drawn from,
	 * each up to four 32-bit numbers; `sceneLimit` is how many scenes are
	 * performed in the session. Fails when the start does: there is no session
	 * yet that could end in it.
	 */
	static open({
		sessionTomaton,
		init,
		initialContext,
		seed,
		orderSeed,
		sceneLimit = DEFAULT_SCENE_LIMIT,
	}: {
		readonly sessionTomaton: SessionTomaton;
		readonly init: unknown;
		readonly initialContext: unknown;
		readonly seed: ReadonlyArray<number>;
		readonly orderSeed: ReadonlyArray<number>;
		readonly sceneLimit?: number;
	}) {
		return Effect.gen(function* () {
			const state = yield* prepareState({ init, initialContext, actorCount: sessionTomaton.actorCount, random: seedRandom(seed) });
			const sequencer = new ActionSequencer({ sessionTomaton, state, orderRandom: seedRandom(orderSeed), scene: 1, sceneLimit });
			yield* sequencer.#recordStart();
			yield* sequencer.#renewStanding([]);
			return sequencer;
		});
	}

	/**
	 * The sequencer that was stored as `stored`, for the same tomaton. Nothing
	 * is applied again, and nothing is recorded until a scene is performed. The
	 * scene limit is not stored, so it is given again. Refuses something stored
	 * as submitted by an actor the session does not have.
	 */
	static resume({ sessionTomaton, stored, sceneLimit = DEFAULT_SCENE_LIMIT }: { readonly sessionTomaton: SessionTomaton; readonly stored: StoredActionSequencer; readonly sceneLimit?: number }) {
		return Effect.gen(function* () {
			yield* Effect.forEach(stored.submittedActions, ({ actorIndex }) => checkIsActor({ actorIndex, actorCount: sessionTomaton.actorCount }), { discard: true });
			const { context, random, orderRandom, scene } = stored;
			const sequencer = new ActionSequencer({ sessionTomaton, state: { context, random } as TomatonState, orderRandom, scene, sceneLimit });
			sequencer.#activeActors = stored.activeActors;
			sequencer.#submittedActions = new Map(stored.submittedActions.map(({ actorIndex, action }) => [actorIndex, action]));
			sequencer.#isOver = stored.isOver;
			sequencer.#hasFailed = stored.hasFailed;
			return sequencer;
		});
	}

	/** What is stored of the sequencer, for resuming it. It must stay on the server: it holds what the tomaton hides, and every draw to come. */
	get stored(): StoredActionSequencer {
		return {
			...this.#state,
			scene: this.#scene,
			orderRandom: this.#orderRandom,
			activeActors: this.#activeActors,
			submittedActions: inActorOrder(this.#submittedActions),
			isOver: this.#isOver,
			hasFailed: this.#hasFailed,
		};
	}

	/** The lines the session's record gained since the sequencer was opened or resumed, in order. */
	get recorded(): SessionRecord {
		return this.#recorded;
	}

	/** The scene the session is at, counted from 1: an action is submitted for it, and it is recorded with this number once it is performed. Once the session is over it is one more than the scenes performed. */
	get scene(): number {
		return this.#scene;
	}

	get actorCount(): number {
		return this.#sessionTomaton.actorCount;
	}

	/** The index of each actor who is active in the scene, in actor order: none once the session is over. */
	get activeActors(): ReadonlyArray<number> {
		return this.#activeActors;
	}

	/** Whether the session is over, with its result or because it failed. */
	get isOver(): boolean {
		return this.#isOver;
	}

	/** Whether the session failed, which ended it without a result. */
	get hasFailed(): boolean {
		return this.#hasFailed;
	}

	/** What the actors have submitted for the current scene, by actor index. */
	get submittedActions(): SubmittedActions {
		return this.#submittedActions;
	}

	/** The index of every actor the scene waits for, in actor order: each actor who is active and has not submitted for the current scene. */
	get actorsYetToSubmit(): ReadonlyArray<number> {
		return this.#activeActors.filter((actorIndex) => !this.#submittedActions.has(actorIndex));
	}

	/** Whether a scene can be performed: the session is not over, and every actor who is active has submitted. */
	get isSceneReady(): boolean {
		return !this.#isOver && this.actorsYetToSubmit.length === 0;
	}

	/** How the session stands for the actor at `actorIndex` now, with the info of that actor alone. */
	actorStateOf(actorIndex: number) {
		const sequencer = this;
		return Effect.gen(function* () {
			const known = sequencer.#actorStates.get(actorIndex);
			if (known !== undefined) {
				return known;
			}
			yield* checkIsActor({ actorIndex, actorCount: sequencer.actorCount });
			const info = yield* readInfo({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state, actorIndex });
			const actorState: ActorState = { actorIndex, actorCount: sequencer.actorCount, info, isActive: sequencer.#activeActors.includes(actorIndex) };
			sequencer.#actorStates.set(actorIndex, actorState);
			return actorState;
		});
	}

	/**
	 * Keeps `action` as what the actor at `actorIndex` submitted for `scene`,
	 * in place of an earlier one, and applies nothing. Refuses an actor the
	 * session does not have, a scene that has passed, and an action that is not
	 * one of the tomaton (`Refused`). Whether the actor is active is not asked.
	 */
	submit({ actorIndex, scene, action }: ActorAction & { readonly scene: number }) {
		const sequencer = this;
		return Effect.gen(function* () {
			yield* checkIsActor({ actorIndex, actorCount: sequencer.actorCount });
			if (scene !== sequencer.#scene) {
				return yield* refuse({ reason: 'scene_passed', message: `this was sent for scene ${scene}, and the session is at scene ${sequencer.#scene} now` });
			}
			yield* checkAction({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state, actorAction: { actorIndex, action } });
			sequencer.#submittedActions = new Map([...sequencer.#submittedActions, [actorIndex, action]]);
		});
	}

	/**
	 * Performs a scene with the actions that were submitted: applies them in a
	 * random order, records the scene with them, and only then works out how
	 * the session stands, so nobody is shown one in the middle of a scene. It
	 * applies whatever was submitted: `isSceneReady` is asked before. The state
	 * of each active actor, and of each of `listeners` who is an actor, is
	 * worked out here, so that a failure in one ends the session too.
	 *
	 * It never fails: when the rules do, the session ends in failure, and the
	 * actions applied before stand and are recorded. When as many scenes were
	 * performed as its limit lets, the session ends so with nothing applied.
	 * In a session that is over it does nothing.
	 */
	performScene({ listeners }: { readonly listeners: ReadonlyArray<number> }): Effect.Effect<void> {
		const sequencer = this;
		return Effect.gen(function* () {
			if (sequencer.#isOver) {
				return;
			}
			const scene = sequencer.#scene;
			if (scene > sequencer.#sceneLimit) {
				sequencer.#endInFailure({ scene, failure: { type: 'scene_limit', sceneLimit: sequencer.#sceneLimit } });
				return;
			}
			const failure = yield* sequencer.#applyActions(sequencer.#takeSubmittedActions());
			if (failure !== undefined) {
				sequencer.#endInFailure({ scene, failure });
				return;
			}
			yield* sequencer.#renewStanding(listeners).pipe(Effect.catchTag('TomatonFailed', (tomatonFailed) => Effect.sync(() => sequencer.#endInFailure({ scene, failure: tomatonFailureOf({ tomatonFailed }) }))));
		});
	}

	/**
	 * Ends the session in failure in the scene it is at, for a reason the
	 * sequencer learns from whoever knows the actors: one of them could not
	 * choose its action. A session that is over already is not ended again.
	 */
	endSessionInFailure(failure: SessionFailure): Effect.Effect<void> {
		return Effect.sync(() => {
			if (!this.#isOver) {
				this.#endInFailure({ scene: this.#scene, failure });
			}
		});
	}

	#record(line: RecordLine): void {
		this.#recorded = [...this.#recorded, line];
	}

	/** Records the start, with what everyone is shown before the first scene. */
	#recordStart() {
		const sequencer = this;
		return Effect.gen(function* () {
			const start: StartLine = { type: 'start', ...(yield* readStartViews({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state })) };
			yield* checkLineSize(jsonSizeOf(start));
			sequencer.#record(start);
		});
	}

	/** Gives what was submitted for the scene in the order it is applied in, which is drawn, and leaves nothing submitted. */
	#takeSubmittedActions(): ReadonlyArray<ActorAction> {
		const { items, random } = shuffled({ random: this.#orderRandom, items: inActorOrder(this.#submittedActions) });
		this.#orderRandom = random;
		this.#submittedActions = new Map();
		return items;
	}

	/** Applies actions one after another, and records the scene with those applied, which ends it. Gives why the session fails when the rules failed on one, after which none is applied. */
	#applyActions(actorActions: ReadonlyArray<ActorAction>): Effect.Effect<SessionFailure | undefined> {
		const sequencer = this;
		return Effect.gen(function* () {
			const applied: Array<AppliedAction> = [];
			let lineBytes = jsonSizeOf({ type: 'scene', scene: sequencer.#scene, actions: [] });
			let failure: SessionFailure | undefined;
			for (const actorAction of actorActions) {
				const outcome = yield* Effect.result(sequencer.#applyWithin({ actorAction, lineBytes }));
				if (outcome._tag === 'Failure') {
					failure = tomatonFailureOf({ tomatonFailed: outcome.failure, actorAction });
					break;
				}
				applied.push(outcome.success.applied);
				lineBytes = outcome.success.lineBytes;
			}
			sequencer.#record({ type: 'scene', scene: sequencer.#scene, actions: applied });
			sequencer.#scene += 1;
			return failure;
		});
	}

	/** Applies one action, unless the scene's line, of `lineBytes` before it, would be too large with it. Gives the action as it is recorded, and the size of the line with it. */
	#applyWithin({ actorAction, lineBytes }: { readonly actorAction: ActorAction; readonly lineBytes: number }) {
		const sequencer = this;
		return Effect.gen(function* () {
			const { state, sessionViews } = yield* applyAction({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state, actorAction });
			const applied: AppliedAction = { ...actorAction, ...sessionViews };
			const withApplied = lineBytes + jsonSizeOf(applied) + ','.length;
			yield* checkLineSize(withApplied);
			sequencer.#state = state;
			return { applied, lineBytes: withApplied };
		});
	}

	/** Works out how the session stands after it changed: who is active, their states and those of `listeners`, and, once it is over, the result, which is recorded as the end. */
	#renewStanding(listeners: ReadonlyArray<number>) {
		const sequencer = this;
		return Effect.gen(function* () {
			const inState = { sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state };
			const { isOver, activeActors } = yield* readWhoIsActive(inState);
			sequencer.#activeActors = activeActors;
			sequencer.#actorStates.clear();
			const informed = new Set([...activeActors, ...listeners.filter((actorIndex) => actorIndex !== AUDIENCE)]);
			yield* Effect.forEach(informed, (actorIndex) => sequencer.actorStateOf(actorIndex), { discard: true }).pipe(Effect.catchTag('ActionSequencerRefused', Effect.die));
			if (isOver) {
				const result = yield* readResult(inState);
				sequencer.#isOver = true;
				sequencer.#record({ type: 'end', scenes: sequencer.#scene - 1, result });
			}
		});
	}

	/** Ends the session in failure, recording that it failed in `scene`, and why: from then on nobody is active and nobody is given anything more. */
	#endInFailure({ scene, failure }: { readonly scene: number; readonly failure: SessionFailure }): void {
		this.#hasFailed = true;
		this.#isOver = true;
		this.#activeActors = [];
		this.#actorStates.clear();
		this.#record({ type: 'failed', scene, failure: recordedFailureOf(failure) });
	}
}
