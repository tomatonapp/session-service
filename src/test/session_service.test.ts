/** The front door of one session kept in one database: what each call writes, gives and refuses, and that a session proceeded by the calls is the session proceeded in memory. */
import { secretLineOf, seedsOf, AUDIENCE } from '@tomatonapp/tomaton-v1';
import { asc } from 'drizzle-orm';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { SessionService } from '../session_service.ts';
import { inTransaction } from '../session_tables.ts';
import { sessionStanding, sessionStart, agentActor, recordLine, submittedAction } from '../schema.ts';
import {
	CHANGED,
	type Draft,
	emptyDatabase,
	failureOf,
	tomatonInputOf,
	given,
	openIn,
	PASS,
	proceedSession,
	recordInMemoryOf,
	resumedServices,
	startedSession,
	TAKER,
	take,
} from './services.ts';

/** The small tomaton where everyone is active, whoever `context.currentActorIndex` names. */
const everyoneActive = (tomaton: Draft) => {
	tomaton.mainFunction.states.start.activeActors = 'actors';
};

/** The small tomaton whose rules fail on an action that takes one card. */
const failsOnOne = (tomaton: Draft) => {
	tomaton.mainFunction.states.start.assigns[0].value = 'action.count == 1 ? context.scores[9] : (action.count <= size(context.deck) ? action.count : size(context.deck))';
};

/** The small agent whose rules fail whenever it takes cards. */
const failsToTake = (agent: Draft) => {
	agent.mainFunction.states.take.assigns[0].value = 'context.counts[9]';
};

/** The reason a call was refused for, or the tag of what it failed with. */
const reasonOf = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>): string => {
	const failure = failureOf(effect);
	return 'reason' in failure && typeof failure.reason === 'string' ? failure.reason : failure._tag;
};

describe('SessionService.open', () => {
	it("writes the session's tables: how it was started, where it stands, and the start of the record", async () => {
		const database = await emptyDatabase();
		given(SessionService.open({ database, tomatonInput: tomatonInputOf(undefined), actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 3 }), listeners: [] }));
		expect(database.select({ actorCount: sessionStart.actorCount, seeds: sessionStart.seeds }).from(sessionStart).all()).toEqual([{ actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 3 }) }]);
		expect(database.select({ scene: sessionStanding.scene, isOver: sessionStanding.isOver, activeActors: sessionStanding.activeActors }).from(sessionStanding).all()).toEqual([
			{ scene: 1, isOver: false, activeActors: [0] },
		]);
		expect([database.select({ type: recordLine.type }).from(recordLine).all(), database.select().from(agentActor).all()]).toEqual([[{ type: 'start' }], []]);
	});

	it('gives the service, with its tomaton, and the scene report of the start: what it recorded, the scene, and the state of each actor the scene waits for', async () => {
		const database = await emptyDatabase();
		const { service, sceneReport } = given(SessionService.open({ database, tomatonInput: tomatonInputOf(everyoneActive), actorCount: 2, seeds: seedsOf({ seed: 5, actorCount: 2 }), listeners: [] }));
		expect([service.tomaton.definition.schemaVersion, sceneReport.recorded.map(({ type }) => type), sceneReport.scene, sceneReport.isOver, sceneReport.failure]).toEqual([1, ['start'], 1, false, undefined]);
		expect(sceneReport.actorStatesYetToSubmit.map(({ actorIndex, isActive }) => [actorIndex, isActive])).toEqual([
			[0, true],
			[1, true],
		]);
	});

	it("gives each listener's live session of the start", async () => {
		const { sceneReport } = await startedSession({ agentKeys: [undefined, TAKER], listeners: [0, AUDIENCE] });
		expect(sceneReport.liveSessions.map(({ actorIndex, views, isActive, awaitedActors }) => ({ actorIndex, views: views.length, isActive, awaitedActors }))).toEqual([
			{ actorIndex: 0, views: 1, isActive: true, awaitedActors: [0] },
			{ actorIndex: AUDIENCE, views: 1, isActive: false, awaitedActors: [0] },
		]);
	});

	it('refuses a database that has a session, and writes nothing more', async () => {
		const { database } = await startedSession({ agentKeys: [undefined, TAKER] });
		expect(reasonOf(SessionService.open({ database, tomatonInput: tomatonInputOf(undefined), actorCount: 2, seeds: seedsOf({ seed: 1, actorCount: 2 }), listeners: [] }))).toBe('has_session');
		expect(database.select().from(recordLine).all()).toHaveLength(1);
	});

	it('writes nothing when the session cannot be opened: a tomaton that is not one, seeds without one for each actor, a listener who is no actor, or a number of actors the tomaton does not take', async () => {
		const database = await emptyDatabase();
		const opened = ({ tomaton, actorCount = 2, seedsFor = actorCount, listeners = [] }: { readonly tomaton?: (tomaton: Draft) => void; readonly actorCount?: number; readonly seedsFor?: number; readonly listeners?: ReadonlyArray<number> }) =>
			SessionService.open({ database, tomatonInput: tomatonInputOf(tomaton), actorCount, seeds: seedsOf({ seed: 1, actorCount: seedsFor }), listeners });
		expect([
			reasonOf(opened({ tomaton: (tomaton) => (tomaton.mainFunction.states.start.activeActors = 'oops') })),
			reasonOf(opened({ seedsFor: 3 })),
			reasonOf(opened({ listeners: [2] })),
			reasonOf(opened({ actorCount: 1 })),
		]).toEqual(['InvalidTomaton', 'seeds_do_not_match', 'not_an_actor', 'actor_count']);
		expect([given(SessionService.canResume(database)), database.select().from(recordLine).all()]).toEqual([false, []]);
	});
});

describe('SessionService.resume and canResume', () => {
	it('resume gives the service of the session the database holds, with its tomaton read again', async () => {
		const { database, service } = await startedSession({ agentKeys: [undefined, TAKER] });
		const resumed = given(SessionService.resume(database));
		expect([resumed === service, resumed.tomaton.definition, given(resumed.readSceneStanding())]).toEqual([false, service.tomaton.definition, given(service.readSceneStanding())]);
	});

	it('resume is refused where no session was started, and fails where the tomaton kept is not one', async () => {
		const empty = await emptyDatabase();
		const { database } = await startedSession({ agentKeys: [undefined, TAKER] });
		database.update(sessionStart).set({ tomaton: { schemaVersion: 1 } }).run();
		expect([reasonOf(SessionService.resume(empty)), reasonOf(SessionService.resume(database))]).toEqual(['no_session', 'InvalidTomaton']);
	});

	it('canResume says whether a session was started, also once it is over', async () => {
		const empty = await emptyDatabase();
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, TAKER] });
		given(proceedSession(() => services));
		expect([given(SessionService.canResume(empty)), given(SessionService.canResume(database)), given(services.service.isOver())]).toEqual([false, true, true]);
	});
});

describe('submit', () => {
	it("keeps an actor's action for the scene, in place of one they submitted before, and says whether the scene can be performed", async () => {
		const { database, service } = await startedSession({ agentKeys: [undefined, undefined, TAKER], tomaton: everyoneActive });
		expect(given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }))).toEqual({ isSceneReady: false });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(2) }));
		expect(database.select().from(submittedAction).all()).toEqual([{ actorIndex: 0, action: take(2) }]);
		expect(given(service.submit({ actorIndex: 2, scene: 1, action: PASS }))).toEqual({ isSceneReady: false });
		expect(given(service.submit({ actorIndex: 1, scene: 1, action: PASS }))).toEqual({ isSceneReady: true });
	});

	it('takes the action of an actor with an agent as of any other: who sends it is the keeper\'s to check', async () => {
		const { service } = await startedSession({ agentKeys: [TAKER, undefined] });
		expect(given(service.submit({ actorIndex: 0, scene: 1, action: take(2) }))).toEqual({ isSceneReady: true });
	});

	it('refuses an index that is nobody, another scene than the one the session is at, an actor who is not active, and a session that is over', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER, undefined] });
		const over = await startedSession({ agentKeys: [TAKER, TAKER, undefined] });
		given(proceedSession(() => over));
		expect([
			reasonOf(service.submit({ actorIndex: 3, scene: 1, action: PASS })),
			reasonOf(service.submit({ actorIndex: 0, scene: 2, action: PASS })),
			reasonOf(service.submit({ actorIndex: 2, scene: 1, action: PASS })),
			reasonOf(over.service.submit({ actorIndex: 2, scene: given(over.service.readSceneStanding()).scene, action: PASS })),
		]).toEqual(['not_an_actor', 'scene_passed', 'not_active', 'session_over']);
	});
});

describe('performScene', () => {
	it('refuses a scene that is not ready', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		expect(reasonOf(service.performScene({ listeners: [] }))).toBe('scene_not_ready');
	});

	it('performs the scene, writes where the session stands, empties what was submitted, and adds the lines it recorded', async () => {
		const { database, service } = await startedSession({ agentKeys: [undefined, TAKER] });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const sceneReport = given(service.performScene({ listeners: [0] }));
		expect([sceneReport.recorded.map(({ type }) => type), sceneReport.isOver, sceneReport.scene, sceneReport.actorStatesYetToSubmit.map(({ actorIndex }) => actorIndex)]).toEqual([['scene'], false, 2, [1]]);
		expect(sceneReport.liveSessions.map(({ actorIndex, scene, isActive, views }) => ({ actorIndex, scene, isActive, views: views.map((entry) => entry.scene) }))).toEqual([
			{ actorIndex: 0, scene: 2, isActive: false, views: [1] },
		]);
		expect(database.select({ scene: sessionStanding.scene, activeActors: sessionStanding.activeActors }).from(sessionStanding).all()).toEqual([{ scene: 2, activeActors: [1] }]);
		expect(database.select().from(submittedAction).all()).toEqual([]);
		expect(database.select({ type: recordLine.type }).from(recordLine).orderBy(asc(recordLine.lineNumber)).all()).toEqual([{ type: 'start' }, { type: 'scene' }]);
	});

	it('keeps the secret line, every seed, right after the end, and gives it to nobody', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, TAKER] });
		const last = given(proceedSession(() => services)).at(-1);
		expect([last?.isOver, last?.recorded.at(-1)?.type, given(services.service.isOver())]).toEqual([true, 'end', true]);
		expect(given(services.service.readRecord()).slice(-2)).toEqual([last?.recorded.at(-1), secretLineOf(seedsOf({ seed: 5, actorCount: 2 }))]);
	});

	it("ends the session in failure when the tomaton's own rules fail, writes it all the same, and gives why", async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER], tomaton: failsOnOne });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const sceneReport = given(service.performScene({ listeners: [] }));
		expect([sceneReport.isOver, sceneReport.failure?.type, sceneReport.recorded.map(({ type }) => type), sceneReport.actorStatesYetToSubmit]).toEqual([true, 'tomaton', ['scene', 'failed'], []]);
		expect(given(service.readRecord()).map(({ type }) => type)).toEqual(['start', 'scene', 'failed', 'secret']);
		expect(given(service.readSceneStanding())).toEqual({ scene: 2, isOver: true, activeActors: [], isSceneReady: false, actorsYetToSubmit: [] });
	});
});

describe('endSessionInFailure', () => {
	it('ends the session in failure in the scene it is at, keeps the secret line, and gives why', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		const failure = { type: 'actor', actorIndex: 1, path: 'states.take', message: 'too slow' } as const;
		const sceneReport = given(service.endSessionInFailure({ failure, listeners: [AUDIENCE] }));
		expect([sceneReport.isOver, sceneReport.failure, sceneReport.recorded, sceneReport.liveSessions[0]?.failed]).toEqual([true, failure, [{ type: 'failed', scene: 1, failure }], { scene: 1 }]);
		expect(given(service.readRecord()).map(({ type }) => type)).toEqual(['start', 'failed', 'secret']);
	});

	it('leaves a session that is over as it is', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, TAKER] });
		given(proceedSession(() => services));
		const record = given(services.service.readRecord());
		const sceneReport = given(services.service.endSessionInFailure({ failure: { type: 'scene_limit', sceneLimit: 1 }, listeners: [] }));
		expect([sceneReport.recorded, sceneReport.isOver, given(services.service.readRecord())]).toEqual([[], true, record]);
	});
});

describe('readSceneStanding', () => {
	it('says the scene, who is active, whether it can be performed, and who has yet to submit, an agent as anyone else', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER, undefined], tomaton: everyoneActive });
		given(service.submit({ actorIndex: 2, scene: 1, action: PASS }));
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0, 1, 2], isSceneReady: false, actorsYetToSubmit: [0, 1] });
	});

	it('says only the active actors are waited for', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0], isSceneReady: false, actorsYetToSubmit: [0] });
	});

	it('says the scene can be performed once every active actor has submitted', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0], isSceneReady: true, actorsYetToSubmit: [] });
	});

	it('waits for nobody once the session is over', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, TAKER] });
		given(proceedSession(() => services));
		expect(given(services.service.readSceneStanding())).toEqual({ scene: 3, isOver: true, activeActors: [], isSceneReady: false, actorsYetToSubmit: [] });
	});
});

describe('readActorStatesYetToSubmit', () => {
	it('gives the state of each actor the scene waits for, in actor order, and none of one that submitted', async () => {
		const { service } = await startedSession({ agentKeys: [TAKER, undefined, CHANGED], tomaton: everyoneActive });
		expect(given(service.readActorStatesYetToSubmit()).map(({ actorIndex, isActive }) => [actorIndex, isActive])).toEqual([
			[0, true],
			[1, true],
			[2, true],
		]);
		given(service.submit({ actorIndex: 1, scene: 1, action: PASS }));
		expect(given(service.readActorStatesYetToSubmit()).map(({ actorIndex }) => actorIndex)).toEqual([0, 2]);
	});
});

describe('readSeeds', () => {
	it('gives the seeds the session was opened with', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER], seed: 7 });
		expect(given(service.readSeeds())).toEqual(seedsOf({ seed: 7, actorCount: 2 }));
	});

	it('fails with the table whose seeds are not seeds', async () => {
		const { database, service } = await startedSession({ agentKeys: [undefined, TAKER] });
		database.update(sessionStart).set({ seeds: { sessionSeed: [1] } }).run();
		const failure = failureOf(service.readSeeds());
		expect([failure._tag, 'table' in failure ? failure.table : undefined]).toEqual(['UnfitStoredSession', 'session_start']);
	});
});

describe('readLiveSession', () => {
	it('gives an actor every view so far and how the session stands for them now', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [undefined, TAKER] });
		given(services.service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		given(proceedSession(() => services));
		const live = given(services.service.readLiveSession(0));
		expect([live.scene, live.isActive, live.awaitedActors, live.views.map(({ scene }) => scene)]).toEqual([3, true, [0], [0, 1, 2]]);
	});

	it('refuses an index that is neither an actor nor the audience', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		expect(reasonOf(service.readLiveSession(2))).toBe('not_an_actor');
	});

	it('fails with the table whose value is not what is kept there', async () => {
		const { database } = await startedSession({ agentKeys: [undefined, TAKER] });
		database.update(sessionStanding).set({ recorder: 'nonsense' }).run();
		const failure = failureOf(given(SessionService.resume(database)).readLiveSession(0));
		expect([failure._tag, 'table' in failure ? failure.table : undefined]).toEqual(['UnfitStoredSession', 'session_standing']);
	});
});

describe('readLiveSessionsWithoutViews', () => {
	it('gives each listener how the session stands now, with no views: what an action submitted tells them', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, undefined, TAKER], tomaton: everyoneActive });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const [first, audienceLiveSession] = given(service.readLiveSessionsWithoutViews([0, AUDIENCE]));
		expect([first?.views, first?.submittedAction, first?.awaitedActors, audienceLiveSession?.actorIndex, audienceLiveSession?.isActive]).toEqual([[], take(1), [1, 2], AUDIENCE, false]);
	});

	it('refuses a listener who is neither an actor nor the audience', async () => {
		const { service } = await startedSession({ agentKeys: [undefined, TAKER] });
		expect(reasonOf(service.readLiveSessionsWithoutViews([3]))).toBe('not_an_actor');
	});
});

describe('calls in one transaction', () => {
	it('leaves the database as it was when it fails', async () => {
		const { database, service } = await startedSession({ agentKeys: [undefined, TAKER] });
		const before = { standing: database.select().from(sessionStanding).all(), lines: database.select().from(recordLine).all() };
		const failing = service.submit({ actorIndex: 0, scene: 1, action: take(1) }).pipe(Effect.andThen(service.performScene({ listeners: [] })), Effect.andThen(Effect.fail('stopped')));
		expect(failureOf(inTransaction({ database, effect: failing }))).toBe('stopped');
		expect({ standing: database.select().from(sessionStanding).all(), lines: database.select().from(recordLine).all(), submitted: database.select().from(submittedAction).all() }).toEqual({
			...before,
			submitted: [],
		});
	});
});

describe('a session proceeded by the calls', () => {
	it.each([1, 2, 3])('among agents from seed %d is the session proceeded in memory, with the secret line last', async (seed) => {
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, CHANGED, TAKER], seed });
		given(proceedSession(() => services));
		expect(given(services.service.readRecord())).toEqual(recordInMemoryOf({ agentKeys: [TAKER, CHANGED, TAKER], seed }));
	});

	it('is the same when its services are resumed for every call, reading everything from the database', async () => {
		const { database } = await startedSession({ agentKeys: [TAKER, TAKER, CHANGED], seed: 4 });
		given(proceedSession(() => given(resumedServices(database))));
		expect(given(given(SessionService.resume(database)).readRecord())).toEqual(recordInMemoryOf({ agentKeys: [TAKER, TAKER, CHANGED], seed: 4 }));
	});

	it('with a person is the session proceeded in memory with the same actions', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [undefined, TAKER] });
		for (const action of [take(1), take(1)]) {
			given(services.service.submit({ actorIndex: 0, scene: given(services.service.readSceneStanding()).scene, action }));
			given(proceedSession(() => services));
		}
		expect(given(services.service.isOver())).toBe(true);
		expect(given(services.service.readRecord())).toEqual(
			recordInMemoryOf({
				agentKeys: [undefined, TAKER],
				personActions: [
					{ actorIndex: 0, action: take(1) },
					{ actorIndex: 0, action: take(1) },
				],
			}),
		);
	});

	it('ends in failure when an agent fails, as the session in memory does', async () => {
		const { database, ...services } = await startedSession({ agentKeys: [TAKER, CHANGED], changed: failsToTake });
		expect(given(proceedSession(() => services)).at(-1)?.failure?.type).toBe('actor');
		expect(given(services.service.readRecord())).toEqual(recordInMemoryOf({ agentKeys: [TAKER, CHANGED], changed: failsToTake }));
	});

	it('opens in one database with its agent actors, each opened once', async () => {
		const database = await emptyDatabase();
		given(openIn({ database, agentKeys: [TAKER, undefined, CHANGED] }));
		expect(database.select({ actorIndex: agentActor.actorIndex, scene: agentActor.scene }).from(agentActor).all()).toEqual([
			{ actorIndex: 0, scene: null },
			{ actorIndex: 2, scene: null },
		]);
	});
});
