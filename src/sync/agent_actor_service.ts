/**
 * One agent actor kept in a database, by its actor index: its agent's JSON,
 * the context and the random state it left, and the action it last chose.
 * It chooses the actor's action when its keeper asks, and keeps what the agent
 * left. It knows nothing of the session's tomaton: whether an action is one of
 * it is found where it is submitted.
 *
 * The devkit keeps every agent actor of a session in the session's database;
 * the site keeps each in a Durable Object of its own.
 */
import type { CelValue, TomatonFailed } from '@tomatonapp/tomaton';
import type { Config } from '@tomatonapp/tomaton-app';
import { eq } from 'drizzle-orm';
import { Effect, Schema } from 'effect';
import type { SessionDatabase } from '../shared/database/session_tables.ts';
import { agentActor } from './sync_tables.ts';
import { readStored, refuse } from '../shared/database/service_failures.ts';
import type { ActorAction, ActorState, TomatonAction } from '../shared/actors/actors.ts';
import { AgentActor, type ActorFailed, StoredAgentActor } from '../shared/actors/agent_actor.ts';
import { makeSeededTomaton, type SeededTomaton } from '../shared/tomaton/seeded_tomaton.ts';
import type { SessionFailure } from '../shared/rules/session_failure.ts';

/** The action an agent actor chose for a scene, as its row keeps it. */
const ChosenAction = Schema.Struct({ scene: Schema.Int, action: Schema.Record(Schema.String, Schema.Unknown) });

/** The row of the agent actor of `actorIndex`, if one was opened. */
const readAgentActorRow = ({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }) =>
	Effect.sync(() => database.select().from(agentActor).where(eq(agentActor.actorIndex, actorIndex)).get());

/** The row of the agent actor of `actorIndex`; `ServiceRefused` `no_agent_actor` when there is none. */
const requireAgentActorRow = ({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }) =>
	readAgentActorRow({ database, actorIndex }).pipe(
		Effect.flatMap((row) => (row === undefined ? refuse({ reason: 'no_agent_actor', message: `no agent actor of actor ${actorIndex} was opened here` }) : Effect.succeed(row))),
	);

/** The action the row keeps for `scene`, when the agent actor chose one for it. */
const actionChosenFor = ({ row, scene }: { readonly row: { readonly scene: number | null; readonly action: unknown }; readonly scene: number }) =>
	row.scene === scene ? readStored({ schema: ChosenAction, value: { scene: row.scene, action: row.action }, table: 'agent_actor' }).pipe(Effect.map(({ action }): TomatonAction => action)) : Effect.succeed(undefined);

export class AgentActorService {
	readonly #agent: SeededTomaton;
	readonly #database: SessionDatabase;
	readonly #actorIndex: number;

	private constructor({ database, actorIndex, agent }: { readonly database: SessionDatabase; readonly actorIndex: number; readonly agent: SeededTomaton }) {
		this.#database = database;
		this.#actorIndex = actorIndex;
		this.#agent = agent;
	}

	/**
	 * Opens the agent actor of `actorIndex` in `database`: runs
	 * `init`, the JSON of its agent's `init.json`, once on `initialContext`, its
	 * `initial-context.json`, with `config` and drawing from `seed`, and keeps
	 * what it left with `agent`, the JSON of its `agent.json`. Refused for an
	 * actor that has one there; fails with `ActorFailed` when `init` does, and
	 * with `InvalidTomaton` for JSON no tomaton can be made of, writing nothing.
	 * The JSON and the config are trusted, and not validated.
	 */
	static open({
		database,
		actorIndex,
		actorCount,
		agent,
		init,
		initialContext,
		config,
		seed,
	}: {
		readonly database: SessionDatabase;
		readonly actorIndex: number;
		readonly actorCount: number;
		readonly agent: unknown;
		readonly init: unknown;
		readonly initialContext: unknown;
		readonly config: Config;
		readonly seed: ReadonlyArray<number>;
	}) {
		return Effect.gen(function* () {
			if ((yield* readAgentActorRow({ database, actorIndex })) !== undefined) {
				return yield* refuse({ reason: 'has_agent_actor', message: `an agent actor of actor ${actorIndex} was opened here already` });
			}
			const seeded = yield* makeSeededTomaton(agent);
			const actor = yield* AgentActor.open({ agent: seeded, init: yield* makeSeededTomaton(init), initialContext, config, actorIndex, actorCount, seed });
			database
				.insert(agentActor)
				.values({ actorIndex, agent, ...actor.stored })
				.run();
			return new AgentActorService({ database, actorIndex, agent: seeded });
		});
	}

	/** The agent actor of `actorIndex` that `database` keeps, its agent's tomaton made again. Refused where none was opened. */
	static resume({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }) {
		return Effect.gen(function* () {
			const row = yield* requireAgentActorRow({ database, actorIndex });
			return new AgentActorService({ database, actorIndex, agent: yield* makeSeededTomaton(row.agent) });
		});
	}

	/** Whether an agent actor of `actorIndex` was opened in `database`. */
	static canResume({ database, actorIndex }: { readonly database: SessionDatabase; readonly actorIndex: number }): Effect.Effect<boolean> {
		return readAgentActorRow({ database, actorIndex }).pipe(Effect.map((row) => row !== undefined));
	}

	/**
	 * Chooses the actor's action for `scene`, shown `state`, one where it is
	 * active, and keeps the context and the random state the agent left with
	 * the scene and the action. For a scene it chose an action for already, it
	 * gives that action again and chooses nothing. Fails when the agent's own
	 * rules fail (`ActorFailed`), and then writes nothing.
	 */
	chooseAction({ scene, state }: { readonly scene: number; readonly state: ActorState }) {
		const database = this.#database;
		const actorIndex = this.#actorIndex;
		const agent = this.#agent;
		return Effect.gen(function* () {
			const row = yield* requireAgentActorRow({ database, actorIndex });
			const chosen = yield* actionChosenFor({ row, scene });
			if (chosen !== undefined) {
				const actorAction: ActorAction = { actorIndex, action: chosen };
				return actorAction;
			}
			const stored = yield* readStored({ schema: StoredAgentActor, value: { context: row.context, random: row.random }, table: 'agent_actor' });
			const actor = AgentActor.resume({ agent, stored });
			const action = yield* actor.chooseAction({ actorIndex: state.actorIndex, actorCount: state.actorCount, chosenFrom: { info: state.info as CelValue } });
			database
				.update(agentActor)
				.set({ ...actor.stored, scene, action })
				.where(eq(agentActor.actorIndex, actorIndex))
				.run();
			const actorAction: ActorAction = { actorIndex, action };
			return actorAction;
		});
	}
}

/** Why a session fails when an agent could not choose its action: its own rules failed, or the tomaton's, in what it was shown. */
export const sessionFailureOfAgent = (failure: ActorFailed | TomatonFailed): SessionFailure =>
	failure._tag === 'ActorFailed'
		? { type: 'actor', actorIndex: failure.actorIndex, path: failure.path, message: failure.message }
		: { type: 'tomaton', path: failure.path, message: failure.message };
