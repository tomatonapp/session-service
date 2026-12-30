/** Who may be shown a session that goes tick by tick. */
import { describe, expect, it } from 'vitest';
import { AUDIENCE, REVEALED } from '../../../shared/actors/actors.ts';
import { failureOf, given } from '../../../test/async_sessions.ts';
import { checkMayBeShown, isActor } from '../viewers.ts';

/** A session of two actors that goes on. */
const GOES_ON = { actorCount: 2, isOver: false };

describe('isActor', () => {
	it('is for the index of an actor alone', () => {
		expect([0, 1, 2, -1, 0.5, Number.NaN].map((actorIndex) => isActor({ actorIndex, actorCount: 2 }))).toEqual([true, true, false, false, false, false]);
	});
});

describe('checkMayBeShown', () => {
	it('takes each actor and the audience, while the session goes on and once it is over', () => {
		for (const isOver of [false, true]) {
			expect([0, 1, AUDIENCE].map((viewer) => given(checkMayBeShown({ ...GOES_ON, isOver, viewer })))).toEqual([undefined, undefined, undefined]);
		}
	});

	it('refuses an index that is nobody’s', () => {
		expect([2, 0.5, -3].map((viewer) => failureOf(checkMayBeShown({ ...GOES_ON, viewer })).reason)).toEqual(['not_an_actor', 'not_an_actor', 'not_an_actor']);
	});

	it('takes the revealed view once the session is over alone', () => {
		expect(given(checkMayBeShown({ ...GOES_ON, isOver: true, viewer: REVEALED }))).toBeUndefined();
		expect(failureOf(checkMayBeShown({ ...GOES_ON, viewer: REVEALED })).reason).toBe('not_revealed');
	});
});
