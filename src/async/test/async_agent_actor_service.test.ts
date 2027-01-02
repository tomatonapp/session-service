/** One agent actor of an async session: opening it, the action it chooses from a view, saving it and resuming it. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import type { TestApp } from '@tomatonapp/tomaton-app/test';
import { describe, expect, it } from 'vitest';
import { MAX_ACTION_BYTES } from '../../shared/rules/limits.ts';
import { agentOfApp, as, changedDrift, drift, emptyDatabase, failureOf, given } from '../../test/async_sessions.ts';
import { AsyncAgentActorService } from '../async_agent_actor_service.ts';
import { asyncAgentActor } from '../async_tables.ts';

const VIEW = { place: 3, score: 12 };
const QUESTION = { actorCount: 2, view: VIEW };

/** The agent of `app` opened as actor 1 in a database of its own. */
const openedAgent = async (app: TestApp = drift()) => {
	const database = await emptyDatabase();
	return { database, service: given(AsyncAgentActorService.open({ database, actorIndex: 1, actorCount: 2, ...agentOfApp({ app, agentNumber: 0 }), seed: [3, 0, 0, 0] })), rows: () => database.select().from(asyncAgentActor).all() };
};

/** What an agent actor chooses when it is asked `count` times. */
const chosenBy = ({ service, count }: { readonly service: AsyncAgentActorService; readonly count: number }) => Array.from({ length: count }, () => given(service.chooseAction(QUESTION)));

describe('AsyncAgentActorService.open', () => {
	it("keeps the agent's JSON with what an agent actor of its seed starts from", async () => {
		const { rows } = await openedAgent();
		const { agent, initialContext } = agentOfApp({ app: drift(), agentNumber: 0 });
		expect(rows()).toEqual([{ actorIndex: 1, agent, context: initialContext, random: seedRandom([3, 0, 0, 0]) }]);
	});

	it('is refused for an actor that has one, and fails for an agent no tomaton can be made of, writing nothing', async () => {
		const { database, rows } = await openedAgent();
		const openedWith = { database, actorCount: 2, ...agentOfApp({ app: drift(), agentNumber: 0 }), seed: [] };
		expect(failureOf(AsyncAgentActorService.open({ ...openedWith, actorIndex: 1 }))).toMatchObject({ _tag: 'ServiceRefused', reason: 'has_agent_actor' });
		expect(failureOf(AsyncAgentActorService.open({ ...openedWith, actorIndex: 0, agent: {} }))._tag).toBe('InvalidTomaton');
		expect(failureOf(AsyncAgentActorService.open({ ...openedWith, actorIndex: 0, init: {} }))._tag).toBe('InvalidTomaton');
		expect(rows()).toHaveLength(1);
	});

	it("runs the agent's init.json once, with the actor's own config, and keeps what it left", async () => {
		const app = changedDrift(({ agents: [{ init, defaultConfig }] }) => {
			Object.assign(init.$defs.Config, { properties: { askedCount: { type: 'integer', minimum: 0, maximum: 9 } }, required: ['askedCount'] });
			init.states.start.assigns = [{ path: as('ctx.askedCount', 'ctx'), value: as('ctx.askedCount + config.askedCount + 10 * size(actors) + 100 * actorIndex', 'ctx', 'config', 'actors', 'actorIndex') }];
			defaultConfig.askedCount = 7;
		});
		const { database, rows } = await openedAgent(app);
		expect(rows()[0]?.context).toEqual({ askedCount: 127, step: 0 });
		given(given(AsyncAgentActorService.resume({ database, actorIndex: 1 })).save());
		expect(rows()[0]?.context).toEqual({ askedCount: 127, step: 0 });
	});

	it("fails with ActorFailed when the agent's init.json fails, and writes nothing", async () => {
		const app = changedDrift(({ agents }) => agents[0].init.states.start.assigns.push({ path: as('ctx.step', 'ctx'), value: as('1 / ctx.step', 'ctx') }));
		const database = await emptyDatabase();
		expect(failureOf(AsyncAgentActorService.open({ database, actorIndex: 1, actorCount: 2, ...agentOfApp({ app, agentNumber: 0 }), seed: [] }))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1, path: 'init.states.start.assigns[0].value' });
		expect(database.select().from(asyncAgentActor).all()).toEqual([]);
	});
});

describe('chooseAction', () => {
	it('chooses from the view it is given, and chooses again when it is asked again', async () => {
		const { service } = await openedAgent();
		const actions = chosenBy({ service, count: 12 });
		expect(new Set(actions.map(({ note }) => note))).toEqual(new Set(['3/12']));
		expect(new Set(actions.map(({ step }) => step)).size).toBeGreaterThan(1);
	});

	it('is given every actor and its own index', async () => {
		const app = changedDrift(({ agents }) => Object.assign(agents[0].agent.extractors.action, as('Action(10 * actorIndex + size(actors), "")', 'Action', 'actorIndex', 'actors')));
		expect(given((await openedAgent(app)).service.chooseAction(QUESTION)).step).toBe(12);
	});

	it('fails with ActorFailed when its rules fail, or its action is too large, and is then as it was', async () => {
		const failing = changedDrift(({ agents }) => agents[0].agent.states.start.assigns.push({ path: as('ctx.askedCount', 'ctx'), value: as('ctx.askedCount / (view.score == 13 ? 0 : 1)', 'ctx', 'view') }));
		const large = changedDrift(({ agents }) => Object.assign(agents[0].agent.extractors.action, as(`Action(ctx.step, view.score == 13 ? "${'x'.repeat(MAX_ACTION_BYTES)}" : "")`, 'Action', 'ctx', 'view')));
		const pathOfFailure = async (app: TestApp) => {
			const { service, rows } = await openedAgent(app);
			given(service.chooseAction(QUESTION));
			given(service.save());
			const before = rows();
			const failure = failureOf(service.chooseAction({ actorCount: 2, view: { place: 3, score: 13 } }));
			given(service.save());
			expect(failure).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1 });
			expect(rows()).toEqual(before);
			return failure.path;
		};
		expect([await pathOfFailure(failing), await pathOfFailure(large)]).toEqual(['states.start.assigns[2].value', 'extractors.action']);
	});
});

describe('save and AsyncAgentActorService.resume', () => {
	it('writes what the agent left when it is saved and not before, and gives it back', async () => {
		const { database, service, rows } = await openedAgent();
		const before = rows();
		chosenBy({ service, count: 5 });
		expect(rows()).toEqual(before);
		given(service.save());
		expect(rows()[0]?.context).toMatchObject({ askedCount: 5 });
		const resumed = given(AsyncAgentActorService.resume({ database, actorIndex: 1 }));
		expect(chosenBy({ service: resumed, count: 8 })).toEqual(chosenBy({ service, count: 8 }));
	});

	it('is refused where none was opened, and fails for a row that is not what is kept there', async () => {
		const { database } = await openedAgent();
		expect(failureOf(AsyncAgentActorService.resume({ database, actorIndex: 0 }))).toMatchObject({ _tag: 'ServiceRefused', reason: 'no_agent_actor' });
		database.update(asyncAgentActor).set({ random: [1] }).run();
		expect(failureOf(AsyncAgentActorService.resume({ database, actorIndex: 1 }))).toMatchObject({ _tag: 'UnfitStoredSession', table: 'async_agent_actor' });
	});
});
