/** The front door of one session kept in one database: what each call writes, gives and refuses, and that a session proceeded by the calls is the session proceeded in memory. */
import { allAtOnce, type Draft, guess, nameNumber, ownNumber, PASS, pickUp, take, type TestApp } from '@tomatonapp/tomaton-app/test';
import { asc } from 'drizzle-orm';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { liveSessionOfFinishedRecord } from '../live_session.ts';
import { agentActor, recordLine, sessionStanding, sessionStart, submittedAction } from '../sync_tables.ts';
import { AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import { MAX_ACTION_BYTES } from '../../shared/rules/limits.ts';
import { seedsOf } from '../../shared/tomaton/seeds.ts';
import { secretLineOf } from '../session/session_record.ts';
import { ACTION_REFUSALS, SyncSessionService } from '../sync_session_service.ts';
import { inTransaction } from '../../shared/database/session_tables.ts';
import { as, changed, changedPickUp, drawsWhoIsNext, emptyDatabase, everyoneActive, FAILS, failureOf, given, openIn, pickUpExtracting, proceedSession, recordInMemoryOf, resumedServices, startedSession, TAKES_ONE } from '../../test/services.ts';

/** Pick Up where everyone is active. */
const EVERYONE_ACTIVE = changedPickUp(everyoneActive);

/** Pick Up whose rules divide by zero on an action that takes one card. */
const FAILS_ON_ONE = changedPickUp(({ main }) => main.states.start.assigns.push({ path: as('ctx.toTake', 'ctx'), value: as('ctx.toTake / (action.count == 1 ? 0 : 1)', 'ctx', 'action') }));

/** The reason a call was refused for, or the tag of what it failed with. */
const reasonOf = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>): string => {
	const failure = failureOf(effect);
	return 'reason' in failure && typeof failure.reason === 'string' ? failure.reason : failure._tag;
};

describe('SyncSessionService.open', () => {
	it("writes the session's tables: how it was started, where it stands, and the start of the record", async () => {
		const database = await emptyDatabase();
		given(SyncSessionService.open({ database, app: pickUp(), config: {}, actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 3 }), listeners: [] }));
		expect(database.select({ actorCount: sessionStart.actorCount, seeds: sessionStart.seeds }).from(sessionStart).all()).toEqual([{ actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 3 }) }]);
		expect(database.select({ scene: sessionStanding.scene, isOver: sessionStanding.isOver, activeActors: sessionStanding.activeActors }).from(sessionStanding).all()).toEqual([
			{ scene: 1, isOver: false, activeActors: [0] },
		]);
		expect([database.select({ type: recordLine.type }).from(recordLine).all(), database.select().from(agentActor).all()]).toEqual([[{ type: 'start' }], []]);
	});

	it('gives the service, and the scene report of the start: what it recorded, the scene, and the state of each actor the scene waits for', async () => {
		const database = await emptyDatabase();
		const { service, sceneReport } = given(SyncSessionService.open({ database, app: EVERYONE_ACTIVE, config: {}, actorCount: 2, seeds: seedsOf({ seed: 5, actorCount: 2 }), listeners: [] }));
		expect([given(service.isOver()), sceneReport.recorded.map(({ type }) => type), sceneReport.scene, sceneReport.isOver, sceneReport.failure]).toEqual([false, ['start'], 1, false, undefined]);
		expect(sceneReport.actorStatesYetToSubmit.map(({ actorIndex, isActive }) => [actorIndex, isActive])).toEqual([
			[0, true],
			[1, true],
		]);
	});

	it("gives each listener's live session of the start", async () => {
		const { sceneReport } = await startedSession({ agentNumbers: [undefined, TAKES_ONE], listeners: [0, AUDIENCE] });
		expect(sceneReport.liveSessions.map(({ actorIndex, views, isActive, awaitedActors }) => ({ actorIndex, views: views.length, isActive, awaitedActors }))).toEqual([
			{ actorIndex: 0, views: 1, isActive: true, awaitedActors: [0] },
			{ actorIndex: AUDIENCE, views: 1, isActive: false, awaitedActors: [0] },
		]);
	});

	it('refuses a database that has a session, and writes nothing more', async () => {
		const { database } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		expect(reasonOf(SyncSessionService.open({ database, app: pickUp(), config: {}, actorCount: 2, seeds: seedsOf({ seed: 1, actorCount: 2 }), listeners: [] }))).toBe('has_session');
		expect(database.select().from(recordLine).all()).toHaveLength(1);
	});

	it('prepares the session with the config, which a session resumed goes on with', async () => {
		const database = await emptyDatabase();
		const app = allAtOnce();
		const config = { sceneCount: 1, startingScore: 'own-index', isAnyNumberAdded: true };
		given(SyncSessionService.open({ database, app, config, actorCount: 2, seeds: seedsOf({ seed: 5, actorCount: 2 }), listeners: [] }));
		const service = given(SyncSessionService.resume(database));
		for (const actorIndex of [0, 1]) {
			given(service.submit({ actorIndex, scene: 1, action: nameNumber(7) }));
		}
		expect(given(service.performScene({ listeners: [] })).recorded.at(-1)).toMatchObject({ type: 'end', scenes: 1, result: [7, 8] });
	});

	it('keeps main.json, and neither init.json, the initial context nor the config', async () => {
		const { database } = await startedSession({ agentNumbers: [undefined, undefined] });
		expect(database.select().from(sessionStart).all()).toEqual([{ id: 1, main: pickUp().main, actorCount: 2, seeds: seedsOf({ seed: 5, actorCount: 2 }) }]);
	});

	it('keeps the end and the secret line too of a session that is over at its start', async () => {
		const { service, sceneReport } = await startedSession({ agentNumbers: [undefined, undefined], app: changedPickUp(({ initialContext }) => (initialContext.deck = [])) });
		expect([sceneReport.isOver, sceneReport.recorded.map(({ type }) => type), sceneReport.actorStatesYetToSubmit]).toEqual([true, ['start', 'end'], []]);
		expect(given(service.readRecord()).map(({ type }) => type)).toEqual(['start', 'end', 'secret']);
	});

	it('writes nothing when the session cannot be opened: a main.json that is no tomaton, seeds without one for each actor, a listener who is no actor, or rules that fail at the start', async () => {
		const database = await emptyDatabase();
		const opened = ({ app = pickUp(), seedsFor = 2, listeners = [] }: { readonly app?: Pick<TestApp, 'main' | 'init' | 'initialContext'>; readonly seedsFor?: number; readonly listeners?: ReadonlyArray<number> }) =>
			SyncSessionService.open({ database, app, config: {}, actorCount: 2, seeds: seedsOf({ seed: 1, actorCount: seedsFor }), listeners });
		expect([
			reasonOf(opened({ app: { ...pickUp(), main: { schemaVersion: 1 } } })),
			reasonOf(opened({ app: { ...pickUp(), init: { schemaVersion: 1 } } })),
			reasonOf(opened({ seedsFor: 3 })),
			reasonOf(opened({ listeners: [2] })),
			reasonOf(opened({ app: pickUpExtracting({ name: 'activeActors', expression: '[]', scope: [] }) })),
			reasonOf(opened({ app: pickUpExtracting({ name: 'info', expression: 'Info(true, 1 / actorIndex, 0)', scope: ['Info', 'actorIndex'] }) })),
		]).toEqual(['InvalidTomaton', 'InvalidTomaton', 'seeds_do_not_match', 'not_an_actor', 'TomatonFailed', 'TomatonFailed']);
		expect([given(SyncSessionService.canResume(database)), database.select().from(recordLine).all(), database.select().from(sessionStanding).all()]).toEqual([false, [], []]);
	});
});

describe('SyncSessionService.resume and canResume', () => {
	it('resume gives the service of the session the database holds, its tomaton made again', async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		const resumed = given(SyncSessionService.resume(database));
		expect([resumed === service, given(resumed.readSceneStanding()), given(resumed.readLiveSession(0))]).toEqual([false, given(service.readSceneStanding()), given(service.readLiveSession(0))]);
	});

	it('resume is refused where no session was started, and fails where the tomaton kept is not one', async () => {
		const empty = await emptyDatabase();
		const { database } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		database.update(sessionStart).set({ main: { schemaVersion: 1 } }).run();
		expect([reasonOf(SyncSessionService.resume(empty)), reasonOf(SyncSessionService.resume(database))]).toEqual(['no_session', 'InvalidTomaton']);
	});

	it('canResume says whether a session was started, also once it is over', async () => {
		const empty = await emptyDatabase();
		const { database, ...services } = await startedSession({ agentNumbers: [TAKES_ONE, TAKES_ONE] });
		given(proceedSession(() => services));
		expect([given(SyncSessionService.canResume(empty)), given(SyncSessionService.canResume(database)), given(services.service.isOver())]).toEqual([false, true, true]);
	});
});

describe('submit', () => {
	it("keeps an actor's action for the scene, in place of one they submitted before, and says whether the scene can be performed", async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, undefined, TAKES_ONE], app: EVERYONE_ACTIVE });
		expect(given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }))).toEqual({ isSceneReady: false });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(2) }));
		expect(database.select().from(submittedAction).all()).toEqual([{ actorIndex: 0, action: take(2) }]);
		expect(given(service.submit({ actorIndex: 2, scene: 1, action: PASS }))).toEqual({ isSceneReady: false });
		expect(given(service.submit({ actorIndex: 1, scene: 1, action: PASS }))).toEqual({ isSceneReady: true });
	});

	it('takes the action of an actor with an agent as of any other: who sends it is the keeper\'s to check', async () => {
		const { service } = await startedSession({ agentNumbers: [TAKES_ONE, undefined] });
		expect(given(service.submit({ actorIndex: 0, scene: 1, action: take(2) }))).toEqual({ isSceneReady: true });
	});

	it('refuses an index that is nobody, another scene than the one the session is at, an actor who is not active, a session that is over, and what is no action', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE, undefined] });
		const over = await startedSession({ agentNumbers: [TAKES_ONE, TAKES_ONE, TAKES_ONE] });
		given(proceedSession(() => over));
		const reasons = [
			reasonOf(service.submit({ actorIndex: 3, scene: 1, action: PASS })),
			reasonOf(service.submit({ actorIndex: 2, scene: 1, action: PASS })),
			reasonOf(service.submit({ actorIndex: 0, scene: 2, action: PASS })),
			reasonOf(over.service.submit({ actorIndex: 2, scene: given(over.service.readSceneStanding()).scene, action: PASS })),
			reasonOf(service.submit({ actorIndex: 0, scene: 1, action: { count: 'one' } })),
		];
		expect(reasons).toEqual([...ACTION_REFUSALS]);
	});

	/** Pick Up whose action names from 1 to 3 cards, with a note of at most five characters, a list of at most two marks, and a remark of any length. */
	const LIMITED = changedPickUp(({ main }) => {
		main.$defs.Action.properties = {
			count: { type: 'integer', minimum: 1, maximum: 3 },
			note: { type: 'string', maxLength: 5 },
			marks: { type: 'array', items: { type: 'integer' }, maxItems: 2 },
			remark: { type: 'string' },
		};
		main.$defs.Action.required = ['count', 'note', 'marks', 'remark'];
	});
	const WITHIN = { count: 3, note: 'abcde', marks: [1, 2], remark: '' };

	it.each([
		{ limit: 'minimum', past: { count: 0 } },
		{ limit: 'maximum', past: { count: 4 } },
		{ limit: 'maxLength', past: { note: 'abcdef' } },
		{ limit: 'maxItems', past: { marks: [1, 2, 3] } },
		{ limit: 'most bytes', past: { remark: 'x'.repeat(MAX_ACTION_BYTES) } },
	])('refuses an action past the $limit as `not_an_action`, writes nothing, and takes another in its place', async ({ past }) => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, undefined], app: LIMITED });
		expect(failureOf(service.submit({ actorIndex: 0, scene: 1, action: { ...WITHIN, ...past } }))).toMatchObject({ _tag: 'ActionRefused', reason: 'not_an_action' });
		expect([database.select().from(submittedAction).all(), given(service.isOver())]).toEqual([[], false]);
		expect(given(service.submit({ actorIndex: 0, scene: 1, action: WITHIN }))).toEqual({ isSceneReady: true });
	});
});

describe('submitAgentAction', () => {
	it('writes the action as `submit` does, and refuses it for the same reasons', async () => {
		const { database, service } = await startedSession({ agentNumbers: [TAKES_ONE, undefined] });
		expect(reasonOf(service.submitAgentAction({ actorIndex: 1, scene: 1, action: PASS }))).toBe('not_active');
		expect(given(service.submitAgentAction({ actorIndex: 0, scene: 1, action: take(2) }))).toEqual({ isSceneReady: true });
		expect(database.select().from(submittedAction).all()).toEqual([{ actorIndex: 0, action: take(2) }]);
	});

	it("fails as the agent for what is no action of the session's tomaton, though it is one of the agent's own", async () => {
		const app = changedPickUp(({ main }) => (main.$defs.Action.properties.count = { type: 'integer', minimum: 2 }));
		const { database, ...services } = await startedSession({ agentNumbers: [undefined, TAKES_ONE], app });
		given(services.service.submit({ actorIndex: 0, scene: 1, action: take(2) }));
		const last = given(proceedSession(() => services)).at(-1);
		expect(last?.failure).toEqual({ type: 'actor', actorIndex: 1, path: 'extractors.action', message: expect.any(String) });
		expect([last?.isOver, database.select().from(submittedAction).all()]).toEqual([true, []]);
	});
});

describe('performScene', () => {
	it('refuses a scene that is not ready', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		expect(reasonOf(service.performScene({ listeners: [] }))).toBe('scene_not_ready');
	});

	it('performs the scene, writes where the session stands, empties what was submitted, and adds the lines it recorded', async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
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
		const { database, ...services } = await startedSession({ agentNumbers: [TAKES_ONE, TAKES_ONE] });
		const last = given(proceedSession(() => services)).at(-1);
		expect([last?.isOver, last?.recorded.at(-1)?.type, given(services.service.isOver())]).toEqual([true, 'end', true]);
		expect(given(services.service.readRecord()).slice(-2)).toEqual([last?.recorded.at(-1), secretLineOf(seedsOf({ seed: 5, actorCount: 2 }))]);
	});

	it("ends the session in failure when the tomaton's own rules fail, writes it all the same, and gives why", async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE], app: FAILS_ON_ONE });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const sceneReport = given(service.performScene({ listeners: [] }));
		expect([sceneReport.isOver, sceneReport.failure?.type, sceneReport.recorded.map(({ type }) => type), sceneReport.actorStatesYetToSubmit]).toEqual([true, 'tomaton', ['scene', 'failed'], []]);
		expect(given(service.readRecord()).map(({ type }) => type)).toEqual(['start', 'scene', 'failed', 'secret']);
		expect(given(service.readSceneStanding())).toEqual({ scene: 2, isOver: true, activeActors: [], isSceneReady: false, actorsYetToSubmit: [] });
	});
});

describe('endSessionInFailure', () => {
	it('ends the session in failure in the scene it is at, keeps the secret line, and gives why', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		const failure = { type: 'actor', actorIndex: 1, path: 'states.take', message: 'too slow' } as const;
		const sceneReport = given(service.endSessionInFailure({ failure, listeners: [AUDIENCE] }));
		expect([sceneReport.isOver, sceneReport.failure, sceneReport.recorded, sceneReport.liveSessions[0]?.failed]).toEqual([true, failure, [{ type: 'failed', scene: 1, failure }], { scene: 1 }]);
		expect(given(service.readRecord()).map(({ type }) => type)).toEqual(['start', 'failed', 'secret']);
	});

	it('leaves a session that is over as it is', async () => {
		const { database, ...services } = await startedSession({ agentNumbers: [TAKES_ONE, TAKES_ONE] });
		given(proceedSession(() => services));
		const record = given(services.service.readRecord());
		const sceneReport = given(services.service.endSessionInFailure({ failure: { type: 'scene_limit', sceneLimit: 1 }, listeners: [] }));
		expect([sceneReport.recorded, sceneReport.isOver, given(services.service.readRecord())]).toEqual([[], true, record]);
	});
});

describe('readSceneStanding', () => {
	it('says the scene, who is active, whether it can be performed, and who has yet to submit, an agent as anyone else', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE, undefined], app: EVERYONE_ACTIVE });
		given(service.submit({ actorIndex: 2, scene: 1, action: PASS }));
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0, 1, 2], isSceneReady: false, actorsYetToSubmit: [0, 1] });
	});

	it('says only the active actors are waited for', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0], isSceneReady: false, actorsYetToSubmit: [0] });
	});

	it('says the scene can be performed once every active actor has submitted', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		expect(given(service.readSceneStanding())).toEqual({ scene: 1, isOver: false, activeActors: [0], isSceneReady: true, actorsYetToSubmit: [] });
	});

	it('waits for nobody once the session is over', async () => {
		const { database, ...services } = await startedSession({ agentNumbers: [TAKES_ONE, TAKES_ONE] });
		given(proceedSession(() => services));
		expect(given(services.service.readSceneStanding())).toEqual({ scene: 7, isOver: true, activeActors: [], isSceneReady: false, actorsYetToSubmit: [] });
	});
});

describe('readActorStatesYetToSubmit', () => {
	it('gives the state of each actor the scene waits for, in actor order, and none of one that submitted', async () => {
		const { service } = await startedSession({ agentNumbers: [TAKES_ONE, undefined, FAILS], app: EVERYONE_ACTIVE });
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
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE], seed: 7 });
		expect(given(service.readSeeds())).toEqual(seedsOf({ seed: 7, actorCount: 2 }));
	});

	it('fails with the table whose seeds are not seeds', async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		database.update(sessionStart).set({ seeds: { sessionSeed: [1] } }).run();
		const failure = failureOf(service.readSeeds());
		expect([failure._tag, 'table' in failure ? failure.table : undefined]).toEqual(['UnfitStoredSession', 'session_start']);
	});
});

describe('readLiveSession', () => {
	it('gives an actor every view so far and how the session stands for them now', async () => {
		const { database, ...services } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		given(services.service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		given(proceedSession(() => services));
		const live = given(services.service.readLiveSession(0));
		expect([live.scene, live.isActive, live.awaitedActors, live.views.map(({ scene }) => scene)]).toEqual([3, true, [0], [0, 1, 2]]);
	});

	it('refuses an index that is neither an actor nor the audience', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		expect(reasonOf(service.readLiveSession(2))).toBe('not_an_actor');
	});

	it('fails with the table whose value is not what is kept there', async () => {
		const { database } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		database.update(sessionStanding).set({ random: 'nonsense' }).run();
		const failure = failureOf(given(SyncSessionService.resume(database)).readLiveSession(0));
		expect([failure._tag, 'table' in failure ? failure.table : undefined]).toEqual(['UnfitStoredSession', 'session_standing']);
	});
});

describe('readLiveSessionsWithoutViews', () => {
	it('gives each listener how the session stands now, with no views: what an action submitted tells them', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, undefined, TAKES_ONE], app: EVERYONE_ACTIVE });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(1) }));
		const [first, audienceLiveSession] = given(service.readLiveSessionsWithoutViews([0, AUDIENCE]));
		expect([first?.views, first?.submittedAction, first?.awaitedActors, audienceLiveSession?.actorIndex, audienceLiveSession?.isActive]).toEqual([[], take(1), [1, 2], AUDIENCE, false]);
	});

	it('refuses a listener who is neither an actor nor the audience', async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		expect(reasonOf(service.readLiveSessionsWithoutViews([3]))).toBe('not_an_actor');
	});
});

describe('calls in one transaction', () => {
	it('leaves the database as it was when it fails', async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		const before = { standing: database.select().from(sessionStanding).all(), lines: database.select().from(recordLine).all() };
		const failing = service.submit({ actorIndex: 0, scene: 1, action: take(1) }).pipe(Effect.andThen(service.performScene({ listeners: [] })), Effect.andThen(Effect.fail('stopped')));
		expect(failureOf(inTransaction({ database, effect: failing }))).toBe('stopped');
		expect({ standing: database.select().from(sessionStanding).all(), lines: database.select().from(recordLine).all(), submitted: database.select().from(submittedAction).all() }).toEqual({
			...before,
			submitted: [],
		});
	});
});

describe('what each viewer is given', () => {
	/** Own Number with numbers that nothing else in a session is. */
	const SECRETS = changed({ app: ownNumber(), change: ({ init }: Draft) => (init.states.start.assigns[0].value = as('shuffle(actors.map(a, a + 70001))', 'actors', 'shuffle')) });
	const NUMBERS = [70001, 70002, 70003];
	/** Each of the numbers that is anywhere in `value`. */
	const numbersIn = (value: unknown): ReadonlyArray<number> => NUMBERS.filter((number) => JSON.stringify(value).includes(String(number)));

	it('never holds what is hidden from them, in any call from the start to the end', async () => {
		const listeners = [0, 1, 2, AUDIENCE];
		const { database, service, sceneReport } = await startedSession({ agentNumbers: [undefined, undefined, undefined], app: SECRETS, listeners });
		const { numbers } = database.select().from(sessionStanding).get()?.context as { readonly numbers: ReadonlyArray<number> };
		const theirsAlone = [...numbers.map((number) => [number]), []];
		const sceneReports = [sceneReport];
		const checkEveryCall = () => {
			const { liveSessions, actorStatesYetToSubmit } = sceneReports.at(-1) ?? sceneReport;
			expect(liveSessions.map(numbersIn)).toEqual(theirsAlone);
			expect(listeners.map((actorIndex) => numbersIn(given(service.readLiveSession(actorIndex))))).toEqual(theirsAlone);
			expect(given(service.readLiveSessionsWithoutViews(listeners)).map(numbersIn)).toEqual(theirsAlone);
			expect(actorStatesYetToSubmit.map(numbersIn)).toEqual(actorStatesYetToSubmit.map(({ actorIndex }) => theirsAlone[actorIndex]));
		};
		checkEveryCall();
		for (const actorIndex of [0, 1, 2]) {
			given(service.submit({ actorIndex, scene: actorIndex + 1, action: guess(7) }));
			sceneReports.push(given(service.performScene({ listeners })));
			checkEveryCall();
		}
		expect(sceneReports.at(-1)?.isOver).toBe(true);
	});

	it('refuses the revealed views to a listener and to whoever reads the session, in every call from the start to the end, though the record has them', async () => {
		const { database, service } = await startedSession({ agentNumbers: [undefined, undefined], app: SECRETS });
		const checkEveryCall = () => {
			expect([
				reasonOf(service.readLiveSession(REVEALED)),
				reasonOf(service.readLiveSessionsWithoutViews([REVEALED])),
				reasonOf(service.endSessionInFailure({ failure: { type: 'scene_limit', sceneLimit: 1 }, listeners: [REVEALED] })),
			]).toEqual(['not_revealed', 'not_revealed', 'not_revealed']);
		};
		checkEveryCall();
		for (const actorIndex of [0, 1]) {
			given(service.submit({ actorIndex, scene: actorIndex + 1, action: guess(7) }));
			expect(reasonOf(service.performScene({ listeners: [REVEALED] }))).toBe('not_revealed');
			given(service.performScene({ listeners: [] }));
			checkEveryCall();
		}
		const { numbers } = database.select().from(sessionStanding).get()?.context as { readonly numbers: ReadonlyArray<number> };
		const revealed = given(liveSessionOfFinishedRecord({ record: given(service.readRecord()), actorIndex: REVEALED }));
		expect([given(service.isOver()), revealed.views.map(numbersIn)]).toEqual([true, [0, 1, 2].map(() => [...numbers].sort())]);
	});

	it("does not hold another actor's submitted action", async () => {
		const { service } = await startedSession({ agentNumbers: [undefined, undefined], app: EVERYONE_ACTIVE });
		given(service.submit({ actorIndex: 0, scene: 1, action: take(3) }));
		expect(given(service.readLiveSessionsWithoutViews([0, 1, AUDIENCE])).map((live) => live.submittedAction)).toEqual([take(3), undefined, undefined]);
	});
});

describe('a session proceeded by the calls', () => {
	/** Pick Up that draws who is next, so that the session's random state goes on. */
	const DRAWS = changedPickUp(drawsWhoIsNext);
	const AGENTS = [TAKES_ONE, TAKES_ONE, TAKES_ONE];

	it.each([1, 2, 3])('among agents from seed %d is the session proceeded in memory, with the secret line last', async (seed) => {
		const { database, ...services } = await startedSession({ agentNumbers: AGENTS, app: DRAWS, seed });
		given(proceedSession(() => services));
		expect(given(services.service.readRecord())).toEqual(recordInMemoryOf({ agentNumbers: AGENTS, app: DRAWS, seed }));
	});

	it('is the same when its services are resumed for every call, reading everything from the database', async () => {
		const { database } = await startedSession({ agentNumbers: AGENTS, app: DRAWS, seed: 4 });
		given(proceedSession(() => given(resumedServices(database))));
		expect(given(given(SyncSessionService.resume(database)).readRecord())).toEqual(recordInMemoryOf({ agentNumbers: AGENTS, app: DRAWS, seed: 4 }));
	});

	it('with a person is the session proceeded in memory with the same actions', async () => {
		const { database, ...services } = await startedSession({ agentNumbers: [undefined, TAKES_ONE] });
		const actions = [take(3), take(1)];
		for (const action of actions) {
			given(services.service.submit({ actorIndex: 0, scene: given(services.service.readSceneStanding()).scene, action }));
			given(proceedSession(() => services));
		}
		expect(given(services.service.isOver())).toBe(true);
		expect(given(services.service.readRecord())).toEqual(recordInMemoryOf({ agentNumbers: [undefined, TAKES_ONE], personActions: actions.map((action) => ({ actorIndex: 0, action })) }));
	});

	it('ends in failure when an agent fails, as the session in memory does', async () => {
		const { database, ...services } = await startedSession({ agentNumbers: [TAKES_ONE, FAILS] });
		expect(given(proceedSession(() => services)).at(-1)?.failure?.type).toBe('actor');
		expect(given(services.service.readRecord())).toEqual(recordInMemoryOf({ agentNumbers: [TAKES_ONE, FAILS] }));
	});

	it('opens in one database with its agent actors, each opened once', async () => {
		const database = await emptyDatabase();
		given(openIn({ database, agentNumbers: [TAKES_ONE, undefined, FAILS] }));
		expect(database.select({ actorIndex: agentActor.actorIndex, scene: agentActor.scene }).from(agentActor).all()).toEqual([
			{ actorIndex: 0, scene: null },
			{ actorIndex: 2, scene: null },
		]);
	});
});
