/** An agent as an actor: it is given what it chooses from, and gives the action it sends. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import { allAtOnce, type Draft, pickUp, take } from '@tomatonapp/tomaton-app/test';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { AgentActor, StoredAgentActor } from '../agent_actor.ts';
import { MAX_ACTION_BYTES, MAX_AGENT_CONTEXT_BYTES } from '../../rules/limits.ts';
import { makeSeededTomaton } from '../../tomaton/seeded_tomaton.ts';
import { as, changed, failureOf, given } from '../../../test/sessions.ts';

const PICK_UP_QUESTION = { actorIndex: 1, actorCount: 3, chosenFrom: { info: { isCurrentActor: true, deckSize: 6, myScore: 0 } } };
const ALL_AT_ONCE_QUESTION = { actorIndex: 0, actorCount: 2, chosenFrom: { info: { scenesPerformed: 0, myScore: 0 } } };

/** The agent of Pick Up numbered `number`, after `change`, as an actor. */
const pickUpActor = ({ number = 0, change = () => {} }: { readonly number?: number; readonly change?: (agent: Draft) => void } = {}): AgentActor => {
	const { agent, initialContext } = changed({ app: pickUp(), change: ({ agents }) => change(agents[number]) }).agents[number] as Draft;
	return AgentActor.open({ agent: given(makeSeededTomaton(agent)), initialContext, seed: [4] });
};

/** The agent of All at Once, which draws the number it names, and its tomaton. */
const drawingActor = (seed: number) => {
	const { agent, initialContext } = allAtOnce().agents[0] as Draft;
	const seeded = given(makeSeededTomaton(agent));
	return { seeded, actor: AgentActor.open({ agent: seeded, initialContext, seed: [seed] }) };
};

/** What an agent actor of All at Once names when it is asked `count` times. */
const namedBy = ({ actor, count }: { readonly actor: AgentActor; readonly count: number }) => Array.from({ length: count }, () => given(actor.chooseAction(ALL_AT_ONCE_QUESTION)).number);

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
		const { agent, initialContext } = changed({ app: allAtOnce(), change: ({ agents }) => Object.assign(agents[0].agent.extractors.action, as('Action(1 / (ctx.number - ctx.number))', 'Action', 'ctx')) }).agents[0] as Draft;
		const actor = AgentActor.open({ agent: given(makeSeededTomaton(agent)), initialContext, seed: [1] });
		expect(failureOf(actor.chooseAction(ALL_AT_ONCE_QUESTION)).path).toBe('extractors.action');
		expect(actor.stored).toEqual({ context: initialContext, random: seedRandom([1]) });
	});

	it('fails as that actor for an action that is too large, and for a context that is', () => {
		const noted = (length: number) => ({ agent, initialContext }: Draft) => {
			agent.context.properties.note = { type: 'string' };
			agent.context.required.push('note');
			agent.$defs.Action.properties.note = { type: 'string' };
			agent.$defs.Action.required.push('note');
			Object.assign(agent.extractors.action, as('Action(1, ctx.note)', 'Action', 'ctx'));
			initialContext.note = 'x'.repeat(length);
		};
		expect(failureOf(pickUpActor({ change: noted(MAX_ACTION_BYTES) }).chooseAction(PICK_UP_QUESTION))).toMatchObject({ _tag: 'ActorFailed', actorIndex: 1, path: 'extractors.action', message: 'an action takes at most 10000 bytes as JSON' });
		expect(failureOf(pickUpActor({ change: noted(MAX_AGENT_CONTEXT_BYTES) }).chooseAction(PICK_UP_QUESTION))).toMatchObject({ _tag: 'ActorFailed', path: 'context' });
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
