/** An agent as an actor: it is given what it chooses from, and gives the action it sends. */
import { proceedEffect } from '@tomatonapp/tomaton';
import { type Config, makeSyncTomaton, seedRandom } from '@tomatonapp/tomaton-app';
import { allAtOnce, type Draft, pickUp, take } from '@tomatonapp/tomaton-app/test';
import { Effect, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { AgentActor, StoredAgentActor } from '../agent_actor.ts';
import { MAX_ACTION_BYTES, MAX_AGENT_CONTEXT_BYTES } from '../../rules/limits.ts';
import { makeSeededTomaton } from '../../tomaton/seeded_tomaton.ts';
import { as, changed, failureOf, given, openingAgentActor } from '../../../test/sessions.ts';
import { agentOfApp } from '../../../test/services.ts';

const PICK_UP_QUESTION = { actorIndex: 1, actorCount: 3, chosenFrom: { info: { isCurrentActor: true, deckSize: 6, myScore: 0 } } };
const ALL_AT_ONCE_QUESTION = { actorIndex: 0, actorCount: 2, chosenFrom: { info: { scenesPerformed: 0, myScore: 0 } } };

/** The agent of Pick Up numbered `number`, after `change`, as an actor. */
const pickUpActor = ({ number = 0, change = () => {} }: { readonly number?: number; readonly change?: (agent: Draft) => void } = {}): AgentActor => {
	const app = changed({ app: pickUp(), change: ({ agents }) => change(agents[number]) });
	return given(openingAgentActor({ ...agentOfApp({ app, agentNumber: number }), actorIndex: 1, actorCount: 3, seed: [4] }));
};

/** The agent of All at Once, which draws the number it names, and its tomaton. */
const drawingActor = (seed: number) => {
	const openedWith = agentOfApp({ app: allAtOnce(), agentNumber: 0 });
	return { seeded: given(makeSeededTomaton(openedWith.agent)), actor: given(openingAgentActor({ ...openedWith, actorIndex: 0, actorCount: 2, seed: [seed] })) };
};

/** What an agent actor of All at Once names when it is asked `count` times. */
const namedBy = ({ actor, count }: { readonly actor: AgentActor; readonly count: number }) => Array.from({ length: count }, () => given(actor.chooseAction(ALL_AT_ONCE_QUESTION)).number);

/** The init.json of the agent of All at Once after `change`, run among four actors as actor 2, with `config`. */
const openingAfter = ({ change = () => {}, config = { greatestNumber: 5 } }: { readonly change?: (init: Draft) => void; readonly config?: Config }) => {
	const app = changed({ app: allAtOnce(), change: ({ agents }) => change(agents[0].init) });
	return openingAgentActor({ ...agentOfApp({ app, agentNumber: 0 }), config, actorIndex: 2, actorCount: 4, seed: [4] });
};

/** Has init.json assign `value` to the number the agent names. */
const assignsNumber = (value: ReturnType<typeof as>) => (init: Draft): void => {
	init.states.start.assigns.push({ path: as('ctx.number', 'ctx'), value });
};

describe('AgentActor.open', () => {
	it("starts from what the agent's init.json makes of the initial context with the actor's own config", () => {
		const storedWith = (greatestNumber: number) => given(openingAfter({ config: { greatestNumber } })).stored;
		expect([storedWith(1), storedWith(3)]).toEqual([1, 3].map((greatestNumber) => ({ context: { number: 0, greatestNumber }, random: seedRandom([4]) })));
	});

	it('gives init.json every actor and the index of its own', () => {
		expect(given(openingAfter({ change: assignsNumber(as('10 * size(actors) + actorIndex', 'actors', 'actorIndex')) })).stored.context.number).toBe(42);
	});

	it("draws in init.json from the actor's random state, and the agent draws on from where init.json left it", () => {
		const { context, random } = given(openingAfter({ change: assignsNumber(as('random(1, 1000000)', 'random')) })).stored;
		const source = { state: seedRandom([4]) };
		const { context: drawn } = given(
			makeSyncTomaton({ given: changed({ app: allAtOnce(), change: ({ agents }) => assignsNumber(as('random(1, 1000000)', 'random'))(agents[0].init) }).agents[0]?.init, source }).pipe(
				Effect.flatMap((tomaton) => proceedEffect({ tomaton, context: { number: 0, greatestNumber: 0 }, input: { actors: [0, 1, 2, 3], actorIndex: 2, config: { greatestNumber: 5 } } })),
				Effect.map((prepared) => ({ context: prepared })),
			),
		);
		expect({ context, random }).toEqual({ context: drawn, random: source.state });
		expect(random).not.toEqual(seedRandom([4]));
	});

	it("fails as that actor when init.json does, with where in it, and when what it leaves is too large", () => {
		expect(failureOf(openingAfter({ change: assignsNumber(as('1 / ctx.number', 'ctx')) }))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 2, path: 'init.states.start.assigns[1].value' });
		const app = changed({ app: pickUp(), change: ({ agents: [{ agent, init, initialContext }] }) => {
			for (const { context } of [agent, init]) {
				context.properties.note = { type: 'string' };
				context.required.push('note');
			}
			initialContext.note = 'x'.repeat(MAX_AGENT_CONTEXT_BYTES);
		} });
		expect(failureOf(openingAgentActor({ ...agentOfApp({ app, agentNumber: 0 }), actorIndex: 0, actorCount: 2, seed: [4] }))).toMatchObject({ _tag: 'ActorFailed', path: 'init.context' });
	});
});

describe('chooseAction', () => {
	it('gives the action the agent works out, and keeps the context it left', () => {
		const actor = pickUpActor();
		expect([given(actor.chooseAction(PICK_UP_QUESTION)), given(actor.chooseAction(PICK_UP_QUESTION))]).toEqual([take(1), take(1)]);
		expect(actor.stored).toEqual({ context: { askedCount: 2 }, random: seedRandom([4]) });
	});

	it('gives the agent its index, every actor and what it is handed to choose from, and nothing else', () => {
		const actor = pickUpActor({ change: ({ agent }) => Object.assign(agent.extractors.action, as('Action(100 * actorIndex + 10 * size(actors) + info.deckSize)', 'Action', 'actorIndex', 'actors', 'info')) });
		expect(given(actor.chooseAction(PICK_UP_QUESTION))).toEqual(take(136));
	});

	it('draws on from where it was left, the same from the same seed and another from another', () => {
		const named = namedBy({ actor: drawingActor(1).actor, count: 8 });
		expect(new Set(named).size).toBeGreaterThan(1);
		expect(namedBy({ actor: drawingActor(1).actor, count: 8 })).toEqual(named);
		expect(namedBy({ actor: drawingActor(2).actor, count: 8 })).not.toEqual(named);
	});

	it('fails as that actor when the rules of the agent do, with where in the agent, and is as it was', () => {
		const actor = pickUpActor({ number: 1 });
		const before = actor.stored;
		expect(failureOf(actor.chooseAction(PICK_UP_QUESTION))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1, path: 'states.start.assigns[0].value' });
		expect(actor.stored).toEqual(before);
	});

	it('is as it was too when it drew and then its action could not be given', () => {
		const app = changed({ app: allAtOnce(), change: ({ agents }) => Object.assign(agents[0].agent.extractors.action, as('Action(1 / (ctx.number - ctx.number))', 'Action', 'ctx')) });
		const actor = given(openingAgentActor({ ...agentOfApp({ app, agentNumber: 0 }), actorIndex: 0, actorCount: 2, seed: [1] }));
		expect(failureOf(actor.chooseAction(ALL_AT_ONCE_QUESTION)).path).toBe('extractors.action');
		expect(actor.stored).toEqual({ context: { number: 0, greatestNumber: 5 }, random: seedRandom([1]) });
	});

	it('fails as that actor for an action that is too large, and for a context that is', () => {
		const noted = (length: number) => ({ agent, init, initialContext }: Draft) => {
			for (const { context } of [agent, init]) {
				context.properties.note = { type: 'string' };
				context.required.push('note');
			}
			agent.$defs.Action.properties.note = { type: 'string' };
			agent.$defs.Action.required.push('note');
			Object.assign(agent.extractors.action, as('Action(1, ctx.note)', 'Action', 'ctx'));
			initialContext.note = 'x'.repeat(length);
		};
		expect(failureOf(pickUpActor({ change: noted(MAX_ACTION_BYTES) }).chooseAction(PICK_UP_QUESTION))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1, path: 'extractors.action', message: 'an action takes at most 10000 bytes as JSON' });
		const doublesNote = (drafted: Draft): void => {
			noted(0.6 * MAX_AGENT_CONTEXT_BYTES)(drafted);
			drafted.agent.states.start.assigns.push({ path: as('ctx.note', 'ctx'), value: as('ctx.note + ctx.note', 'ctx') });
		};
		expect(failureOf(pickUpActor({ change: doublesNote }).chooseAction(PICK_UP_QUESTION))).toMatchObject({ _tag: 'ActorFailed', path: 'states.start.assigns[1]' });
	});
});

describe('AgentActor.resume', () => {
	it('goes on from what was stored as the actor that was not resumed does', () => {
		const { seeded, actor } = drawingActor(3);
		namedBy({ actor, count: 2 });
		const resumed = AgentActor.resume({ agent: seeded, stored: Schema.decodeUnknownSync(StoredAgentActor)(JSON.parse(JSON.stringify(actor.stored))) });
		expect(namedBy({ actor: resumed, count: 6 })).toEqual(namedBy({ actor, count: 6 }));
		expect(resumed.stored).toEqual(actor.stored);
	});
});
