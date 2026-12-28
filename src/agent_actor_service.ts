/**
 * One agent actor kept in a database, by its actor index: its agent's JSON,
 * the context and the random state it left, and the action it last chose.
 * It chooses the actor's action when its keeper asks, and keeps what the agent
 * left. It is handed the session's tomaton and does not keep it.
 *
 * The devkit keeps every agent actor of a session in the session's database;
 * the site keeps each in a Durable Object of its own.
 */
import {
	type TomatonAction,
	type TomatonFailed,
	type SessionFailure,
	AgentActor,
	type ActorAction,
	type ActorFailed,
	type ActorState,
	readAgent,
	StoredAgentActor,
	type ValidTomaton,
	type ValidAgent,
} from '@tomatonapp/tomaton-v1';
import { eq } from 'drizzle-orm';
import { Effect, Schema } from 'effect';
import type { SessionDatabase } from './session_tables.ts';
import { agentActor } from './schema.ts';
import { readStored, refuse } from './service_failures.ts';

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
	readonly agent: ValidAgent;
	readonly #database: SessionDatabase;
	readonly #actorIndex: number;

	private constructor({ database, actorIndex, agent }: { readonly database: SessionDatabase; readonly actorIndex: number; readonly agent: ValidAgent }) {
		this.#database = database;
		this.#actorIndex = actorIndex;
		this.agent = agent;
	}

	/**
	 * Opens the agent actor of `actorIndex` in `database`: reads `agentInput`
	 * as an agent of `tomaton`, and keeps it with what an agent actor of `seed`
	 * starts from. Refused for an actor that has one there; fails with
	 * `InvalidAgent` for an agent that is not one of the tomaton, writing nothing.
	 */
	static open({
		database,
		tomaton,
		actorIndex,
		agentInput,
		seed,
	}: {
		readonly database: SessionDatabase;
		readonly tomaton: ValidTomaton;
		readonly actorIndex: number;
		readonly agentInput: unknown;
		readonly seed: ReadonlyArray<number>;
	}) {
		return Effect.gen(function* () {
			if ((yield* readAgentActorRow({ database, actorIndex })) !== undefined) {
				return yield* refuse({ reason: 'has_agent_actor', message: `an agent actor of actor ${actorIndex} was opened here already` });
			}
			const agent = yield* readAgent({ tomaton, input: agentInput });
			database
				.insert(agentActor)
				.values({ actorIndex, agent: agentInput, ...new AgentActor({ agent, seed }).stored })
				.run();
			return new AgentActorService({ database, actorIndex, agent });
		});
	}

	/** The agent actor of `actorIndex` that `database` keeps, its agent read again for `tomaton`. Refused where none was opened. */
	static resume({ database, tomaton, actorIndex }: { readonly database: SessionDatabase; readonly tomaton: ValidTomaton; readonly actorIndex: number }) {
		return Effect.gen(function* () {
			const row = yield* requireAgentActorRow({ database, actorIndex });
			const agent = yield* readAgent({ tomaton, input: row.agent });
			return new AgentActorService({ database, actorIndex, agent });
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
	 * rules fail (`ActorFailed`), or the tomaton's in what it was shown
	 * (`TomatonFailed`), and then writes nothing.
	 */
	chooseAction({ scene, state }: { readonly scene: number; readonly state: ActorState }) {
		const database = this.#database;
		const actorIndex = this.#actorIndex;
		const agent = this.agent;
		return Effect.gen(function* () {
			const row = yield* requireAgentActorRow({ database, actorIndex });
			const chosen = yield* actionChosenFor({ row, scene });
			if (chosen !== undefined) {
				const actorAction: ActorAction = { actorIndex, action: chosen };
				return actorAction;
			}
			const stored = yield* readStored({ schema: StoredAgentActor, value: { context: row.context, random: row.random }, table: 'agent_actor' });
			const actor = AgentActor.resume({ agent, stored });
			const action = yield* actor.chooseAction(state);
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
