/** A tomaton with what it draws from, proceeded from one state to the next. */
import type { CelObject } from '@tomatonapp/tomaton';
import { seedRandom } from '@tomatonapp/tomaton-app';
import { pickUp, take, type TestApp } from '@tomatonapp/tomaton-app/test';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { invalidTomatonOf, makeSeededTomaton, proceedSeeded, StoredTomatonState, type TomatonState } from '../seeded_tomaton.ts';
import { changedPickUp, DOUBLES_DECK, drawsWhoIsNext, failureOf, given, goesRound } from '../../../test/sessions.ts';

const CONTEXT: CelObject = { ...pickUp().initialContext, hands: [[], []], scores: [0, 0] };
const START: TomatonState = { context: CONTEXT, random: seedRandom([4]) };

/** The Effect that has the rules of `app` take an action of actor 0, from `state`. */
const proceeding = ({ app = pickUp(), state = START, count = 1, maxContextBytes = 100_000 }: { readonly app?: TestApp; readonly state?: TomatonState; readonly count?: number; readonly maxContextBytes?: number }) =>
	proceedSeeded({ seeded: given(makeSeededTomaton(app.main)), state, input: { actors: [0, 1], actorIndex: 0, action: take(count) }, maxContextBytes });

describe('makeSeededTomaton', () => {
	it.each([{ schemaVersion: 1 }, {}, 'x', null, 3])('fails with `InvalidTomaton` for %j, which is no tomaton at all', (stored) => {
		expect(failureOf(makeSeededTomaton(stored))._tag).toBe('InvalidTomaton');
	});
});

describe('invalidTomatonOf', () => {
	it('says what was thrown', () => {
		expect([invalidTomatonOf(new Error('no')).mistakes, invalidTomatonOf('no').mistakes]).toEqual([[{ path: '', message: 'no' }], [{ path: '', message: 'no' }]]);
	});
});

describe('proceedSeeded', () => {
	it('gives the state after, and leaves the one it was given', () => {
		const before = structuredClone(START);
		const after = given(proceeding({}));
		expect([after.context.actionCount, after.random]).toEqual([1, START.random]);
		expect(START).toEqual(before);
	});

	it('draws from the state it is given and no other: the same call draws the same again, whatever was drawn between', () => {
		const seeded = given(makeSeededTomaton(changedPickUp(drawsWhoIsNext).main));
		const proceedFrom = (state: TomatonState) => given(proceedSeeded({ seeded, state, input: { actors: [0, 1], actorIndex: 0, action: take(0) }, maxContextBytes: 100_000 }));
		const first = proceedFrom(START);
		expect(first.random).not.toEqual(START.random);
		expect(proceedFrom(first).random).not.toEqual(first.random);
		expect(proceedFrom(START)).toEqual(first);
	});

	it('fails for rules that go round without end', () => {
		expect(failureOf(proceeding({ app: goesRound([]) }))).toMatchObject({ _tag: 'TomatonFailed', path: 'states', message: expect.stringContaining('10000') });
	});

	it('fails for a context that grows past the limit while the rules run', () => {
		expect(failureOf(proceeding({ app: goesRound([DOUBLES_DECK]) }))).toMatchObject({ _tag: 'TomatonFailed', path: 'states.around.assigns[0]', message: 'the context is larger than 100000 bytes' });
	});

	it('holds a context to the bytes of its JSON, and not to its characters', () => {
		const state = { ...START, context: { ...CONTEXT, deck: [{ rank: 1, suit: 'あ'.repeat(2_000) }] } };
		expect(given(proceeding({ state, count: 0, maxContextBytes: 7_000 })).context.actionCount).toBe(1);
		expect(failureOf(proceeding({ state, count: 0, maxContextBytes: 5_000 }))).toMatchObject({ path: 'context', message: 'the context is larger than 5000 bytes' });
	});
});

describe('StoredTomatonState', () => {
	it('reads a state back from its JSON', () => {
		const state = given(proceeding({}));
		expect(Schema.decodeUnknownSync(StoredTomatonState)(JSON.parse(JSON.stringify(state)))).toEqual(state);
		expect(Schema.is(StoredTomatonState)({ context: {} })).toBe(false);
	});
});
