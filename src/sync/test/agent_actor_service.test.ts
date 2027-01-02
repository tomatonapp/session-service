/** One agent actor kept in a database: opening it, resuming it, the action it chooses and what it keeps, and how its failure ends a session. */
import { TomatonFailed } from '@tomatonapp/tomaton';
import { seedRandom } from '@tomatonapp/tomaton-app';
import { allAtOnce, nameNumber, pickUp, take } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { AgentActorService, sessionFailureOfAgent } from '../agent_actor_service.ts';
import { agentActor } from '../sync_tables.ts';
import type { ActorState } from '../../shared/actors/actors.ts';
import { ActorFailed } from '../../shared/actors/agent_actor.ts';
import type { SessionDatabase } from '../../shared/database/session_tables.ts';
import { inTransaction } from '../../shared/database/session_tables.ts';
import { openingAgentActor } from '../../test/sessions.ts';
import { agentOfApp, as, changed, chosenFromState, emptyDatabase, FAILS, failureOf, given, TAKES_ONE } from '../../test/services.ts';

/** The reason a call was refused for, or the tag of what it failed with. */
const reasonOf = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>): string => {
	const failure = failureOf(effect);
	return 'reason' in failure && typeof failure.reason === 'string' ? failure.reason : failure._tag;
};

const STATE: ActorState = { actorIndex: 0, actorCount: 2, info: { isCurrentActor: true, deckSize: 6, myScore: 0 }, isActive: true };
const ALL_AT_ONCE_STATE: ActorState = { actorIndex: 0, actorCount: 2, info: { scenesPerformed: 0, myScore: 0 }, isActive: true };

/** An agent of Pick Up opened as actor 0 in a database of its own, as each is on the site. */
const openedAgent = async (agentNumber: number = TAKES_ONE) => {
	const database = await emptyDatabase();
	return { database, service: given(AgentActorService.open({ database, actorIndex: 0, actorCount: 2, ...agentOfApp({ app: pickUp(), agentNumber }), seed: [3, 0, 0, 0] })) };
};

const rowsOf = (database: SessionDatabase) => database.select().from(agentActor).all();

describe('AgentActorService.open', () => {
	it("keeps the agent's JSON with what an agent actor of its seed starts from, and no action chosen", async () => {
		const { database } = await openedAgent();
		const { agent, initialContext } = agentOfApp({ app: pickUp(), agentNumber: TAKES_ONE });
		expect(rowsOf(database)).toEqual([{ actorIndex: 0, agent, context: initialContext, random: seedRandom([3, 0, 0, 0]), scene: null, action: null }]);
	});

	it('is refused for an actor that has one, and fails for an agent no tomaton can be made of, writing nothing', async () => {
		const { database } = await openedAgent();
		const agentOf = (agent: unknown) => ({ ...agentOfApp({ app: pickUp(), agentNumber: TAKES_ONE }), database, actorCount: 2, agent, seed: [] });
		expect([
			reasonOf(AgentActorService.open({ ...agentOf(pickUp().agents[0]?.agent), actorIndex: 0 })),
			reasonOf(AgentActorService.open({ ...agentOf({ schemaVersion: 1 }), actorIndex: 1 })),
			reasonOf(AgentActorService.open({ ...agentOf(pickUp().agents[0]?.agent), init: { schemaVersion: 1 }, actorIndex: 1 })),
		]).toEqual(['has_agent_actor', 'InvalidTomaton', 'InvalidTomaton']);
		expect(rowsOf(database).map(({ actorIndex }) => actorIndex)).toEqual([0]);
	});

	it("runs the agent's init.json with the actor's own config, so that two actors of one agent may act by different ones, and never again once it is resumed", async () => {
		const database = await emptyDatabase();
		const countsRuns = changed({ app: allAtOnce(), change: ({ agents }) => agents[0].init.states.start.assigns.push({ path: as('ctx.number', 'ctx'), value: as('ctx.number + 1', 'ctx') }) });
		const openedWith = agentOfApp({ app: countsRuns, agentNumber: 0 });
		for (const [actorIndex, greatestNumber] of [1, 4].entries()) {
			given(AgentActorService.open({ database, actorIndex, actorCount: 2, ...openedWith, config: { greatestNumber }, seed: [3] }));
		}
		given(AgentActorService.resume({ database, actorIndex: 1 }));
		expect(rowsOf(database).map(({ context }) => context)).toEqual([{ number: 1, greatestNumber: 1 }, { number: 1, greatestNumber: 4 }]);
		const first = given(AgentActorService.resume({ database, actorIndex: 0 }));
		expect([1, 2, 3, 4].map((scene) => given(first.chooseAction({ scene, state: ALL_AT_ONCE_STATE })).action)).toEqual(Array.from({ length: 4 }, () => nameNumber(1)));
	});

	it("fails with ActorFailed when the agent's init.json fails, and writes nothing", async () => {
		const database = await emptyDatabase();
		const app = changed({ app: pickUp(), change: ({ agents }) => agents[0].init.states.start.assigns.push({ path: as('ctx.askedCount', 'ctx'), value: as('1 / ctx.askedCount', 'ctx') }) });
		expect(failureOf(AgentActorService.open({ database, actorIndex: 1, actorCount: 2, ...agentOfApp({ app, agentNumber: 0 }), seed: [] }))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1, path: 'init.states.start.assigns[0].value' });
		expect(rowsOf(database)).toEqual([]);
	});
});

describe('AgentActorService.resume and canResume', () => {
	it('resume gives the service of the agent actor kept, and is refused where none was opened', async () => {
		const { database } = await openedAgent();
		expect(given(given(AgentActorService.resume({ database, actorIndex: 0 })).chooseAction({ scene: 1, state: STATE }))).toEqual({ actorIndex: 0, action: take(1) });
		expect(reasonOf(AgentActorService.resume({ database, actorIndex: 1 }))).toBe('no_agent_actor');
	});

	it('resume fails where the agent kept is not one', async () => {
		const { database } = await openedAgent();
		database.update(agentActor).set({ agent: { schemaVersion: 1 } }).run();
		expect(reasonOf(AgentActorService.resume({ database, actorIndex: 0 }))).toBe('InvalidTomaton');
	});

	it('canResume says whether an agent actor of an actor was opened', async () => {
		const { database } = await openedAgent();
		expect([given(AgentActorService.canResume({ database, actorIndex: 0 })), given(AgentActorService.canResume({ database, actorIndex: 1 }))]).toEqual([true, false]);
	});
});

describe('chooseAction', () => {
	it('gives the action the agent chooses with its actor, and keeps what it left with the scene and the action, as an agent actor asked straight does', async () => {
		const database = await emptyDatabase();
		const openedWith = { ...agentOfApp({ app: allAtOnce(), agentNumber: 0 }), actorIndex: 0, actorCount: 2, seed: [3, 0, 0, 0] };
		const service = given(AgentActorService.open({ database, ...openedWith }));
		const actor = given(openingAgentActor(openedWith));
		for (const scene of [1, 2, 3]) {
			const action = given(actor.chooseAction(chosenFromState(ALL_AT_ONCE_STATE)));
			expect(given(service.chooseAction({ scene, state: ALL_AT_ONCE_STATE }))).toEqual({ actorIndex: 0, action });
			expect(rowsOf(database)).toEqual([{ actorIndex: 0, agent: openedWith.agent, ...actor.stored, scene, action }]);
		}
	});

	it('goes on from the context it kept', async () => {
		const { database, service } = await openedAgent();
		database.update(agentActor).set({ context: { askedCount: 41 } }).run();
		given(service.chooseAction({ scene: 1, state: STATE }));
		expect(rowsOf(database)[0]?.context).toEqual({ askedCount: 42 });
	});

	it('gives the action it chose for a scene again, and chooses nothing, when asked twice for it', async () => {
		const { database, service } = await openedAgent();
		const first = given(service.chooseAction({ scene: 1, state: STATE }));
		const after = rowsOf(database);
		expect([given(service.chooseAction({ scene: 1, state: STATE })), rowsOf(database)]).toEqual([first, after]);
	});

	it("fails with ActorFailed when the agent's own rules fail, and writes nothing", async () => {
		const { database, service } = await openedAgent(FAILS);
		const before = rowsOf(database);
		expect(failureOf(service.chooseAction({ scene: 1, state: STATE }))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 0, path: 'states.start.assigns[0].value' });
		expect(rowsOf(database)).toEqual(before);
	});

	it('writes nothing when the transaction it runs in is rolled back', async () => {
		const { database, service } = await openedAgent();
		const before = rowsOf(database);
		failureOf(inTransaction({ database, effect: service.chooseAction({ scene: 1, state: STATE }).pipe(Effect.andThen(Effect.fail('stopped'))) }));
		expect(rowsOf(database)).toEqual(before);
	});
});

describe('sessionFailureOfAgent', () => {
	it("is an actor's failure when the agent's own rules failed, and the tomaton's when the tomaton's did", () => {
		expect([
			sessionFailureOfAgent(new ActorFailed({ actorIndex: 2, path: 'states.take', message: 'no such index' })),
			sessionFailureOfAgent(new TomatonFailed({ path: 'main.extractors.info', message: 'no such index' })),
		]).toEqual([
			{ type: 'actor', actorIndex: 2, path: 'states.take', message: 'no such index' },
			{ type: 'tomaton', path: 'main.extractors.info', message: 'no such index' },
		]);
	});
});
