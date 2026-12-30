/**
 * A tomaton with what its functions draw from: made of a file of an app, and
 * proceeded from a state that holds the random state beside the context. The
 * rules of a session, its preparation and an agent are each run so.
 */
import { type CelObject, InvalidTomaton, proceedEffect, type Tomaton, TomatonFailed } from '@tomatonapp/tomaton';
import { makeSyncTomaton, type RandomSource, type RandomState, seedRandom } from '@tomatonapp/tomaton-app';
import { Effect, Schema } from 'effect';
import { jsonSizeOf } from './json_size.ts';
import { MAX_STATES } from '../rules/limits.ts';
import { StoredRandomState } from './random_state.ts';

/** A tomaton, and the source its `random` and `shuffle` draw from. It is held between calls, and what the source holds then means nothing: `proceedSeeded` sets it. */
export interface SeededTomaton {
	readonly tomaton: Tomaton;
	readonly source: RandomSource;
}

/** What a tomaton changes: its context, and the random state it draws from next. It must stay on the server: it holds what the tomaton hides and every draw to come. */
export interface TomatonState {
	readonly context: CelObject;
	readonly random: RandomState;
}

/** A `TomatonState` as it is stored. The context is checked against its type when the tomaton is next run. */
export const StoredTomatonState = Schema.Struct({ context: Schema.Record(Schema.String, Schema.Unknown), random: StoredRandomState });

/** What a thrown value says. */
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The failure of JSON so unlike a tomaton that reading it threw `thrown`. */
export const invalidTomatonOf = (thrown: unknown): InvalidTomaton => new InvalidTomaton({ mistakes: [{ path: '', message: messageOf(thrown) }] });

/** Makes the tomaton of `given`, the JSON of a `main.json`, an `init.json` or an `agent.json`. The JSON is trusted: one that is no tomaton at all fails too, and is a mistake of whoever kept it. */
export const makeSeededTomaton = (given: unknown): Effect.Effect<SeededTomaton, InvalidTomaton> => {
	const source: RandomSource = { state: seedRandom([]) };
	return makeSyncTomaton({ given: given as object, source }).pipe(
		Effect.map((tomaton) => ({ tomaton, source })),
		Effect.catchDefect((defect) => Effect.fail(invalidTomatonOf(defect))),
	);
};

/** Refuses a context whose JSON takes more than `maxContextBytes`. The tomaton counts about as many while it runs, and this is what is kept. */
const checkContextSize = ({ context, maxContextBytes }: { readonly context: CelObject; readonly maxContextBytes: number }): Effect.Effect<void, TomatonFailed> =>
	jsonSizeOf(context) > maxContextBytes ? Effect.fail(new TomatonFailed({ path: 'context', message: `the context is larger than ${maxContextBytes} bytes` })) : Effect.void;

/**
 * Gives the state after `input`. The tomaton draws from the random state of
 * `state`, whatever was drawn before, so a call made again draws the same, and
 * one that fails leaves whoever holds `state` with it as it was.
 */
export const proceedSeeded = Effect.fnUntraced(function* ({
	seeded: { tomaton, source },
	state,
	input,
	maxContextBytes,
}: {
	readonly seeded: SeededTomaton;
	readonly state: TomatonState;
	readonly input: CelObject;
	readonly maxContextBytes: number;
}) {
	source.state = state.random;
	const context = yield* proceedEffect({ tomaton, context: state.context, input, limits: { states: MAX_STATES, contextBytes: maxContextBytes } });
	const after: TomatonState = { context, random: source.state };
	yield* checkContextSize({ context, maxContextBytes });
	return after;
});
