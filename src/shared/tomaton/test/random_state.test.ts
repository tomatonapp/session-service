/** The numbers a session draws from, as they are kept, and the drawing of an order. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { shuffled, StoredRandomState } from '../random_state.ts';

const ITEMS = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('shuffled', () => {
	it('gives each item once, the same for the same random state, and leaves what it was given', () => {
		const random = seedRandom([1]);
		const drawn = shuffled({ random, items: ITEMS });
		expect([...drawn.items].sort()).toEqual(ITEMS);
		expect(drawn).toEqual(shuffled({ random: seedRandom([1]), items: ITEMS }));
		expect([random, ITEMS.join('')]).toEqual([seedRandom([1]), 'abcdef']);
	});

	it('gives the random state to draw on from: the next order is another', () => {
		const first = shuffled({ random: seedRandom([1]), items: ITEMS });
		expect(shuffled({ random: first.random, items: ITEMS }).items).not.toEqual(first.items);
	});

	it('gives another order for another random state', () => {
		expect(new Set([1, 2, 3, 4].map((seed) => shuffled({ random: seedRandom([seed]), items: ITEMS }).items.join(''))).size).toBeGreaterThan(1);
	});
});

describe('StoredRandomState', () => {
	it('is four 32-bit numbers, as a random state is', () => {
		const isStored = Schema.is(StoredRandomState);
		expect([seedRandom([5]), [1, 2, 3], [1, 2, 3, -1], [1, 2, 3, 2 ** 32], 'x'].map((value) => isStored(value))).toEqual([true, false, false, false, false]);
	});
});
