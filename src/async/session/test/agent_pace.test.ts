/** When an agent is asked for its action. */
import { describe, expect, it } from 'vitest';
import { type AgentPace, dueAgentsOf } from '../agent_pace.ts';

/** Whether the agent of `pace`, whose answer is back and who is not frozen unless it says otherwise, is due at 1,000 ms. */
const isDue = (pace: Partial<AgentPace>): boolean => dueAgentsOf({ agentPaces: [{ actorIndex: 4, isAnswerOut: false, isFrozen: false, ...pace }], elapsedMilliseconds: 1_000 }).length === 1;

describe('dueAgentsOf', () => {
	it('has an agent that was never asked, and one asked 250 ms of the session ago, and not one asked 240 ms ago', () => {
		expect([{}, { askedAtMilliseconds: 750 }, { askedAtMilliseconds: 760 }].map(isDue)).toEqual([true, true, false]);
	});

	it('has no agent whose answer is out, however long ago it was asked, and none that is frozen', () => {
		expect([{ isAnswerOut: true, askedAtMilliseconds: 0 }, { isFrozen: true }, { isFrozen: true, askedAtMilliseconds: 0 }].map(isDue)).toEqual([false, false, false]);
	});

	it('gives the index of each that is due, at the start too', () => {
		const paceOf = (actorIndex: number, isFrozen = false): AgentPace => ({ actorIndex, isAnswerOut: false, isFrozen });
		expect(dueAgentsOf({ agentPaces: [paceOf(1), paceOf(2, true), paceOf(5)], elapsedMilliseconds: 0 })).toEqual([1, 5]);
	});
});
