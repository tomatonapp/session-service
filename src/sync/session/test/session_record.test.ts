/** The record of a session, as it is written for whoever keeps or downloads it. */
import { describe, expect, it } from 'vitest';
import { seedsOf } from '../../../shared/tomaton/seeds.ts';
import { type SessionRecord, secretLineOf, toJsonLines } from '../session_record.ts';

const SEEDS = seedsOf({ seed: 7, actorCount: 2 });

describe('secretLineOf', () => {
	it('is the line of every seed, as a secret', () => {
		expect(secretLineOf(SEEDS)).toEqual({ type: 'secret', sessionSeed: [7, 0, 0, 0], orderSeed: [7, 1, 0, 0], actorSeeds: [[7, 2, 0, 0], [7, 2, 1, 0]] });
	});
});

describe('toJsonLines', () => {
	const record: SessionRecord = [
		{ type: 'start', views: [[1], [2]], audienceViews: [0], revealedViews: [3] },
		{ type: 'scene', scene: 1, actions: [] },
		{ type: 'failed', scene: 2, failure: { type: 'tomaton', path: 'main.states.start', message: 'a\nb' } },
		secretLineOf(SEEDS),
	];

	it('writes each line as JSON on a line of its own, in order', () => {
		const lines = toJsonLines(record).split('\n');
		expect(lines).toHaveLength(5);
		expect(lines.slice(0, 4).map((line) => JSON.parse(line))).toEqual(record);
	});

	it('ends every line with a line break, the last one too, so more can be added after', () => {
		expect(toJsonLines(record).endsWith('}\n')).toBe(true);
	});

	it('is empty for a record with no lines', () => {
		expect(toJsonLines([])).toBe('');
	});
});
