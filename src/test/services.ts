/**
 * What the tests of the session service share: a session of the small tomaton of
 * `tomaton-v1/`'s engine tests kept in a database in memory, with its small agent,
 * proceeded call by call as a keeper proceeds one, and the same session
 * proceeded in memory with `tomaton-v1/`'s sequencer to compare it with. The tomaton,
 * the agent and the session in memory are taken from `@tomatonapp/tomaton-v1/test`.
 */
import { type SessionRecord, type ActorAction, type Seeds, secretLineOf, seedsOf, type ValidAgent } from '@tomatonapp/tomaton-v1';
import { Effect } from 'effect';
import { changedTaker, type Draft, pickUp, proceededInMemory, runnable, validTaker } from '@tomatonapp/tomaton-v1/test';
import { SessionService, type SceneReport } from '../session_service.ts';
import type { SessionDatabase } from '../session_tables.ts';
import { IN_MEMORY, openSessionDatabase } from '../node/index.ts';
import { sessionFailureOfAgent, AgentActorService } from '../agent_actor_service.ts';

export { changedTaker, type Draft, PASS, pickUp, proceededInMemory, runnable, take, validTaker } from '@tomatonapp/tomaton-v1/test';

/** The key the tests name the small agent by. */
export const TAKER = 'taker';
/** The key the tests name the small agent after a change by. */
export const CHANGED = 'changed';

/** A database in memory with the session's tables. */
export const emptyDatabase = (): Promise<SessionDatabase> => Effect.runPromise(openSessionDatabase(IN_MEMORY));

/** What a test opens a session of the small tomaton with: each actor's agent key in actor order (none for a person), the seed its seeds are chosen from, and changes to the agent named `CHANGED` and to the tomaton. */
export interface Started {
	readonly agentKeys: ReadonlyArray<string | undefined>;
	readonly seed?: number;
	readonly changed?: (agent: Draft) => void;
	readonly tomaton?: (tomaton: Draft) => void;
	readonly listeners?: ReadonlyArray<number>;
}

/** A session's service, and the service of each agent actor by its actor index. */
export interface Services {
	readonly service: SessionService;
	readonly agentActorServices: ReadonlyMap<number, AgentActorService>;
}

/** The small tomaton after `tomaton`, as JSON. */
export const tomatonInputOf = (tomaton: ((tomaton: Draft) => void) | undefined): unknown => {
	const input = pickUp();
	tomaton?.(input);
	return input;
};

/** The JSON of the agent a key names: the small agent, or the small agent after `changed`. */
export const agentInputOf = ({ agentKey, changed }: { readonly agentKey: string; readonly changed?: ((agent: Draft) => void) | undefined }): unknown =>
	agentKey === TAKER ? changedTaker() : changedTaker(changed);

/** Opens a session of the small tomaton in `database`, and an agent actor for each actor with an agent key; gives the services and the scene report of the start. */
export const openIn = ({ database, agentKeys, seed = 5, changed, tomaton, listeners = [] }: Started & { readonly database: SessionDatabase }) =>
	Effect.gen(function* () {
		const seeds = seedsOf({ seed, actorCount: agentKeys.length });
		const { service, sceneReport } = yield* SessionService.open({ database, tomatonInput: tomatonInputOf(tomaton), actorCount: agentKeys.length, seeds, listeners });
		const agentActorServices = new Map<number, AgentActorService>();
		for (const [actorIndex, agentKey] of agentKeys.entries()) {
			if (agentKey !== undefined) {
				const agentInput = agentInputOf({ agentKey, changed });
				agentActorServices.set(actorIndex, yield* AgentActorService.open({ database, tomaton: service.tomaton, actorIndex, agentInput, seed: seeds.actorSeeds[actorIndex] ?? [] }));
			}
		}
		const services: Services = { service, agentActorServices };
		return { ...services, sceneReport };
	});

/** A session of the small tomaton opened in a database in memory: the database, the services and the scene report of the start. */
export const startedSession = async (started: Started) => {
	const database = await emptyDatabase();
	return { database, ...Effect.runSync(openIn({ database, ...started })) };
};

/** The services of the session `database` holds, each resumed from it. */
export const resumedServices = (database: SessionDatabase) =>
	Effect.gen(function* () {
		const service = yield* SessionService.resume(database);
		const agentActorServices = new Map<number, AgentActorService>();
		for (const actorIndex of Array.from({ length: service.tomaton.definition.actors.max }, (_, index) => index)) {
			if (yield* AgentActorService.canResume({ database, actorIndex })) {
				agentActorServices.set(actorIndex, yield* AgentActorService.resume({ database, tomaton: service.tomaton, actorIndex }));
			}
		}
		const services: Services = { service, agentActorServices };
		return services;
	});

/** Has each agent actor the scene waits for choose its action, in actor order, and submits it; an agent that fails ends the session in failure. Gives the scene report of that end, if there was one. */
const chooseAgentActions = (servicesOf: () => Services) =>
	Effect.gen(function* () {
		const { service } = servicesOf();
		const scene = (yield* service.readSceneStanding()).scene;
		for (const state of yield* service.readActorStatesYetToSubmit()) {
			const agentActorService = servicesOf().agentActorServices.get(state.actorIndex);
			if (agentActorService !== undefined) {
				const chosen = yield* agentActorService.chooseAction({ scene, state }).pipe(
					Effect.map((actorAction) => ({ actorAction })),
					Effect.catchTag('ActorFailed', (failure) => Effect.succeed({ failure })),
					Effect.catchTag('TomatonFailed', (failure) => Effect.succeed({ failure })),
				);
				if ('failure' in chosen) {
					return yield* servicesOf().service.endSessionInFailure({ failure: sessionFailureOfAgent(chosen.failure), listeners: [] });
				}
				yield* servicesOf().service.submit({ ...chosen.actorAction, scene });
			}
		}
		return undefined;
	});

/**
 * Proceeds the session as the devkit does: has the agent actors the
 * scene waits for choose their actions and performs the scene once it is ready,
 * until the session is over or waits for actors without an agent alone.
 * `servicesOf` gives the services of each call, so a test can resume them
 * between every call. Gives the scene report of each call that performed a scene
 * or ended the session.
 */
export const proceedSession = (servicesOf: () => Services) =>
	Effect.gen(function* () {
		const sceneReports: Array<SceneReport> = [];
		for (;;) {
			const { service, agentActorServices } = servicesOf();
			const standing = yield* service.readSceneStanding();
			if (standing.isOver) {
				return sceneReports;
			}
			if (standing.isSceneReady) {
				sceneReports.push(yield* servicesOf().service.performScene({ listeners: [] }));
				continue;
			}
			if (!standing.actorsYetToSubmit.some((actorIndex) => agentActorServices.has(actorIndex))) {
				return sceneReports;
			}
			const ended = yield* chooseAgentActions(servicesOf);
			if (ended !== undefined) {
				sceneReports.push(ended);
				return sceneReports;
			}
		}
	});

/** The agent of each key the tests use, read for the small tomaton after `tomaton`. */
const validAgentsOf = ({ agentKeys, changed, tomaton }: Pick<Started, 'agentKeys' | 'changed' | 'tomaton'>): ReadonlyArray<ValidAgent | undefined> => {
	const read = runnable(tomaton);
	const taker = validTaker({ tomaton: read });
	const changedAgent = validTaker({ tomaton: read, ...(changed === undefined ? {} : { change: changed }) });
	return agentKeys.map((agentKey) => (agentKey === undefined ? undefined : agentKey === TAKER ? taker : changedAgent));
};

/** The record of the same session proceeded in memory with `tomaton-v1/`'s sequencer, with the `secret` line after its end, as the session service keeps it. */
export const recordInMemoryOf = ({ agentKeys, seed = 5, changed, tomaton, personActions = [] }: Started & { readonly personActions?: ReadonlyArray<ActorAction> }): SessionRecord => {
	const seeds: Seeds = seedsOf({ seed, actorCount: agentKeys.length });
	const { sequencer, recorder } = proceededInMemory({ tomaton: runnable(tomaton), agents: validAgentsOf({ agentKeys, changed, tomaton }), seeds, personActions });
	return sequencer.isOver ? [...recorder.record, secretLineOf(seeds)] : recorder.record;
};

/** What an Effect of the package gives, when it must succeed. */
export const given = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect);

/** What an Effect of the package fails with, when it must fail. */
export const failureOf = <A, E>(effect: Effect.Effect<A, E>): E => Effect.runSync(Effect.flip(effect));
