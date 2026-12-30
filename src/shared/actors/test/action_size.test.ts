/** The size of an action. */
import { describe, expect, it } from 'vitest';
import { isActionTooLarge } from '../action_size.ts';
import { MAX_ACTION_BYTES } from '../../rules/limits.ts';

/** The most characters of one byte that `{"note":""}` holds. */
const ROOM = MAX_ACTION_BYTES - '{"note":""}'.length;

describe('isActionTooLarge', () => {
	it('is not for one of just as many bytes as an action may have, and is for one more', () => {
		expect([isActionTooLarge({ note: 'x'.repeat(ROOM) }), isActionTooLarge({ note: 'x'.repeat(ROOM + 1) })]).toEqual([false, true]);
	});

	it('counts the bytes of the JSON and not its characters', () => {
		expect(isActionTooLarge({ note: 'あ'.repeat(ROOM / 2) })).toBe(true);
	});

	it('takes any JSON, since whether it is an action is not known yet', () => {
		expect([null, undefined, 3, 'x', [1]].map(isActionTooLarge)).toEqual([false, false, false, false, false]);
	});
});
