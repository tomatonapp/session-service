/** Who acts in a session. */
import { describe, expect, it } from 'vitest';
import { AUDIENCE, actorIndicesOf } from '../actors.ts';

describe('actorIndicesOf', () => {
	it('is the index of every actor, in order, and never the audience', () => {
		expect([actorIndicesOf(3), actorIndicesOf(0)]).toEqual([[0, 1, 2], []]);
		expect(actorIndicesOf(3)).not.toContain(AUDIENCE);
	});
});
