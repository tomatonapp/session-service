/**
 * An agent as an actor: it is given what it chooses from, and gives the action it sends.
 * It holds what an agent has that lasts beyond a question: its context and
 * its random state.
 *
 * It knows of no sequencer, and of no tomaton but its own.
 */
import { type CelObject, extractEffect } from '@tomatonapp/tomaton';
import { type Config, seedRandom } from '@tomatonapp/tomaton-app';
import { Effect, Schema } from 'effect';
import { ACTION_TOO_LARGE, isActionTooLarge } from './action_size.ts';
import { actorIndicesOf, type TomatonAction } from './actors.ts';
import { MAX_AGENT_CONTEXT_BYTES } from '../rules/limits.ts';
import { proceedSeeded, type SeededTomaton, StoredTomatonState, type TomatonState } from '../tomaton/seeded_tomaton.ts';

/** An actor could not be prepared, or could not choose its action. `path` says where in the JSON of its `agent.json`, or, when it begins with `init.`, of its `init.json`. */
export class ActorFailed extends Schema.TaggedError<ActorFailed>()('ActorFailed', { actorIndex: Schema.Int, path: Schema.String, message: Schema.String }) {}

/** Where in an agent's JSON the action it gives comes from. */
export const AGENT_ACTION_PATH = 'extractors.action';

/** What is stored of an agent actor, as plain JSON: its context as its last question left it, or its `init.json` before the first, and the random state it draws from next. The agent itself is not: its tomaton is made again, and given back when the actor is resumed. */
export const StoredAgentActor = StoredTomatonState;
export type StoredAgentActor = typeof StoredAgentActor.Type;

export class AgentActor {
	readonly #agent: SeededTomaton;
	#state: TomatonState;

	private constructor({ agent, state }: { readonly agent: SeededTomaton; readonly state: TomatonState }) {
		this.#agent = agent;
		this.#state = state;
	}

	/**
	 * Gives an agent actor that starts from what `init`, the tomaton of its
	 * agent's `init.json`, makes of `initialContext` with `config`, which is its
	 * own from then on: one agent that is several actors has a context for
	 * each. `seed` is up to four 32-bit numbers, from which everything it draws
	 * follows, in `init` first, whatever any other actor does. When `init`
	 * fails, that is the actor's failure.
	 */
	static open({ agent, init, initialContext, config, actorIndex, actorCount, seed }: {
		readonly agent: SeededTomaton;
		readonly init: SeededTomaton;
		readonly initialContext: unknown;
		readonly config: Config;
		readonly actorIndex: number;
		readonly actorCount: number;
		readonly seed: ReadonlyArray<number>;
	}): Effect.Effect<AgentActor, ActorFailed> {
		const state: TomatonState = { context: initialContext as CelObject, random: seedRandom(seed) };
		const input: CelObject = { actors: actorIndicesOf(actorCount), actorIndex, config };
		return proceedSeeded({ seeded: init, state, input, maxContextBytes: MAX_AGENT_CONTEXT_BYTES }).pipe(
			Effect.map((prepared) => new AgentActor({ agent, state: prepared })),
			Effect.catchTag('TomatonFailed', ({ path, message }) => Effect.fail(new ActorFailed({ actorIndex, path: `init.${path}`, message }))),
		);
	}

	/** The agent actor that was stored as `stored`, running `agent` again: it goes on from the context it kept, and draws on from where it was left. */
	static resume({ agent, stored }: { readonly agent: SeededTomaton; readonly stored: StoredAgentActor }): AgentActor {
		return new AgentActor({ agent, state: stored as TomatonState });
	}

	/** What is stored of the actor, for resuming it. It must stay on the server, like a session's context. */
	get stored(): StoredAgentActor {
		return this.#state;
	}

	/**
	 * Gives the action the agent sends, keeping the context and the random
	 * state it left. `chosenFrom` is the part of its input that the session's
	 * type decides, by field. It always gives one: there is no sending
	 * nothing. When the agent's rules fail, or its action is too large, that is
	 * the actor's failure, and it is as it was.
	 */
	chooseAction({ actorIndex, actorCount, chosenFrom }: { readonly actorIndex: number; readonly actorCount: number; readonly chosenFrom: CelObject }): Effect.Effect<TomatonAction, ActorFailed> {
		const actor = this;
		const agent = this.#agent;
		return Effect.gen(function* () {
			const input: CelObject = { actors: actorIndicesOf(actorCount), actorIndex, ...chosenFrom };
			const state = yield* proceedSeeded({ seeded: agent, state: actor.#state, input, maxContextBytes: MAX_AGENT_CONTEXT_BYTES });
			const { action } = yield* extractEffect({ tomaton: agent.tomaton, context: state.context, input, extractors: ['action'] });
			if (isActionTooLarge(action)) {
				return yield* Effect.fail(new ActorFailed({ actorIndex, path: AGENT_ACTION_PATH, message: ACTION_TOO_LARGE }));
			}
			actor.#state = state;
			return action as TomatonAction;
		}).pipe(Effect.catchTag('TomatonFailed', ({ path, message }) => Effect.fail(new ActorFailed({ actorIndex, path, message }))));
	}
}
