/** The numbers of a session that goes tick by tick. */
import { expect, it } from 'vitest';
import { AGENT_QUESTION_INTERVAL_MILLISECONDS, MAX_SECOND_BYTES, SECOND_MILLISECONDS, TICK_MILLISECONDS } from '../async_limits.ts';

it('are these: a tick, the time between two questions of one agent, a second, and how much one viewer is shown in one', () => {
	expect([TICK_MILLISECONDS, AGENT_QUESTION_INTERVAL_MILLISECONDS, SECOND_MILLISECONDS, MAX_SECOND_BYTES]).toEqual([30, 250, 1_000, 150_000]);
});
