/** The limits of a session that goes scene by scene: that one row holds a line of its record. What happens at each is tested where it is reached. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCENE_LIMIT, MAX_RECORD_LINE_BYTES } from '../sync_limits.ts';

/** What a row of a Durable Object's database holds. */
const ROW_BYTES = 2_000_000;

describe('the limits of a session that goes scene by scene', () => {
	it('are these', () => {
		expect([MAX_RECORD_LINE_BYTES, DEFAULT_SCENE_LIMIT]).toEqual([1_900_000, 10_000]);
	});

	it('leave room in a row for what is kept beside a line of the record', () => {
		expect(MAX_RECORD_LINE_BYTES).toBeLessThan(ROW_BYTES);
	});
});
