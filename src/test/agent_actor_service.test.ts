/** One agent actor kept in a database: opening it, resuming it, the action it chooses and what it keeps, and how its failure ends a session. */
import { TomatonFailed, AgentActor, ActorFailed, type ActorState } from '@tomatonapp/tomaton-v1';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { inTransaction } from '../session_tables.ts';
import { sessionFailureOfAgent, AgentActorService } from '../agent_actor_service.ts';
import { agentActor } from '../schema.ts';
import { changedTaker, type Draft, emptyDatabase, failureOf, given, runnable, startedSession, TAKER, take, validTaker } from './services.ts';

/** The small agent whose rules fail whenever it takes cards. */
const failsToTake = (agent: Draft) => {
	agent.mainFunction.states.take.assigns[0].value = 'context.counts[9]';
};

/** The reason a call was refused for, or the tag of what it failed with. */
const reasonOf = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>): string => {
	const failure = failureOf(effect);
	return 'reason' in failure && typeof failure.reason === 'string' ? failure.reason : failure._tag;
};

/** A session of the small tomaton with the small agent as actor 0 and a person as actor 1: the database, the agent actor's service, and its state in the first scene. */
const agentFirst = async () => {
	const { database, agentActorServices, sceneReport } = await startedSession({ agentKeys: [TAKER, undefined] });
	const service = agentActorServices.get(0);
	const [state] = sceneReport.actorStatesYetToSubmit;
	if (service === undefined || state === undefined) {
		throw new Error('the session waits for no agent');
	}
	return { database, service, state: state satisfies ActorState };
};

/** The row of actor 0's agent actor. */
const rowOf = (database: Awaited<ReturnType<typeof agentFirst>>['database']) => database.select().from(agentActor).all();

describe('AgentActorService.open', () => {
	it('keeps the agent with what an agent actor of its seed starts from, and no action chosen', async () => {
		const database = await emptyDatabase();
		given(AgentActorService.open({ database, tomaton: runnable(), actorIndex: 1, agentInput: changedTaker(), seed: [3, 0, 0, 0] }));
		expect(rowOf(database)).toEqual([{ actorIndex: 1, agent: changedTaker(), ...new AgentActor({ agent: validTaker(), seed: [3, 0, 0, 0] }).stored, scene: null, action: null }]);
	});

	it('is refused for an actor that has one, and fails for an agent that is not one of the tomaton, writing nothing', async () => {
		const database = await emptyDatabase();
		given(AgentActorService.open({ database, tomaton: runnable(), actorIndex: 0, agentInput: changedTaker(), seed: [] }));
		expect([
			reasonOf(AgentActorService.open({ database, tomaton: runnable(), actorIndex: 0, agentInput: changedTaker(), seed: [] })),
			reasonOf(AgentActorService.open({ database, tomaton: runnable(), actorIndex: 1, agentInput: changedTaker((agent) => (agent.mainFunction.initialContext = 'oops')), seed: [] })),
		]).toEqual(['has_agent_actor', 'InvalidAgent']);
		expect(rowOf(database).map(({ actorIndex }) => actorIndex)).toEqual([0]);
	});
});

describe('AgentActorService.resume and canResume', () => {
	it('resume gives the service of the agent actor kept, with its agent read again, and is refused where none was opened', async () => {
		const { database, service } = await agentFirst();
		const resumed = given(AgentActorService.resume({ database, tomaton: runnable(), actorIndex: 0 }));
		expect([resumed.agent.definition, reasonOf(AgentActorService.resume({ database, tomaton: runnable(), actorIndex: 1 }))]).toEqual([service.agent.definition, 'no_agent_actor']);
	});

	it('canResume says whether an agent actor of an actor was opened', async () => {
		const { database } = await agentFirst();
		expect([given(AgentActorService.canResume({ database, actorIndex: 0 })), given(AgentActorService.canResume({ database, actorIndex: 1 }))]).toEqual([true, false]);
	});
});

describe('chooseAction', () => {
	it('gives the action the agent chooses with its actor, and keeps the context and the random state it left with the scene and the action, as an agent actor asked straight does', async () => {
		const { database, service, state } = await agentFirst();
		const [before] = rowOf(database);
		const actor = AgentActor.resume({ agent: validTaker(), stored: { context: before?.context as AgentActor['context'], random: before?.random as AgentActor['random'] } });
		const action = given(actor.chooseAction(state));
		expect(given(service.chooseAction({ scene: 1, state }))).toEqual({ actorIndex: 0, action });
		expect(rowOf(database)).toEqual([{ ...before, ...actor.stored, scene: 1, action }]);
		expect(action).toEqual(take(3));
	});

	it('goes on from the context it kept', async () => {
		const { database, service, state } = await agentFirst();
		const [row] = rowOf(database);
		database
			.update(agentActor)
			.set({ context: { ...(row?.context as object), asked: 41 } })
			.run();
		given(service.chooseAction({ scene: 1, state }));
		expect(rowOf(database)[0]?.context).toMatchObject({ asked: 42, note: 'done' });
	});

	it('gives the action it chose for a scene again, and chooses nothing, when asked twice for it', async () => {
		const { database, service, state } = await agentFirst();
		const first = given(service.chooseAction({ scene: 1, state }));
		const after = rowOf(database);
		expect([given(service.chooseAction({ scene: 1, state })), rowOf(database)]).toEqual([first, after]);
	});

	it("fails with ActorFailed when the agent's own rules fail, and writes nothing", async () => {
		const database = await emptyDatabase();
		const { sceneReport } = await startedSession({ agentKeys: [TAKER, undefined] });
		const service = given(AgentActorService.open({ database, tomaton: runnable(), actorIndex: 0, agentInput: changedTaker(failsToTake), seed: [] }));
		const before = rowOf(database);
		const failure = failureOf(service.chooseAction({ scene: 1, state: sceneReport.actorStatesYetToSubmit[0] as ActorState }));
		expect([failure._tag, failure._tag === 'ActorFailed' && failure.actorIndex, rowOf(database)]).toEqual(['ActorFailed', 0, before]);
	});

	it('writes nothing when the transaction it runs in is rolled back', async () => {
		const { database, service, state } = await agentFirst();
		const before = rowOf(database);
		failureOf(inTransaction({ database, effect: service.chooseAction({ scene: 1, state }).pipe(Effect.andThen(Effect.fail('stopped'))) }));
		expect(rowOf(database)).toEqual(before);
	});
});

describe('sessionFailureOfAgent', () => {
	it("is an actor's failure when the agent's own rules failed, and the tomaton's when the tomaton's did", () => {
		expect([
			sessionFailureOfAgent(new ActorFailed({ actorIndex: 2, path: 'states.take', message: 'no such index' })),
			sessionFailureOfAgent(new TomatonFailed({ path: 'mainFunction.info.myScore', message: 'no such index' })),
		]).toEqual([
			{ type: 'actor', actorIndex: 2, path: 'states.take', message: 'no such index' },
			{ type: 'tomaton', path: 'mainFunction.info.myScore', message: 'no such index' },
		]);
	});
});
