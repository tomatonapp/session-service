/** Every seed of a session: cut from the root seeds, or all made from one number. */
import { Effect, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { independentSeedsOf, rootSeedCountOf, rootSeedsOf, SEEDS_REFUSALS, Seeds, SeedsRefused, seedsOf } from '../seeds.ts';

/** `count` root seeds, each told apart from the others by its place. */
const numbersOf = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, place) => 100 + place);

/** What `independentSeedsOf` refused, and why. */
const refusalOf = (rootSeeds: ReadonlyArray<number>, actorCount = 2) => {
	const refused = Effect.runSync(Effect.flip(independentSeedsOf({ actorCount, rootSeeds })));
	return { reason: refused.reason, message: refused.message };
};

describe('rootSeedCountOf', () => {
	it('is four for each seed: the session\'s, the order\'s and each actor\'s', () => {
		expect([1, 2, 3, 5].map(rootSeedCountOf)).toEqual([12, 16, 20, 28]);
	});
});

describe('independentSeedsOf', () => {
	it('cuts the root seeds into seeds of four, in order: the session\'s, the order\'s, then each actor\'s in actor order', () => {
		expect(Effect.runSync(independentSeedsOf({ actorCount: 2, rootSeeds: numbersOf(16) }))).toEqual({
			sessionSeed: [100, 101, 102, 103],
			orderSeed: [104, 105, 106, 107],
			actorSeeds: [
				[108, 109, 110, 111],
				[112, 113, 114, 115],
			],
		});
	});

	it('uses every root seed it is given once, and none twice', () => {
		const { sessionSeed, orderSeed, actorSeeds } = Effect.runSync(independentSeedsOf({ actorCount: 3, rootSeeds: numbersOf(20) }));
		expect([...sessionSeed, ...orderSeed, ...actorSeeds.flat()]).toEqual(numbersOf(20));
	});

	it('gives seeds its schema takes, which are plain JSON', () => {
		const seeds = Effect.runSync(independentSeedsOf({ actorCount: 1, rootSeeds: [0, 2 ** 32 - 1, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] }));
		expect(Schema.decodeUnknownSync(Seeds)(JSON.parse(JSON.stringify(seeds)))).toEqual(seeds);
	});

	it('refuses another number of root seeds than four for each seed', () => {
		expect(refusalOf(numbersOf(15))).toEqual({ reason: 'wrong_number_count', message: 'a session of 2 actors has 4 seeds of 4 numbers, so 16 root seeds, and 15 were given' });
		expect(refusalOf(numbersOf(17)).reason).toBe('wrong_number_count');
		expect(refusalOf(numbersOf(1)).message).toBe('a session of 2 actors has 4 seeds of 4 numbers, so 16 root seeds, and 1 was given');
	});

	it('refuses a root seed that is not a whole number from 0 to 2^32 - 1, and says which, counted from 1', () => {
		const numbers = [...numbersOf(16)];
		numbers[5] = 2 ** 32;
		expect(refusalOf(numbers)).toEqual({ reason: 'not_a_32_bit_number', message: 'root seed 6 is 4294967296: each is a whole number from 0 to 4294967295' });
		expect([-1, 1.5].map((wrong) => refusalOf([wrong, ...numbersOf(15)]).reason)).toEqual(['not_a_32_bit_number', 'not_a_32_bit_number']);
	});

	it('fails with `SeedsRefused`, for one of two reasons', () => {
		expect(Effect.runSync(Effect.flip(independentSeedsOf({ actorCount: 2, rootSeeds: [] })))).toBeInstanceOf(SeedsRefused);
		expect([...SEEDS_REFUSALS]).toEqual(['wrong_number_count', 'not_a_32_bit_number']);
	});
});

describe('rootSeedsOf', () => {
	it('gives back the root seeds the seeds were cut from, in order', () => {
		expect(rootSeedsOf(Effect.runSync(independentSeedsOf({ actorCount: 3, rootSeeds: numbersOf(20) })))).toEqual(numbersOf(20));
	});

	it('gives root seeds that cut into the same seeds again, also for seeds made from the one seed', () => {
		const seeds = seedsOf({ seed: 1006, actorCount: 3 });
		expect(rootSeedsOf(seeds)).toEqual([1006, 0, 0, 0, 1006, 1, 0, 0, 1006, 2, 0, 0, 1006, 2, 1, 0, 1006, 2, 2, 0]);
		expect(Effect.runSync(independentSeedsOf({ actorCount: 3, rootSeeds: rootSeedsOf(seeds) }))).toEqual(seeds);
	});
});

describe('seedsOf', () => {
	it("makes every seed from the one: the session's is that seed then zeros, the order's has 1 after it, and each actor's has 2 and its actor index, each four numbers", () => {
		expect(seedsOf({ seed: 7, actorCount: 3 })).toEqual({
			sessionSeed: [7, 0, 0, 0],
			orderSeed: [7, 1, 0, 0],
			actorSeeds: [
				[7, 2, 0, 0],
				[7, 2, 1, 0],
				[7, 2, 2, 0],
			],
		});
	});

	it('has a seed for each actor, and none when there is no actor', () => {
		expect(seedsOf({ seed: 7, actorCount: 0 }).actorSeeds).toEqual([]);
		expect(seedsOf({ seed: 7, actorCount: 5 }).actorSeeds).toHaveLength(5);
	});

	it("gives an actor the same seed whatever the number of actors", () => {
		expect(seedsOf({ seed: 7, actorCount: 2 }).actorSeeds).toEqual(seedsOf({ seed: 7, actorCount: 4 }).actorSeeds.slice(0, 2));
	});

	it('makes no two seeds alike', () => {
		const { sessionSeed, orderSeed, actorSeeds } = seedsOf({ seed: 7, actorCount: 4 });
		const all = [sessionSeed, orderSeed, ...actorSeeds].map((seed) => seed.join(' '));
		expect(new Set(all).size).toBe(all.length);
	});

	it('makes other seeds from another seed', () => {
		expect(seedsOf({ seed: 8, actorCount: 1 })).toEqual({ sessionSeed: [8, 0, 0, 0], orderSeed: [8, 1, 0, 0], actorSeeds: [[8, 2, 0, 0]] });
	});

	it('gives seeds its schema takes', () => {
		expect(Schema.is(Seeds)(seedsOf({ seed: 2 ** 32 - 1, actorCount: 2 }))).toBe(true);
	});
});

describe('Seeds', () => {
	const isSeeds = Schema.is(Seeds);
	const seeds = seedsOf({ seed: 7, actorCount: 2 });

	it('takes a seed of four 32-bit numbers, for the session, the order and each actor', () => {
		expect(isSeeds({ ...seeds, sessionSeed: [1, 2, 3, 2 ** 32 - 1] })).toBe(true);
		expect(isSeeds({ ...seeds, actorSeeds: [] })).toBe(true);
	});

	it('refuses a seed of fewer numbers than four, even one `seedRandom` would read, or more, or one that is not a 32-bit number', () => {
		expect(isSeeds({ ...seeds, sessionSeed: [] })).toBe(false);
		expect(isSeeds({ ...seeds, sessionSeed: [1010] })).toBe(false);
		expect(isSeeds({ ...seeds, orderSeed: [1010, 1, 0] })).toBe(false);
		expect(isSeeds({ ...seeds, orderSeed: [1, 2, 3, 4, 5] })).toBe(false);
		expect(isSeeds({ ...seeds, actorSeeds: [[1, 0, 0, 0], [-1, 0, 0, 0]] })).toBe(false);
	});

	it('refuses what has no seed of the session, of the order, or of the actors', () => {
		const { sessionSeed, ...withoutSessionSeed } = seeds;
		expect([isSeeds(withoutSessionSeed), isSeeds({ seed: 7 }), Boolean(sessionSeed)]).toEqual([false, false, true]);
	});
});
