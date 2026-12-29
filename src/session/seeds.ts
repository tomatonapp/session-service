/**
 * Every seed of a session. Three things draw in a session, each from a seed of
 * its own: the tomaton itself, the order each scene's actions are applied in, and
 * each actor.
 *
 * A session has its seeds in one of two ways: cut from the root seeds
 * (`independentSeedsOf`), for a session anyone gains from scoring higher, or
 * all made from the one seed (`seedsOf`), for a session that must be given
 * again from one number.
 */
import { Effect, Schema } from 'effect';
import { Uint32 } from './random_state.ts';

/** How many numbers a seed has: as many as `seedRandom` reads, and as many as a random state has. */
const SEED_LENGTH = 4;

/** One seed: four 32-bit numbers, as `seedRandom` reads them. `seedRandom` would take fewer, a missing one counting as 0, but a seed of a session is always written in full, so its `secret` line shows every number. */
const Seed = Schema.Array(Uint32).check(Schema.isMinLength(SEED_LENGTH), Schema.isMaxLength(SEED_LENGTH));

/**
 * Every seed of a session, as plain JSON. Whoever has them can work out
 * everything the tomaton and its actors will draw, so they stay on the server
 * and are shown to nobody, not after the session either. While the session goes
 * on, whoever keeps it keeps them where it says how the session was
 * started, and nowhere else; its record gains them, as its last line, once
 * the session is over.
 */
export const Seeds = Schema.Struct({
	/** The seed the session itself starts with: every `shuffle` and `random` of the tomaton follows from it. */
	sessionSeed: Seed,
	/** The seed the order of each scene's actions is drawn from. */
	orderSeed: Seed,
	/** The seed of each actor, in actor order: what an agent draws follows from its own. A person has one too, and nothing draws from it. */
	actorSeeds: Schema.Array(Seed),
});
export type Seeds = typeof Seeds.Type;

/** Why `independentSeedsOf` would not cut seeds from the root seeds it was given. */
export const SEEDS_REFUSALS = [
	/** Not four root seeds for each seed of the session. */
	'wrong_number_count',
	/** A number that is not a whole number from 0 to 2^32 - 1. */
	'not_a_32_bit_number',
] as const;

export class SeedsRefused extends Schema.TaggedError<SeedsRefused>()('SeedsRefused', { reason: Schema.Literals(SEEDS_REFUSALS), message: Schema.String }) {}

const refuse = ({ reason, message }: { readonly reason: (typeof SEEDS_REFUSALS)[number]; readonly message: string }) => Effect.fail(new SeedsRefused({ reason, message }));

/** How many root seeds the seeds of a session of `actorCount` actors are cut from: four for each seed, the session's, the order's and each actor's. */
export const rootSeedCountOf = (actorCount: number): number => SEED_LENGTH * (2 + actorCount);

/** Whether `value` is a whole number from 0 to 2^32 - 1. */
const isUint32 = Schema.is(Uint32);

/** Refuses `rootSeeds` unless they are `rootSeedCountOf(actorCount)` numbers, each a 32-bit number. */
const checkRootSeeds = ({ actorCount, rootSeeds }: { readonly actorCount: number; readonly rootSeeds: ReadonlyArray<number> }): Effect.Effect<void, SeedsRefused> => {
	const count = rootSeedCountOf(actorCount);
	if (rootSeeds.length !== count) {
		return refuse({
			reason: 'wrong_number_count',
			message: `a session of ${actorCount} actors has ${2 + actorCount} seeds of ${SEED_LENGTH} numbers, so ${count} root seeds, and ${rootSeeds.length} ${rootSeeds.length === 1 ? 'was' : 'were'} given`,
		});
	}
	const place = rootSeeds.findIndex((value) => !isUint32(value));
	return place === -1 ? Effect.void : refuse({ reason: 'not_a_32_bit_number', message: `root seed ${place + 1} is ${rootSeeds[place]}: each is a whole number from 0 to ${2 ** 32 - 1}` });
};

/** The seed at `seedIndex` among those cut from `rootSeeds`: the four numbers at its place, in order. */
const seedAt = ({ rootSeeds, seedIndex }: { readonly rootSeeds: ReadonlyArray<number>; readonly seedIndex: number }): ReadonlyArray<number> =>
	rootSeeds.slice(seedIndex * SEED_LENGTH, (seedIndex + 1) * SEED_LENGTH);

/**
 * Every seed of a session of `actorCount` actors, cut from `rootSeeds` into
 * seeds of four, in order: the session's, the order's, then each actor's in
 * actor order. When whoever starts the session draws the root seeds at
 * random, from a source fit for secrets, knowing one seed, or the random
 * state made from it, says nothing of another. Refuses another number of
 * root seeds than `rootSeedCountOf(actorCount)`, and one that is not a
 * 32-bit number.
 */
export const independentSeedsOf = ({ actorCount, rootSeeds }: { readonly actorCount: number; readonly rootSeeds: ReadonlyArray<number> }) =>
	checkRootSeeds({ actorCount, rootSeeds }).pipe(
		Effect.map(
			(): Seeds => ({
				sessionSeed: seedAt({ rootSeeds, seedIndex: 0 }),
				orderSeed: seedAt({ rootSeeds, seedIndex: 1 }),
				actorSeeds: Array.from({ length: actorCount }, (_, actorIndex) => seedAt({ rootSeeds, seedIndex: 2 + actorIndex })),
			}),
		),
	);

/** The root seeds `seeds` are cut from, in order: what `independentSeedsOf` is given to cut them again, so the same session is given again. */
export const rootSeedsOf = (seeds: Seeds): ReadonlyArray<number> => [...seeds.sessionSeed, ...seeds.orderSeed, ...seeds.actorSeeds.flat()];

/** What comes after the one seed in the seed of the order of scenes, and in the seed of each actor before its actor index, in the seeds `seedsOf` makes. The session's own seed is the one seed with nothing after it but zeros. */
const ORDER_SEED = 1;
const ACTOR_SEED = 2;

/**
 * Every seed of a session of `actorCount` actors made from `seed`, the one
 * seed, a 32-bit number: the session's is `[seed, 0, 0, 0]`, the order's
 * `[seed, 1, 0, 0]`, and actor n's `[seed, 2, n, 0]`, so no two actors
 * draw alike, also when they are the same agent, and an actor's seed does not
 * depend on how many take part.
 *
 * These seeds give one another away: `seedRandom` can be undone, so an agent
 * can work its own seed out from what it draws, and from that every other,
 * and the one seed is 32 bits, few enough to be found by trying each. So
 * they are for a session nobody gains from scoring higher in: a test, or one
 * on this computer.
 */
export const seedsOf = ({ seed, actorCount }: { readonly seed: number; readonly actorCount: number }): Seeds => ({
	sessionSeed: [seed, 0, 0, 0],
	orderSeed: [seed, ORDER_SEED, 0, 0],
	actorSeeds: Array.from({ length: actorCount }, (_, actorIndex) => [seed, ACTOR_SEED, actorIndex, 0]),
});
