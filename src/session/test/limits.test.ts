/** The limits: that one row holds what is kept under them. What happens at each is tested where it is reached. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCENE_LIMIT, MAX_ACTION_BYTES, MAX_AGENT_CONTEXT_BYTES, MAX_FAILURE_MESSAGE_LENGTH, MAX_RECORD_LINE_BYTES, MAX_SESSION_CONTEXT_BYTES, MAX_STATES, MAX_VIEWS } from '../limits.ts';

/** What a row of a Durable Object's database holds. */
const ROW_BYTES = 2_000_000;
/** The size an `agent.json` may have. */
const AGENT_BYTES = 1_000_000;

describe('the limits', () => {
	it('are these', () => {
		expect([MAX_STATES, MAX_SESSION_CONTEXT_BYTES, MAX_AGENT_CONTEXT_BYTES, MAX_RECORD_LINE_BYTES, MAX_VIEWS, MAX_ACTION_BYTES, DEFAULT_SCENE_LIMIT]).toEqual([10_000, 1_000_000, 500_000, 1_900_000, 20, 10_000, 10_000]);
	});

	it('leave room in a row for what is kept beside each', () => {
		expect(Math.max(MAX_SESSION_CONTEXT_BYTES, AGENT_BYTES + MAX_AGENT_CONTEXT_BYTES + MAX_ACTION_BYTES, MAX_RECORD_LINE_BYTES, MAX_ACTION_BYTES + 6 * MAX_FAILURE_MESSAGE_LENGTH)).toBeLessThan(ROW_BYTES);
	});
});
