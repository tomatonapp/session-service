/**
 * The sequencer of ticks: it holds a session, sets the actions the actors
 * submit, and performs a tick with them when it is asked to.
 *
 * It reads no clock: the session's time is counted from its ticks, and
 * whoever holds the sequencer says when each is performed. It never waits:
 * every Effect of it can be run with `Effect.runSync`.
 */
import { type Config, type RandomState, seedRandom } from '@tomatonapp/tomaton-app';
import { Effect, Schema } from 'effect';
import { type ActorAction, REVEALED, type TomatonAction } from '../../shared/actors/actors.ts';
import { recordedFailureOf, Refused, type SessionFailure } from '../../shared/rules/session_failure.ts';
import type { SessionApp } from '../../shared/rules/session_tomaton.ts';
import { shuffled, StoredRandomState } from '../../shared/tomaton/random_state.ts';
import { StoredTomatonState, type TomatonState } from '../../shared/tomaton/seeded_tomaton.ts';
import { TICK_MILLISECONDS } from './async_limits.ts';
import { checkSecondSize, type FinishedSecond, isLastTickOfSecond, type LinesByViewer, secondOf, withTick } from './session_seconds.ts';
import { applyTick, type AsyncSessionTomaton, checkActionOfTick, prepareAsyncState, readViewsOfStart } from './tick_rules.ts';
import { checkMayBeShown, isActor, type ViewerView, type WrittenView } from './viewers.ts';

/** A tick report: what the start, a tick and an end in failure give whoever keeps the session, to act on, as plain data. Its views are told each to their own viewer. */
export interface TickReport {
	/** The session's time after the call. */
	readonly elapsedMilliseconds: number;
	/** The view of each actor and of the audience who is shown another one than before; at the start, of everyone. */
	readonly changedViews: ReadonlyArray<ViewerView>;
	readonly isOver: boolean;
	/** One score for each actor, once the session is over and did not fail. */
	readonly result?: ReadonlyArray<number>;
	/** That the session failed, and its time when it stopped. Why is not said: that names places in the app's JSON. */
	readonly failed?: { readonly elapsedMilliseconds: number };
}

/** What is stored of a sequencer, as plain JSON: all it holds but the actions set for the next tick and the lines of a second that is not finished. */
export const StoredTickSequencer = Schema.Struct({
	/** The context of the session's tomaton, and the random state it draws from next. */
	...StoredTomatonState.fields,
	/** The random state the order of the next tick's actions is drawn from. */
	orderRandom: StoredRandomState,
	elapsedMilliseconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
	/** Whether the session is over, with its result or because it failed. */
	isOver: Schema.Boolean,
	hasFailed: Schema.Boolean,
	/** What every viewer was last shown, the revealed view among them. */
	lastViews: Schema.Array(Schema.Struct({ viewer: Schema.Int, view: Schema.Unknown })),
	/** The result of a session that is over and did not fail. */
	result: Schema.NullOr(Schema.Array(Schema.Int)),
	/** The `SessionFailure` of one that failed, which was written from one and is not checked again. */
	failure: Schema.NullOr(Schema.Unknown),
});
export type StoredTickSequencer = typeof StoredTickSequencer.Type;

/** What every viewer is shown at a tick, worked out before any of it is held. */
interface ShownAtTick {
	/** Every viewer's view, by viewer. */
	readonly writtenViews: ReadonlyMap<number, WrittenView>;
	/** The lines of the tick's second, with those of the tick. */
	readonly linesByViewer: LinesByViewer;
	/** The views that differ from what their viewer was shown before, the revealed one left out. */
	readonly changedViews: ReadonlyArray<ViewerView>;
}

/** `viewerViews`, by viewer, each with its JSON. */
const writtenViewsOf = (viewerViews: ReadonlyArray<ViewerView>): ReadonlyMap<number, WrittenView> => new Map(viewerViews.map(({ viewer, view }) => [viewer, { view, json: JSON.stringify(view) }]));

/** What was submitted, in actor order. */
const inActorOrder = (submittedActions: ReadonlyMap<number, TomatonAction>): ReadonlyArray<ActorAction> =>
	[...submittedActions].sort(([left], [right]) => left - right).map(([actorIndex, action]) => ({ actorIndex, action }));

/** What a sequencer is made from. */
interface Held {
	readonly sessionTomaton: AsyncSessionTomaton;
	readonly state: TomatonState;
	readonly orderRandom: RandomState;
	readonly elapsedMilliseconds: number;
}

export class TickSequencer {
	readonly #sessionTomaton: AsyncSessionTomaton;
	#state: TomatonState;
	/** What the order of each tick's actions is drawn from. It is apart from the session's random state and from every agent's. */
	#orderRandom: RandomState;
	#elapsedMilliseconds: number;
	/** The action each actor submitted since the last tick, by actor index. */
	#submittedActions: ReadonlyMap<number, TomatonAction> = new Map();
	/** What every viewer was last shown, by viewer, which the next view is compared with. */
	#lastViews: ReadonlyMap<number, WrittenView> = new Map();
	/** The lines of the second the session is in: none once its last tick is performed. */
	#linesByViewer: LinesByViewer = new Map();
	#finishedSeconds: ReadonlyArray<FinishedSecond> = [];
	#isOver = false;
	#result: ReadonlyArray<number> | undefined;
	#failure: SessionFailure | undefined;

	private constructor({ sessionTomaton, state, orderRandom, elapsedMilliseconds }: Held) {
		this.#sessionTomaton = sessionTomaton;
		this.#state = state;
		this.#orderRandom = orderRandom;
		this.#elapsedMilliseconds = elapsedMilliseconds;
	}

	/**
	 * Starts a session, at 0 ms, and gives its sequencer with the report of the
	 * start. `config` is what was chosen for the session, `seed` is the
	 * session's, and `orderSeed` what the order of each tick's actions is drawn from, each up to four 32-bit numbers. Fails when
	 * the start does: there is no session yet that could end in it.
	 */
	static open({
		sessionTomaton,
		init,
		initialContext,
		config,
		seed,
		orderSeed,
	}: Omit<SessionApp, 'main'> & { readonly sessionTomaton: AsyncSessionTomaton; readonly config: Config; readonly seed: ReadonlyArray<number>; readonly orderSeed: ReadonlyArray<number> }) {
		return Effect.gen(function* () {
			const state = yield* prepareAsyncState({ sessionTomaton, init, initialContext, config, random: seedRandom(seed) });
			const viewerViews = yield* readViewsOfStart({ sessionTomaton, state });
			const sequencer = new TickSequencer({ sessionTomaton, state, orderRandom: seedRandom(orderSeed), elapsedMilliseconds: 0 });
			const shown = sequencer.#shownAt({ viewerViews, elapsedMilliseconds: 0 });
			yield* checkSecondSize({ linesByViewer: shown.linesByViewer, elapsedMilliseconds: 0 });
			sequencer.#hold(shown);
			return { sequencer, tickReport: sequencer.#reportOf(shown.changedViews) };
		});
	}

	/** The sequencer that was stored as `stored`, for the same tomaton, with no action set. */
	static resume({ sessionTomaton, stored }: { readonly sessionTomaton: AsyncSessionTomaton; readonly stored: StoredTickSequencer }): TickSequencer {
		const { context, random, orderRandom, elapsedMilliseconds, lastViews } = stored;
		const sequencer = new TickSequencer({ sessionTomaton, state: { context, random } as TomatonState, orderRandom, elapsedMilliseconds });
		if (elapsedMilliseconds === 0 && !stored.isOver) {
			// Second 0 is the only one a session is stored in before it is finished: its first line is the start's.
			sequencer.#hold(sequencer.#shownAt({ viewerViews: lastViews, elapsedMilliseconds }));
		} else {
			sequencer.#lastViews = writtenViewsOf(lastViews);
		}
		sequencer.#isOver = stored.isOver;
		sequencer.#result = stored.result ?? undefined;
		sequencer.#failure = (stored.failure as SessionFailure | null) ?? undefined;
		return sequencer;
	}

	/** What is stored of the sequencer, for resuming it. It must stay on the server: it holds what the tomaton hides, and every draw to come. */
	get stored(): StoredTickSequencer {
		return {
			...this.#state,
			orderRandom: this.#orderRandom,
			elapsedMilliseconds: this.#elapsedMilliseconds,
			isOver: this.#isOver,
			hasFailed: this.#failure !== undefined,
			lastViews: [...this.#lastViews].map(([viewer, { view }]) => ({ viewer, view })),
			result: this.#result ?? null,
			failure: this.#failure ?? null,
		};
	}

	/** The session's time: how many ticks were performed, in milliseconds. */
	get elapsedMilliseconds(): number {
		return this.#elapsedMilliseconds;
	}

	/** How long the session lasts at most, of its own time. */
	get sessionMilliseconds(): number {
		return this.#sessionTomaton.sessionMilliseconds;
	}

	/** Whether the session is over, with its result or because it failed. */
	get isOver(): boolean {
		return this.#isOver;
	}

	/** One score for each actor, once the session is over and did not fail. */
	get result(): ReadonlyArray<number> | undefined {
		return this.#result;
	}

	/** Why the session failed, if it did. It must stay on the server: it names places in the app's JSON. */
	get failure(): SessionFailure | undefined {
		return this.#failure;
	}

	/** The seconds that were finished and are not kept yet, in order. */
	get finishedSeconds(): ReadonlyArray<FinishedSecond> {
		return this.#finishedSeconds;
	}

	/** Holds the finished seconds no longer, now that they are kept. */
	releaseFinishedSeconds(): void {
		this.#finishedSeconds = [];
	}

	/** Refuses a viewer who may not be shown the session as it stands now, as `checkMayBeShown` does. */
	checkMayBeShown(viewer: number) {
		return checkMayBeShown({ viewer, actorCount: this.#sessionTomaton.actorCount, isOver: this.#isOver });
	}

	/** What `viewer` is shown now. Refuses whoever may not be shown it. */
	currentViewOf(viewer: number) {
		return this.checkMayBeShown(viewer).pipe(Effect.map(() => this.#lastViews.get(viewer)?.view));
	}

	/**
	 * Sets `action` as what the actor at `actorIndex` does at the next tick, in
	 * place of one they submitted since the last, and runs no rules. Refuses
	 * every action once the session is over, an actor the session does not have,
	 * and an action that is not one of the tomaton.
	 */
	submit({ actorIndex, action }: ActorAction) {
		const sequencer = this;
		return Effect.gen(function* () {
			yield* sequencer.#checkGoesOn();
			yield* sequencer.#checkIsActor(actorIndex);
			yield* checkActionOfTick({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state, actorAction: { actorIndex, action }, elapsedMilliseconds: sequencer.#elapsedMilliseconds });
			sequencer.#submittedActions = new Map([...sequencer.#submittedActions, [actorIndex, action]]);
		});
	}

	/**
	 * Performs a tick with the actions that were submitted since the last, also
	 * when there are none, and gives its report. When the rules fail, or a
	 * viewer would be shown more than a second may take, the session ends in
	 * failure at this tick's time, with nothing else of the tick kept. Refused
	 * once the session is over.
	 */
	performTick(): Effect.Effect<TickReport, Refused> {
		const sequencer = this;
		return Effect.gen(function* () {
			yield* sequencer.#checkGoesOn();
			const elapsedMilliseconds = sequencer.#elapsedMilliseconds + TICK_MILLISECONDS;
			const outcome = yield* Effect.result(sequencer.#tickAt(elapsedMilliseconds));
			sequencer.#elapsedMilliseconds = elapsedMilliseconds;
			if (outcome._tag === 'Failure') {
				const { path, message } = outcome.failure;
				return sequencer.#endInFailure({ type: 'tomaton', path, message });
			}
			const { state, shown, result } = outcome.success;
			sequencer.#state = state;
			sequencer.#result = result;
			sequencer.#isOver = result !== undefined;
			sequencer.#hold(shown);
			if (sequencer.#isOver || isLastTickOfSecond(elapsedMilliseconds)) {
				sequencer.#finishSecond();
			}
			return sequencer.#reportOf(shown.changedViews);
		});
	}

	/** Ends the session in failure at the time it is at, for a reason its keeper gives, such as a tick that took too long, and gives the report of it. A session that is over already is not ended again. */
	endSessionInFailure(failure: SessionFailure): Effect.Effect<TickReport> {
		return Effect.sync(() => (this.#isOver ? this.#reportOf([]) : this.#endInFailure(failure)));
	}

	/** Refuses what is asked of a session that is over. */
	#checkGoesOn(): Effect.Effect<void, Refused> {
		return this.#isOver ? Effect.fail(new Refused({ reason: 'session_over', message: 'the session is over' })) : Effect.void;
	}

	/** Refuses an index that is no actor's of the session. */
	#checkIsActor(actorIndex: number): Effect.Effect<void, Refused> {
		const { actorCount } = this.#sessionTomaton;
		return isActor({ actorIndex, actorCount }) ? Effect.void : Effect.fail(new Refused({ reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of ${actorCount}` }));
	}

	/** Gives what was submitted for the tick in the order the rules are given it, which is drawn, and leaves nothing submitted. */
	#takeSubmittedActions(): ReadonlyArray<ActorAction> {
		const { items, random } = shuffled({ random: this.#orderRandom, items: inActorOrder(this.#submittedActions) });
		this.#orderRandom = random;
		this.#submittedActions = new Map();
		return items;
	}

	/** Runs the rules for the tick at `elapsedMilliseconds`, with what was submitted for it, and gives the state after it, what everyone is then shown and the result, if the session is over. It holds none of them, so that a tick that fails leaves the session as it was. */
	#tickAt(elapsedMilliseconds: number) {
		const sequencer = this;
		return Effect.gen(function* () {
			const { state, viewerViews, result } = yield* applyTick({ sessionTomaton: sequencer.#sessionTomaton, state: sequencer.#state, actions: sequencer.#takeSubmittedActions(), elapsedMilliseconds });
			const shown = sequencer.#shownAt({ viewerViews, elapsedMilliseconds });
			yield* checkSecondSize({ linesByViewer: shown.linesByViewer, elapsedMilliseconds });
			return { state, shown, result };
		});
	}

	/** `viewerViews`, one for every viewer, as what each is shown at `elapsedMilliseconds`, after what is held. */
	#shownAt({ viewerViews, elapsedMilliseconds }: { readonly viewerViews: ReadonlyArray<ViewerView>; readonly elapsedMilliseconds: number }): ShownAtTick {
		const writtenViews = writtenViewsOf(viewerViews);
		const changedViews = viewerViews.filter(({ viewer }) => writtenViews.get(viewer)?.json !== this.#lastViews.get(viewer)?.json);
		return {
			writtenViews,
			linesByViewer: withTick({ linesByViewer: this.#linesByViewer, elapsedMilliseconds, writtenViews, changedViewers: new Set(changedViews.map(({ viewer }) => viewer)) }),
			changedViews: changedViews.filter(({ viewer }) => viewer !== REVEALED),
		};
	}

	/** Holds `shown` as what everyone was last shown, with the lines of its second. */
	#hold({ writtenViews, linesByViewer }: ShownAtTick): void {
		this.#lastViews = writtenViews;
		this.#linesByViewer = linesByViewer;
	}

	/** Puts the lines held among the finished seconds, unless none is held, as when a session fails right after a second was finished. */
	#finishSecond(): void {
		const [firstViewerLines] = this.#linesByViewer.values();
		const [firstLine] = firstViewerLines?.lines ?? [];
		if (firstLine !== undefined) {
			this.#finishedSeconds = [...this.#finishedSeconds, { second: secondOf(firstLine.elapsedMilliseconds), linesByViewer: this.#linesByViewer }];
			this.#linesByViewer = new Map();
		}
	}

	/** Ends the session in failure, and gives the report of it, which shows nobody anything more. */
	#endInFailure(failure: SessionFailure): TickReport {
		this.#isOver = true;
		this.#failure = recordedFailureOf(failure);
		this.#submittedActions = new Map();
		this.#finishSecond();
		return this.#reportOf([]);
	}

	/** The report of how the session stands now, with `changedViews`. */
	#reportOf(changedViews: ReadonlyArray<ViewerView>): TickReport {
		return {
			elapsedMilliseconds: this.#elapsedMilliseconds,
			changedViews,
			isOver: this.#isOver,
			...(this.#result === undefined ? {} : { result: this.#result }),
			...(this.#failure === undefined ? {} : { failed: { elapsedMilliseconds: this.#elapsedMilliseconds } }),
		};
	}
}
