/**
 * The rules of a session that goes tick by tick, run: its first state, an
 * action checked, and a tick performed. Nothing here holds the state: each
 * function is handed it, and one that changes it gives the state after.
 */
import type { CelObject, CelValue, InvalidTomaton, TomatonFailed } from '@tomatonapp/tomaton';
import type { Config, RandomState } from '@tomatonapp/tomaton-app';
import { Effect } from 'effect';
import { type ActorAction, actorIndicesOf, AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import { checkOneForEachActor, checkResult } from '../../shared/rules/extracted_checks.ts';
import { MAX_SESSION_CONTEXT_BYTES } from '../../shared/rules/limits.ts';
import type { Refused } from '../../shared/rules/session_failure.ts';
import { checkActionInInput, extractIn, inFile, makeSessionTomaton, type SessionApp, type SessionTomaton } from '../../shared/rules/session_tomaton.ts';
import { makeSeededTomaton, proceedSeeded, type TomatonState } from '../../shared/tomaton/seeded_tomaton.ts';
import type { ViewerView } from './viewers.ts';

/** The tomaton of an async session's `main.json`, with what holds for the whole session. */
export interface AsyncSessionTomaton extends SessionTomaton {
	/** How long the session lasts at most, of its own time. */
	readonly sessionMilliseconds: number;
}

/** An async session's tomaton, and the state the session is in. */
interface InAsyncState {
	readonly sessionTomaton: AsyncSessionTomaton;
	readonly state: TomatonState;
}

/** What a tick is performed with: the actions set for it, in the order they are applied in, and the session's time at it. */
interface TickInput {
	readonly actions: ReadonlyArray<ActorAction>;
	readonly elapsedMilliseconds: number;
}

/** Makes the tomaton of an async session of `actorCount` actors that lasts `sessionMilliseconds` from `main`, the JSON of `main.json`. */
export const makeAsyncSessionTomaton = ({ main, actorCount, sessionMilliseconds }: { readonly main: unknown; readonly actorCount: number; readonly sessionMilliseconds: number }): Effect.Effect<AsyncSessionTomaton, InvalidTomaton> =>
	makeSessionTomaton({ main, actorCount }).pipe(Effect.map((sessionTomaton) => ({ ...sessionTomaton, sessionMilliseconds })));

/** The whole input of `main.json` for a tick, or for an action before it. */
const inputOfTick = ({ sessionTomaton: { actorCount, sessionMilliseconds }, actions, elapsedMilliseconds }: TickInput & { readonly sessionTomaton: AsyncSessionTomaton }): CelObject => ({
	actors: actorIndicesOf(actorCount),
	actions: actions.map(({ actorIndex, action }) => ({ actorIndex, action: action as CelObject })),
	elapsedMilliseconds,
	sessionMilliseconds,
});

/** The state an async session starts from: the app's initial context as its `init.json` prepares it with `config`, drawing from `random`. */
export const prepareAsyncState = Effect.fnUntraced(function* ({ sessionTomaton: { actorCount, sessionMilliseconds }, init, initialContext, config, random }: Omit<SessionApp, 'main'> & {
	readonly sessionTomaton: AsyncSessionTomaton;
	readonly config: Config;
	readonly random: RandomState;
}) {
	const seeded = yield* makeSeededTomaton(init);
	const state: TomatonState = { context: initialContext as CelObject, random };
	const input: CelObject = { actors: actorIndicesOf(actorCount), sessionMilliseconds, config };
	return yield* proceedSeeded({ seeded, state, input, maxContextBytes: MAX_SESSION_CONTEXT_BYTES }).pipe(Effect.mapError(inFile('init')));
});

/** The names of the extractors that give views. */
const VIEW_EXTRACTORS = ['views', 'audienceView', 'revealedView'];

/** The view of every viewer among what the extractors gave: each actor's in actor order, the audience's, and the revealed one. Fails unless there is one for each actor. */
const viewerViewsOf = Effect.fnUntraced(function* ({ extracted, sessionTomaton: { actorCount } }: { readonly extracted: Readonly<Record<string, CelValue>>; readonly sessionTomaton: AsyncSessionTomaton }) {
	const views = extracted.views as ReadonlyArray<CelValue>;
	yield* checkOneForEachActor({ list: views, actorCount, path: 'main.extractors.views' });
	const viewerViews: ReadonlyArray<ViewerView> = [
		...views.map((view, viewer) => ({ viewer, view })),
		{ viewer: AUDIENCE, view: extracted.audienceView },
		{ viewer: REVEALED, view: extracted.revealedView },
	];
	return viewerViews;
});

/** What every viewer is shown at the start, before the first tick, in the state the session starts from. */
export const readViewsOfStart = Effect.fnUntraced(function* ({ sessionTomaton, state }: InAsyncState) {
	const input = inputOfTick({ sessionTomaton, actions: [], elapsedMilliseconds: 0 });
	const extracted = yield* extractIn({ sessionTomaton, state, input, extractors: VIEW_EXTRACTORS });
	return yield* viewerViewsOf({ extracted, sessionTomaton });
});

/** Refuses an action sent at `elapsedMilliseconds` that is not of the type `Action`, is past a limit of it, or is too large. */
export const checkActionOfTick = ({ sessionTomaton, state, actorAction, elapsedMilliseconds }: InAsyncState & { readonly actorAction: ActorAction; readonly elapsedMilliseconds: number }): Effect.Effect<void, Refused | TomatonFailed> =>
	checkActionInInput({ sessionTomaton, state, action: actorAction.action, input: inputOfTick({ sessionTomaton, actions: [actorAction], elapsedMilliseconds }) });

/** One score for each actor, of a session that `input`, its last tick's, left over in this state. */
const readResultOfTick = Effect.fnUntraced(function* ({ sessionTomaton, state, input }: InAsyncState & { readonly input: CelObject }) {
	const result = (yield* extractIn({ sessionTomaton, state, input, extractors: ['result'] })).result as ReadonlyArray<number>;
	yield* checkResult({ result, actorCount: sessionTomaton.actorCount });
	return result;
});

/** Runs the rules once for a tick, and gives the state after it, what every viewer is then shown, and the result when the session is over: when `isOver` says so, or when its time is up. */
export const applyTick = Effect.fnUntraced(function* ({ sessionTomaton, state: before, actions, elapsedMilliseconds }: InAsyncState & TickInput) {
	const input = inputOfTick({ sessionTomaton, actions, elapsedMilliseconds });
	const state = yield* proceedSeeded({ seeded: sessionTomaton.main, state: before, input, maxContextBytes: MAX_SESSION_CONTEXT_BYTES }).pipe(Effect.mapError(inFile('main')));
	const extracted = yield* extractIn({ sessionTomaton, state, input, extractors: [...VIEW_EXTRACTORS, 'isOver'] });
	const viewerViews = yield* viewerViewsOf({ extracted, sessionTomaton });
	const isOver = extracted.isOver === true || elapsedMilliseconds >= sessionTomaton.sessionMilliseconds;
	return { state, viewerViews, result: isOver ? yield* readResultOfTick({ sessionTomaton, state, input }) : undefined };
});
