/**
 * What the tests of the session service share: sessions of the test apps of
 * `@tomatonapp/tomaton-app` kept in a database in memory, with their agents,
 * proceeded call by call as a keeper proceeds one, and the same session
 * proceeded in memory with the sequencer to compare it with.
 */
import { pickUp, type TestApp } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { AgentActorService, sessionFailureOfAgent } from '../sync/agent_actor_service.ts';
import { IN_MEMORY, openSessionDatabase } from '../node/index.ts';
import { ActionSequencer } from '../sync/session/action_sequencer.ts';
import type { ActorAction } from '../shared/actors/actors.ts';
import { type Seeds, seedsOf } from '../shared/tomaton/seeds.ts';
import { type SessionRecord, secretLineOf } from '../sync/session/session_record.ts';
import { chosenFromState, given, openingAgentActor, sessionTomatonOf } from './sessions.ts';
import { type SceneReport, SyncSessionService } from '../sync/sync_session_service.ts';
import type { SessionDatabase } from '../shared/database/session_tables.ts';

export { as, changed, chosenFromState, changedPickUp, drawsWhoIsNext, everyoneActive, failsOnThree, failureOf, given, pickUpExtracting } from './sessions.ts';

/** The number of the agent of Pick Up that takes one card, the first agent of every test app. */
export const TAKES_ONE = 0;
/** The number of the agent of Pick Up whose rules fail. */
export const FAILS = 1;

/** A database in memory with the session's tables. */
export const emptyDatabase = (): Promise<SessionDatabase> => Effect.runPromise(openSessionDatabase(IN_MEMORY));

/** What a test opens a session with: the number of each actor's agent in actor order (none for a person), the app, which is Pick Up unless it says otherwise, and the seed its seeds are made from. */
export interface Started {
	readonly agentNumbers: ReadonlyArray<number | undefined>;
	readonly app?: TestApp;
	readonly seed?: number;
	readonly listeners?: ReadonlyArray<number>;
}

/** A session's service, and the service of each agent actor by its actor index. */
export interface Services {
	readonly service: SyncSessionService;
	readonly agentActorServices: ReadonlyMap<number, AgentActorService>;
}

/** The agent of `app` numbered `agentNumber` as an agent actor is opened with it, with its default config. */
export const agentOfApp = ({ app, agentNumber }: { readonly app: TestApp; readonly agentNumber: number }) => {
	const found = app.agents[agentNumber];
	if (found === undefined) {
		throw new Error(`the app has no agent ${agentNumber}`);
	}
	return { agent: found.agent, init: found.init, initialContext: found.initialContext, config: found.defaultConfig };
};

/** Opens a session in `database`, and an agent actor for each actor with an agent; gives the services and the scene report of the start. */
export const openIn = ({ database, agentNumbers, app = pickUp(), seed = 5, listeners = [] }: Started & { readonly database: SessionDatabase }) =>
	Effect.gen(function* () {
		const seeds = seedsOf({ seed, actorCount: agentNumbers.length });
		const { service, sceneReport } = yield* SyncSessionService.open({ database, app, config: app.defaultConfig, actorCount: agentNumbers.length, seeds, listeners });
		const agentActorServices = new Map<number, AgentActorService>();
		for (const [actorIndex, agentNumber] of agentNumbers.entries()) {
			if (agentNumber !== undefined) {
				agentActorServices.set(actorIndex, yield* AgentActorService.open({ database, actorIndex, actorCount: agentNumbers.length, ...agentOfApp({ app, agentNumber }), seed: seeds.actorSeeds[actorIndex] ?? [] }));
			}
		}
		const services: Services = { service, agentActorServices };
		return { ...services, sceneReport };
	});

/** A session opened in a database in memory: the database, the services and the scene report of the start. */
export const startedSession = async (started: Started) => {
	const database = await emptyDatabase();
	return { database, ...Effect.runSync(openIn({ database, ...started })) };
};

/** The services of the session `database` holds, each resumed from it. */
export const resumedServices = (database: SessionDatabase) =>
	Effect.gen(function* () {
		const service = yield* SyncSessionService.resume(database);
		const agentActorServices = new Map<number, AgentActorService>();
		for (const actorIndex of (yield* service.readSeeds()).actorSeeds.keys()) {
			if (yield* AgentActorService.canResume({ database, actorIndex })) {
				agentActorServices.set(actorIndex, yield* AgentActorService.resume({ database, actorIndex }));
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
				const submitted = yield* agentActorService.chooseAction({ scene, state }).pipe(
					Effect.flatMap((actorAction) => servicesOf().service.submitAgentAction({ ...actorAction, scene })),
					Effect.catchTag('ActorFailed', (failure) => Effect.succeed({ failure })),
				);
				if ('failure' in submitted) {
					return yield* servicesOf().service.endSessionInFailure({ failure: sessionFailureOfAgent(submitted.failure), listeners: [] });
				}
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

/** A session proceeded in memory by its sequencer alone, as far as its agents and `personActions`, in order, take it. */
export const proceededInMemory = ({ agentNumbers, app = pickUp(), seed = 5, personActions = [] }: Started & { readonly personActions?: ReadonlyArray<ActorAction> }): ActionSequencer => {
	const seeds: Seeds = seedsOf({ seed, actorCount: agentNumbers.length });
	const sequencer = given(ActionSequencer.open({ sessionTomaton: sessionTomatonOf({ app, actorCount: agentNumbers.length }), init: app.init, initialContext: app.initialContext, config: app.defaultConfig, seed: seeds.sessionSeed, orderSeed: seeds.orderSeed }));
	const agentActors = agentNumbers.map((agentNumber, actorIndex) => {
		if (agentNumber === undefined) {
			return undefined;
		}
		return given(openingAgentActor({ ...agentOfApp({ app, agentNumber }), actorIndex, actorCount: agentNumbers.length, seed: seeds.actorSeeds[actorIndex] ?? [] }));
	});
	const left = [...personActions];
	/** The action of one actor, or none for a person who has none left. */
	const chosenBy = (actorIndex: number) =>
		Effect.gen(function* () {
			const agentActor = agentActors[actorIndex];
			if (agentActor !== undefined) {
				return yield* agentActor.chooseAction(chosenFromState(yield* sequencer.actorStateOf(actorIndex)));
			}
			const place = left.findIndex((actorAction) => actorAction.actorIndex === actorIndex);
			return place === -1 ? undefined : left.splice(place, 1)[0]?.action;
		});
	const proceeding = Effect.gen(function* () {
		while (!sequencer.isOver) {
			for (const actorIndex of sequencer.actorsYetToSubmit) {
				const action = yield* chosenBy(actorIndex);
				if (action !== undefined) {
					yield* sequencer.submit({ actorIndex, scene: sequencer.scene, action });
				}
			}
			if (!sequencer.isSceneReady) {
				return;
			}
			yield* sequencer.performScene({ listeners: [] });
		}
	});
	given(proceeding.pipe(Effect.catchTag('ActorFailed', (failure) => sequencer.endSessionInFailure(sessionFailureOfAgent(failure)))));
	return sequencer;
};

/** The record of the same session proceeded in memory, with the `secret` line after its end, as the session service keeps it. */
export const recordInMemoryOf = (started: Parameters<typeof proceededInMemory>[0]): SessionRecord => {
	const sequencer = proceededInMemory(started);
	return sequencer.isOver ? [...sequencer.recorded, secretLineOf(seedsOf({ seed: started.seed ?? 5, actorCount: sequencer.actorCount }))] : sequencer.recorded;
};
