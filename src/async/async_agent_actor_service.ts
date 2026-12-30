/**
 * One agent actor of an async session, held in memory by whoever keeps it: it
 * chooses the actor's action from the view its keeper gives it, and is saved
 * when its keeper says so. It knows nothing of the session's tomaton: whether
 * an action is one of it is found where it is submitted.
 */
import type { CelValue } from '@tomatonapp/tomaton';
import { eq } from 'drizzle-orm';
import { Effect } from 'effect';
import type { TomatonAction } from '../shared/actors/actors.ts';
import { AgentActor, type ActorFailed, StoredAgentActor } from '../shared/actors/agent_actor.ts';
import { readStored, refuse } from '../shared/database/service_failures.ts';
import type { SessionDatabase } from '../shared/database/session_tables.ts';
import { makeSeededTomaton } from '../shared/tomaton/seeded_tomaton.ts';
import { asyncAgentActor } from './async_tables.ts';

/** The row of the agent actor of `actorIndex`, if one was opened. */
const readAgentActorRow = ({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }) =>
	Effect.sync(() => database.select().from(asyncAgentActor).where(eq(asyncAgentActor.actorIndex, actorIndex)).get());

export class AsyncAgentActorService {
	readonly #database: SessionDatabase;
	readonly #actorIndex: number;
	readonly #actor: AgentActor;

	private constructor({ database, actorIndex, actor }: { readonly database: SessionDatabase; readonly actorIndex: number; readonly actor: AgentActor }) {
		this.#database = database;
		this.#actorIndex = actorIndex;
		this.#actor = actor;
	}

	/**
	 * Opens the agent actor of `actorIndex` in `database`: keeps `agent`, the
	 * JSON of an `agent.json`, with what an agent actor of `seed` starts from,
	 * which is `initialContext`, its `initial-context.json`. Refused for an actor
	 * that has one there; fails with `InvalidTomaton` for an agent no tomaton can
	 * be made of, writing nothing. The JSON is trusted, and not validated.
	 */
	static open({
		database,
		actorIndex,
		agent,
		initialContext,
		seed,
	}: {
		readonly database: SessionDatabase;
		readonly actorIndex: number;
		readonly agent: unknown;
		readonly initialContext: unknown;
		readonly seed: ReadonlyArray<number>;
	}) {
		return Effect.gen(function* () {
			if ((yield* readAgentActorRow({ database, actorIndex })) !== undefined) {
				return yield* refuse({ reason: 'has_agent_actor', message: `an agent actor of actor ${actorIndex} was opened here already` });
			}
			const actor = AgentActor.open({ agent: yield* makeSeededTomaton(agent), initialContext, seed });
			database
				.insert(asyncAgentActor)
				.values({ actorIndex, agent, ...actor.stored })
				.run();
			return new AsyncAgentActorService({ database, actorIndex, actor });
		});
	}

	/** The agent actor of `actorIndex` as `database` last saved it, its agent's tomaton made again. Refused where none was opened. */
	static resume({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }) {
		return Effect.gen(function* () {
			const row = yield* readAgentActorRow({ database, actorIndex });
			if (row === undefined) {
				return yield* refuse({ reason: 'no_agent_actor', message: `no agent actor of actor ${actorIndex} was opened here` });
			}
			const stored = yield* readStored({ schema: StoredAgentActor, value: { context: row.context, random: row.random }, table: 'async_agent_actor' });
			return new AsyncAgentActorService({ database, actorIndex, actor: AgentActor.resume({ agent: yield* makeSeededTomaton(row.agent), stored }) });
		});
	}

	/** Gives the action the agent chooses from `view`, the one its actor was last shown, and holds what the agent left, which `save` writes. Fails when the agent's own rules fail or its action is too large, and it is then as it was. */
	chooseAction({ actorCount, view }: { readonly actorCount: number; readonly view: unknown }): Effect.Effect<TomatonAction, ActorFailed> {
		return this.#actor.chooseAction({ actorIndex: this.#actorIndex, actorCount, chosenFrom: { view: view as CelValue } });
	}

	/** Writes the context and the random state the agent holds, which `resume` gives back. */
	save(): Effect.Effect<void> {
		return Effect.sync(() => {
			this.#database.update(asyncAgentActor).set(this.#actor.stored).where(eq(asyncAgentActor.actorIndex, this.#actorIndex)).run();
		});
	}
}
