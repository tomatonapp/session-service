/** What of a record one actor, or the audience, is shown: their own views, how it ended, and nothing secret. */
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { AUDIENCE, REVEALED } from '../../../shared/actors/actors.ts';
import { seedsOf } from '../../../shared/tomaton/seeds.ts';
import type { SessionViews } from '../../../shared/rules/extracted_checks.ts';
import { type RecordLine, type SceneLine, type SessionRecord, secretLineOf, type StartLine } from '../session_record.ts';
import { checkIsActorOrAudience, checkIsShownOnceOver, readHasRevealedViews, RECORD_REFUSALS, requireActorCount, shownEndingOf, shownViewsOf } from '../shown_session.ts';

/** A view of one viewer (an actor, `AUDIENCE` or `REVEALED`), which `at` tells apart from every other of theirs. */
const viewOf = ({ seenBy, at }: { readonly seenBy: number; readonly at: string }) => ({ seenBy, at });
/** What one action showed: for actor 0, actor 1 and the audience, the moments at which each was shown a view, none for one who was shown nothing. The revealed views are of the audience's moments. */
const shown = ({ actor0, actor1, audience }: { readonly actor0: ReadonlyArray<string>; readonly actor1: ReadonlyArray<string>; readonly audience: ReadonlyArray<string> }): SessionViews => ({
	views: [actor0.map((at) => viewOf({ seenBy: 0, at })), actor1.map((at) => viewOf({ seenBy: 1, at }))],
	audienceViews: audience.map((at) => viewOf({ seenBy: AUDIENCE, at })),
	revealedViews: audience.map((at) => viewOf({ seenBy: REVEALED, at })),
});

const SECRET = secretLineOf(seedsOf({ seed: 7, actorCount: 2 }));
const START: StartLine = { type: 'start', ...shown({ actor0: ['deal', 'start'], actor1: ['start'], audience: ['start'] }) };
/** Actor 1 takes two cards, which everyone sees twice; then actor 0 passes, which is shown to actor 1 alone. */
const FIRST_SCENE: SceneLine = {
	type: 'scene',
	scene: 1,
	actions: [
		{ actorIndex: 1, action: { count: 2 }, ...shown({ actor0: ['first card', 'second card'], actor1: ['first card', 'second card'], audience: ['first card', 'second card'] }) },
		{ actorIndex: 0, action: { count: 0 }, ...shown({ actor0: [], actor1: ['pass'], audience: [] }) },
	],
};
const EMPTY_SCENE: SceneLine = { type: 'scene', scene: 2, actions: [] };
/** Actor 0 takes a card, which actor 1 does not see. */
const LAST_SCENE: SceneLine = { type: 'scene', scene: 3, actions: [{ actorIndex: 0, action: { count: 1 }, ...shown({ actor0: ['last take'], actor1: [], audience: ['last take'] }) }] };
const END: RecordLine = { type: 'end', scenes: 3, result: [0, 1] };
const RECORD: SessionRecord = [START, FIRST_SCENE, EMPTY_SCENE, LAST_SCENE, END, SECRET];

/** Each entry one viewer is shown of the record, as the moments its views were shown at. */
const momentsOf = (actorIndex: number) => shownViewsOf({ record: RECORD, actorIndex }).map(({ views }) => views.map((view) => (view as { at: string }).at));

describe('shownViewsOf', () => {
	it('gives the views of the start, then those each applied action showed, in the order they were applied', () => {
		expect(momentsOf(AUDIENCE)).toEqual([['start'], ['first card', 'second card'], ['last take']]);
	});

	it('gives every view of the start when there are several', () => {
		expect(momentsOf(0)[0]).toEqual(['deal', 'start']);
	});

	it('gives each entry its scene: 0 for the start, and for an action the scene it was applied in', () => {
		expect(shownViewsOf({ record: RECORD, actorIndex: AUDIENCE }).map(({ scene }) => scene)).toEqual([0, 1, 3]);
	});

	it('leaves out an action that showed this one nothing, their own too', () => {
		expect(momentsOf(1)).toEqual([['start'], ['first card', 'second card'], ['pass']]);
		expect(momentsOf(0)).toEqual([['deal', 'start'], ['first card', 'second card'], ['last take']]);
	});

	it.each([0, 1, AUDIENCE, REVEALED])('gives %i their own views only, and no action and no seed', (actorIndex) => {
		const views = shownViewsOf({ record: RECORD, actorIndex });
		expect(new Set(views.flatMap((entry) => entry.views.map((view) => (view as { seenBy: number }).seenBy)))).toEqual(new Set([actorIndex]));
		expect(views.map((entry) => Object.keys(entry))).toEqual(views.map(() => ['scene', 'views']));
		expect(JSON.stringify(views)).not.toMatch(/action|count|Seed/);
	});

	it('gives the entries of every part of a record, put together, as those of the whole', () => {
		const parts: ReadonlyArray<SessionRecord> = [[START], [FIRST_SCENE], [EMPTY_SCENE], [LAST_SCENE, END, SECRET]];
		expect(parts.flatMap((record) => shownViewsOf({ record, actorIndex: 1 }))).toEqual(shownViewsOf({ record: RECORD, actorIndex: 1 }));
	});

	it('gives nothing for lines that show this one nothing', () => {
		expect(shownViewsOf({ record: [EMPTY_SCENE, END], actorIndex: AUDIENCE })).toEqual([]);
		expect(shownViewsOf({ record: [LAST_SCENE], actorIndex: 1 })).toEqual([]);
	});

	it('checks no index: one the session does not have is shown no view', () => {
		expect(shownViewsOf({ record: RECORD, actorIndex: 5 }).flatMap(({ views }) => views)).toEqual([]);
	});
});

describe('shownEndingOf', () => {
	it('gives the result once the lines hold the end', () => {
		expect(shownEndingOf([LAST_SCENE, END, SECRET])).toEqual({ result: [0, 1] });
	});

	it('gives the scene a session failed in once the lines hold the failed, and not why', () => {
		const failed: RecordLine = { type: 'failed', scene: 3, failure: { type: 'tomaton', actorAction: { actorIndex: 0, action: { count: 1 } }, path: 'main.states.start.next', message: 'no such key' } };
		expect(shownEndingOf([LAST_SCENE, failed])).toEqual({ failed: { scene: 3 } });
	});

	it('gives nothing for lines that hold neither', () => {
		expect(shownEndingOf([START, FIRST_SCENE])).toEqual({});
	});
});

describe('requireActorCount', () => {
	it('is the number of lists of views of the start line', () => {
		expect(Effect.runSync(requireActorCount(RECORD))).toBe(2);
	});

	it('refuses a record without its start line', () => {
		expect(Effect.runSync(Effect.flip(requireActorCount([FIRST_SCENE])))).toMatchObject({ _tag: 'RecordRefused', reason: 'no_start' });
	});
});

describe('checkIsActorOrAudience', () => {
	it('takes each actor and the audience', () => {
		expect([0, 1, AUDIENCE].map((actorIndex) => Effect.runSync(checkIsActorOrAudience({ actorCount: 2, actorIndex })))).toEqual([undefined, undefined, undefined]);
	});

	it.each([2, -3, 0.5])('refuses %d, which is neither', (actorIndex) => {
		const { reason, message } = Effect.runSync(Effect.flip(checkIsActorOrAudience({ actorCount: 2, actorIndex })));
		expect({ reason, message }).toEqual({ reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of 2; the audience asks with -1` });
	});

	it('refuses the revealed views, since the session goes on', () => {
		expect(Effect.runSync(Effect.flip(checkIsActorOrAudience({ actorCount: 2, actorIndex: REVEALED })))).toMatchObject({ reason: 'not_revealed', message: 'the revealed views are shown only once the session is over' });
	});

	it('is refused for one of three reasons', () => {
		expect([...RECORD_REFUSALS]).toEqual(['no_start', 'not_an_actor', 'not_revealed']);
	});
});

/** The record of a session whose start has no revealed view, though an action has. */
const RECORD_WITHOUT_REVEALED: SessionRecord = [{ ...START, revealedViews: [] }, FIRST_SCENE, END, SECRET];

describe('readHasRevealedViews', () => {
	it('is said by the start line, whatever the actions have', () => {
		expect([RECORD, RECORD_WITHOUT_REVEALED].map((record) => Effect.runSync(readHasRevealedViews(record)))).toEqual([true, false]);
	});
});

describe('checkIsShownOnceOver', () => {
	it('takes each actor, the audience, and the revealed views of a session that has them', () => {
		expect([0, 1, AUDIENCE, REVEALED].map((actorIndex) => Effect.runSync(checkIsShownOnceOver({ record: RECORD, actorIndex })))).toEqual([undefined, undefined, undefined, undefined]);
	});

	it('refuses the revealed views of a session that has none, and an index that is neither', () => {
		const reasonOf = (actorIndex: number) => Effect.runSync(Effect.flip(checkIsShownOnceOver({ record: RECORD_WITHOUT_REVEALED, actorIndex }))).reason;
		expect([REVEALED, 2, -3].map(reasonOf)).toEqual(['not_revealed', 'not_an_actor', 'not_an_actor']);
	});
});
