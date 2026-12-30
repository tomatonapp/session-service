/** What a call is refused for, and a stored value read with its schema. */
import { Effect, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { seedsOf } from '../../tomaton/seeds.ts';
import { checkSeeds, readStored, refuse, ServiceRefused, UnfitStoredSession } from '../service_failures.ts';

describe('refuse', () => {
	it('fails with the reason and the words it is given', () => {
		expect(Effect.runSync(Effect.flip(refuse({ reason: 'no_session', message: 'no session was started here' })))).toEqual(
			new ServiceRefused({ reason: 'no_session', message: 'no session was started here' }),
		);
	});
});

describe('checkSeeds', () => {
	it('takes a seed for each actor, and refuses more or fewer', () => {
		const seeds = seedsOf({ seed: 5, actorCount: 2 });
		expect(Effect.runSync(checkSeeds({ seeds, actorCount: 2 }))).toBeUndefined();
		expect([1, 3].map((actorCount) => Effect.runSync(Effect.flip(checkSeeds({ seeds, actorCount }))).reason)).toEqual(['seeds_do_not_match', 'seeds_do_not_match']);
	});
});

describe('readStored', () => {
	it('gives a value that fits its schema', () => {
		expect(Effect.runSync(readStored({ schema: Schema.Array(Schema.Int), value: [1, 2], table: 'session_standing' }))).toEqual([1, 2]);
	});

	it('fails with the table, and what the schema said, for a value that does not fit', () => {
		const failure = Effect.runSync(Effect.flip(readStored({ schema: Schema.Array(Schema.Int), value: 'nonsense', table: 'session_standing' })));
		expect([failure instanceof UnfitStoredSession, failure.table, failure.message.length > 0]).toEqual([true, 'session_standing', true]);
	});
});
