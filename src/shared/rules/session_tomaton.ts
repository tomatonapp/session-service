/**
 * The rules of a session, run: its first state is prepared by `init.json`, and
 * from then on `main.json` changes the state by each action and says how the
 * session stands. Nothing here holds the state: each function is handed it, and
 * one that changes it gives the state after.
 *
 * The tomaton takes the whole input for every call, and most calls have no
 * actor or no action to give. Then `actorIndex` is `NOBODY`, and the action an
 * empty one.
 */
import { type CelObject, type CelObjectSchema, type CelValue, extractEffect, type InvalidTomaton, TomatonFailed } from '@tomatonapp/tomaton';
import type { Config, RandomState } from '@tomatonapp/tomaton-app';
import { Effect } from 'effect';
import { ACTION_TOO_LARGE, isActionTooLarge } from '../actors/action_size.ts';
import { type ActorAction, actorIndicesOf, type TomatonAction } from '../actors/actors.ts';
import { anyValueOf } from '../tomaton/any_value.ts';
import { checkEveryoneIsShown, checkResult, checkSessionViews, type SessionViews } from './extracted_checks.ts';
import { MAX_SESSION_CONTEXT_BYTES } from './limits.ts';
import { invalidTomatonOf, makeSeededTomaton, proceedSeeded, type SeededTomaton, type TomatonState } from '../tomaton/seeded_tomaton.ts';
import { Refused } from './session_failure.ts';

/** What a session needs of an app: the JSON of three files of its `schema/`. */
export interface SessionApp {
	/** `main.json`: the rules. */
	readonly main: unknown;
	/** `init.json`: what prepares a session. */
	readonly init: unknown;
	/** `initial-context.json`: what `init` starts from. */
	readonly initialContext: unknown;
}

/** The `actorIndex` of an input that is about no actor. An extractor that takes an actor's part of a list by it fails at once. */
const NOBODY = -1;

/** The tomaton of `main.json` for a session of `actorCount` actors, held for as long as whoever keeps the session wants, since making one costs. */
export interface SessionTomaton {
	readonly main: SeededTomaton;
	readonly actorCount: number;
	/** The action of an input that is about none. */
	readonly emptyAction: CelValue;
}

/** What the functions of a session's tomaton are handed: the tomaton, and the state the session is in. Those of `sync/session/active_actors.ts` are too. */
export interface InState {
	readonly sessionTomaton: SessionTomaton;
	readonly state: TomatonState;
}

/** Says which file of the app a failure is in. */
export const inFile =
	(file: 'main' | 'init') =>
	({ path, message }: TomatonFailed): TomatonFailed =>
		new TomatonFailed({ path: `${file}.${path}`, message });

/** An action that says nothing, of the type `Action` of `main`, the JSON of a `main.json`. */
const emptyActionOf = (main: unknown): CelValue => {
	const { $defs } = main as { readonly $defs: Readonly<Record<string, CelObjectSchema>> };
	return anyValueOf({ schema: { $ref: '#/$defs/Action' }, definitions: $defs });
};

/** Makes the tomaton of a session of `actorCount` actors from `main`, the JSON of `main.json`. */
export const makeSessionTomaton = ({ main, actorCount }: { readonly main: unknown; readonly actorCount: number }): Effect.Effect<SessionTomaton, InvalidTomaton> =>
	Effect.gen(function* () {
		const seeded = yield* makeSeededTomaton(main);
		const emptyAction = yield* Effect.try({ try: () => emptyActionOf(main), catch: invalidTomatonOf });
		return { main: seeded, actorCount, emptyAction };
	});

/** The state a session of `actorCount` actors starts from: `initialContext` as `init`, the JSON of `init.json`, prepares it with `config`, drawing from `random`. */
export const prepareState = Effect.fnUntraced(function* ({ init, initialContext, config, actorCount, random }: {
	readonly init: unknown;
	readonly initialContext: unknown;
	readonly config: Config;
	readonly actorCount: number;
	readonly random: RandomState;
}) {
	const seeded = yield* makeSeededTomaton(init);
	const state: TomatonState = { context: initialContext as CelObject, random };
	return yield* proceedSeeded({ seeded, state, input: { actors: actorIndicesOf(actorCount), config }, maxContextBytes: MAX_SESSION_CONTEXT_BYTES }).pipe(Effect.mapError(inFile('init')));
});

/** The whole input of a session's tomaton: about nobody, and with the empty action, but for what `about` gives. An action given as `undefined` stays so, and is not of its type. `sync/session/active_actors.ts` extracts with it too. */
export const inputOf = ({ sessionTomaton: { actorCount, emptyAction }, about = {} }: { readonly sessionTomaton: SessionTomaton; readonly about?: Partial<ActorAction> }): CelObject =>
	({ actors: actorIndicesOf(actorCount), actorIndex: NOBODY, action: emptyAction, ...about }) as CelObject;

/** What the named extractors of `main.json` give in a state, for `input`. `sync/session/active_actors.ts` reads who is active with it too. */
export const extractIn = <const Name extends string>({ sessionTomaton, state: { context }, input, extractors }: InState & { readonly input: CelObject; readonly extractors: ReadonlyArray<Name> }) =>
	extractEffect({ tomaton: sessionTomaton.main.tomaton, context, input, extractors }).pipe(Effect.mapError(inFile('main')));

/** What the last call showed everyone, and what it leaves to reveal, for the very `input` it was given. */
const readSessionViews = Effect.fnUntraced(function* ({ sessionTomaton, state, input }: InState & { readonly input: CelObject }) {
	const sessionViews = (yield* extractIn({ sessionTomaton, state, input, extractors: ['views', 'audienceViews', 'revealedViews'] })) as unknown as SessionViews;
	yield* checkSessionViews({ sessionViews, actorCount: sessionTomaton.actorCount });
	return sessionViews;
});

/** What everyone is shown before the first scene, in the state the session starts from: at least a view each. */
export const readStartViews = Effect.fnUntraced(function* ({ sessionTomaton, state }: InState) {
	const sessionViews = yield* readSessionViews({ sessionTomaton, state, input: inputOf({ sessionTomaton }) });
	yield* checkEveryoneIsShown(sessionViews);
	return sessionViews;
});

/** Applies an action by the rules, and gives the state after it with the views it showed everyone. */
export const applyAction = Effect.fnUntraced(function* ({ sessionTomaton, state: before, actorAction }: InState & { readonly actorAction: ActorAction }) {
	const input = inputOf({ sessionTomaton, about: actorAction });
	const state = yield* proceedSeeded({ seeded: sessionTomaton.main, state: before, input, maxContextBytes: MAX_SESSION_CONTEXT_BYTES }).pipe(Effect.mapError(inFile('main')));
	return { state, sessionViews: yield* readSessionViews({ sessionTomaton, state, input }) };
});

/** One score for each actor, of a session that is over in this state. */
export const readResult = Effect.fnUntraced(function* ({ sessionTomaton, state }: InState) {
	const result = (yield* extractIn({ sessionTomaton, state, input: inputOf({ sessionTomaton }), extractors: ['result'] })).result as ReadonlyArray<number>;
	yield* checkResult({ result, actorCount: sessionTomaton.actorCount });
	return result;
});

/** What the actor at `actorIndex` chooses their action from in a state. It may hold what no other actor may know. */
export const readInfo = ({ sessionTomaton, state, actorIndex }: InState & { readonly actorIndex: number }): Effect.Effect<unknown, TomatonFailed> =>
	extractIn({ sessionTomaton, state, input: inputOf({ sessionTomaton, about: { actorIndex } }), extractors: ['info'] }).pipe(Effect.map(({ info }) => info));

/** Refuses an action that is not of the type `Action`, is past a limit of it, or is too large, by having the tomaton read `input`, the whole input with that action in it. Whether the rules allow it is not asked: they take every action of the type. */
export const checkActionInInput = ({ sessionTomaton, state, action, input }: InState & { readonly action: TomatonAction; readonly input: CelObject }): Effect.Effect<void, Refused | TomatonFailed> =>
	isActionTooLarge(action)
		? Effect.fail(new Refused({ reason: 'not_an_action', message: ACTION_TOO_LARGE }))
		: extractIn({ sessionTomaton, state, input, extractors: [] }).pipe(
				Effect.mapError((failure) => (failure.path === 'main.input' ? new Refused({ reason: 'not_an_action', message: failure.message }) : failure)),
				Effect.asVoid,
			);

/** Refuses an action of a session that takes one at a time, as `checkActionInInput` does. */
export const checkAction = ({ sessionTomaton, state, actorAction }: InState & { readonly actorAction: ActorAction }): Effect.Effect<void, Refused | TomatonFailed> =>
	checkActionInInput({ sessionTomaton, state, action: actorAction.action, input: inputOf({ sessionTomaton, about: actorAction }) });
