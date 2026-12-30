/** The sequencer of ticks: the start, the actions set, a tick performed, how a session ends, its seconds, and a session resumed. */
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { AUDIENCE, REVEALED } from '../../../shared/actors/actors.ts';
import { MAX_ACTION_BYTES, MAX_FAILURE_MESSAGE_LENGTH } from '../../../shared/rules/limits.ts';
import type { SessionFailure } from '../../../shared/rules/session_failure.ts';
import { jsonSizeOf } from '../../../shared/tomaton/json_size.ts';
import { as, asyncSessionTomatonOf, type AsyncOpenedWith, changedDrift, driftFailingAt, driftShowingTexts, failureOf, given, openingTicks, performTicks, stepBy, type ViewExtractor } from '../../../test/async_sessions.ts';
import { MAX_SECOND_BYTES } from '../async_limits.ts';
import { StoredTickSequencer, TickSequencer } from '../tick_sequencer.ts';

const opened = (openedWith: AsyncOpenedWith = {}): TickSequencer => given(openingTicks(openedWith)).sequencer;

/** `sequencer` stored as JSON and resumed. */
const resumedFrom = ({ sequencer, openedWith = {} }: { readonly sequencer: TickSequencer; readonly openedWith?: AsyncOpenedWith }): TickSequencer =>
	TickSequencer.resume({ sessionTomaton: asyncSessionTomatonOf(openedWith), stored: Schema.decodeUnknownSync(StoredTickSequencer)(JSON.parse(JSON.stringify(sequencer.stored))) });

const TOOK_TOO_LONG: SessionFailure = { type: 'tomaton', path: '', message: 'the tick took too long' };

describe('TickSequencer.open', () => {
	it('stands at 0 ms, and reports a view for each actor and for the audience, and never the revealed one', () => {
		const { sequencer, tickReport } = given(openingTicks({ actorCount: 2 }));
		expect(tickReport).toEqual({
			elapsedMilliseconds: 0,
			changedViews: [
				{ viewer: 0, view: { place: 0, score: 0 } },
				{ viewer: 1, view: { place: 0, score: 0 } },
				{ viewer: AUDIENCE, view: { place: 0, score: -1 } },
			],
			isOver: false,
		});
		expect([sequencer.elapsedMilliseconds, sequencer.sessionMilliseconds, sequencer.isOver]).toEqual([0, 10_000, false]);
	});

	it('fails when the start does', () => {
		const app = changedDrift(({ init }) => init.states.start.assigns.push({ path: as('ctx.position', 'ctx'), value: as('1 / ctx.position', 'ctx') }));
		expect(failureOf(openingTicks({ app }))).toMatchObject({ _tag: 'TomatonFailed', path: 'init.states.start.assigns[2].value' });
	});
});

describe('performTick', () => {
	it('runs the rules with no action too, and counts the time from the ticks', () => {
		const sequencer = opened();
		expect(performTicks({ ticking: sequencer, count: 3 }).map(({ elapsedMilliseconds }) => elapsedMilliseconds)).toEqual([30, 60, 90]);
		expect(sequencer.stored.context).toMatchObject({ position: 3, order: [], untilOver: 9_910 });
	});

	it('applies the last action of an actor alone, and each once', () => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count: 2, sentAt: (tick) => (tick === 0 ? [stepBy(7), stepBy(2)].map((action) => ({ actorIndex: 1, action })) : []) });
		expect(sequencer.stored.context.scores).toEqual([0, 2, 0]);
	});

	it('puts the actions in an order that is drawn, whoever sent first, and that the same seeds give again', () => {
		const ordersOf = ({ seed, senders }: { readonly seed: number; readonly senders: ReadonlyArray<number> }) => {
			const sequencer = opened({ seed });
			return Array.from({ length: 8 }, () => {
				performTicks({ ticking: sequencer, count: 1, sentAt: () => senders.map((actorIndex) => ({ actorIndex, action: stepBy(1) })) });
				return String(sequencer.stored.context.order);
			});
		};
		const orders = ordersOf({ seed: 5, senders: [0, 1, 2] });
		expect(new Set(orders).size).toBeGreaterThan(1);
		expect(ordersOf({ seed: 5, senders: [2, 0, 1] })).toEqual(orders);
		expect(ordersOf({ seed: 6, senders: [0, 1, 2] })).not.toEqual(orders);
	});

	it('reports a view when it differs from the last one its viewer was shown, and says nothing of any other', () => {
		const reports = performTicks({ ticking: opened(), count: 10, sentAt: (tick) => (tick === 4 ? [{ actorIndex: 2, action: stepBy(3) }] : []) });
		expect(reports.map(({ changedViews }) => changedViews.map(({ viewer }) => viewer))).toEqual([[], [], [], [], [2], [], [], [], [], [0, 1, 2, AUDIENCE]]);
		expect(reports[4]?.changedViews).toEqual([{ viewer: 2, view: { place: 0, score: 3 } }]);
	});

	it('is over at the first tick at or past its length, with its result', () => {
		const lastOf = (sessionMilliseconds: number) => performTicks({ ticking: opened({ sessionMilliseconds }), count: 4 }).map(({ elapsedMilliseconds, isOver, result }) => [elapsedMilliseconds, isOver, result]);
		const goingOn = [30, 60, 90].map((elapsedMilliseconds) => [elapsedMilliseconds, false, undefined]);
		expect(lastOf(120)).toEqual([...goingOn, [120, true, [0, 0, 0]]]);
		expect(lastOf(100)).toEqual([...goingOn, [120, true, [0, 0, 0]]]);
	});

	it('is over earlier when `isOver` says so, and refuses a tick and an action after that', () => {
		const sequencer = opened();
		const [report] = performTicks({ ticking: sequencer, count: 1, sentAt: () => [{ actorIndex: 1, action: stepBy(100) }] });
		expect(report).toMatchObject({ elapsedMilliseconds: 30, isOver: true, result: [0, 100, 0] });
		const before = sequencer.stored;
		expect([failureOf(sequencer.performTick()).reason, failureOf(sequencer.submit({ actorIndex: 0, action: stepBy(1) }))]).toMatchObject(['session_over', { reason: 'session_over' }]);
		expect(sequencer.stored).toEqual(before);
	});

	it('ends the session in failure when the rules fail, at the time of the tick, with nothing of it kept, and the report says nothing of why', () => {
		const sequencer = opened({ app: driftFailingAt(3) });
		performTicks({ ticking: sequencer, count: 2 });
		const { context, random, lastViews } = sequencer.stored;
		const [report] = performTicks({ ticking: sequencer, count: 1, sentAt: () => [{ actorIndex: 0, action: stepBy(1) }] });
		expect(report).toEqual({ elapsedMilliseconds: 90, changedViews: [], isOver: true, failed: { elapsedMilliseconds: 90 } });
		expect(sequencer.stored).toMatchObject({ context, random, lastViews, isOver: true, hasFailed: true, result: null });
		expect(sequencer.failure).toMatchObject({ type: 'tomaton', path: 'main.states.start.assigns[5].value' });
	});

	it('ends the session in failure too when the views are not one for each actor', () => {
		const app = changedDrift(({ main }) => Object.assign(main.extractors.views, as('ctx.position == 0 ? actors.map(a, View(0, 0)) : [View(0, 0)]', 'ctx', 'actors', 'View')));
		const sequencer = opened({ app });
		expect(performTicks({ ticking: sequencer, count: 1 })[0]?.failed).toEqual({ elapsedMilliseconds: 30 });
		expect(sequencer.failure).toMatchObject({ path: 'main.extractors.views' });
	});
});

describe('submit', () => {
	it('refuses an actor the session does not have, and what is not an action, and changes nothing', () => {
		const sequencer = opened();
		given(sequencer.submit({ actorIndex: 0, action: stepBy(4) }));
		const refused = [
			{ actorIndex: 3, action: stepBy(1) },
			{ actorIndex: -1, action: stepBy(1) },
			{ actorIndex: 0, action: { step: 'far', note: '' } },
			{ actorIndex: 0, action: stepBy(101) },
			{ actorIndex: 0, action: { step: 1, note: 'x'.repeat(MAX_ACTION_BYTES) } },
		];
		expect(refused.map((actorAction) => failureOf(sequencer.submit(actorAction)))).toMatchObject(['not_an_actor', 'not_an_actor', 'not_an_action', 'not_an_action', 'not_an_action'].map((reason) => ({ _tag: 'Refused', reason })));
		given(sequencer.performTick());
		expect(sequencer.stored.context.scores).toEqual([4, 0, 0]);
	});
});

describe('endSessionInFailure', () => {
	it('ends the session at the time it is at, with its message no longer than a row is to hold', () => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count: 2 });
		expect(given(sequencer.endSessionInFailure({ ...TOOK_TOO_LONG, message: 'x'.repeat(MAX_FAILURE_MESSAGE_LENGTH + 9) }))).toEqual({ elapsedMilliseconds: 60, changedViews: [], isOver: true, failed: { elapsedMilliseconds: 60 } });
		expect(sequencer.failure).toEqual({ ...TOOK_TOO_LONG, message: `${'x'.repeat(MAX_FAILURE_MESSAGE_LENGTH)}…` });
	});

	it('leaves a session that is over as it is', () => {
		const sequencer = opened({ sessionMilliseconds: 30 });
		performTicks({ ticking: sequencer, count: 1 });
		expect(given(sequencer.endSessionInFailure(TOOK_TOO_LONG))).toEqual({ elapsedMilliseconds: 30, changedViews: [], isOver: true, result: [0, 0, 0] });
		expect(sequencer.failure).toBeUndefined();
	});
});

describe('currentViewOf', () => {
	it('gives an actor and the audience what they were last shown, whether or not it changed at the last tick', () => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count: 11, sentAt: (tick) => (tick === 0 ? [{ actorIndex: 1, action: stepBy(3) }] : []) });
		expect([1, AUDIENCE].map((viewer) => given(sequencer.currentViewOf(viewer)))).toEqual([
			{ place: 1, score: 3 },
			{ place: 1, score: -1 },
		]);
	});

	it('gives the revealed view once the session is over alone', () => {
		const sequencer = opened({ sessionMilliseconds: 60 });
		given(sequencer.performTick());
		expect(failureOf(sequencer.currentViewOf(REVEALED)).reason).toBe('not_revealed');
		given(sequencer.performTick());
		expect(given(sequencer.currentViewOf(REVEALED))).toMatchObject({ place: 2 });
	});
});

describe('finishedSeconds', () => {
	it('has a second once its last tick is performed, until it is released', () => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count: 32 });
		expect(sequencer.finishedSeconds).toEqual([]);
		given(sequencer.performTick());
		expect(sequencer.finishedSeconds.map(({ second }) => second)).toEqual([0]);
		sequencer.releaseFinishedSeconds();
		performTicks({ ticking: sequencer, count: 33 });
		expect(sequencer.finishedSeconds.map(({ second }) => second)).toEqual([1]);
	});

	it('has, for each viewer, the view of the first tick, changed or not, and then only those that changed', () => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count: 66 });
		const linesOf = ({ second, viewer }: { readonly second: number; readonly viewer: number }) => sequencer.finishedSeconds[second]?.linesByViewer.get(viewer)?.lines ?? [];
		const audienceView = (place: number) => ({ place, score: -1 });
		expect(linesOf({ second: 0, viewer: AUDIENCE })).toEqual([0, 300, 600, 900].map((elapsedMilliseconds, place) => ({ elapsedMilliseconds, view: audienceView(place) })));
		expect(linesOf({ second: 1, viewer: AUDIENCE })).toEqual([1_020, 1_200, 1_500, 1_800].map((elapsedMilliseconds, index) => ({ elapsedMilliseconds, view: audienceView(3 + index) })));
		expect([0, 1].map((second) => linesOf({ second, viewer: REVEALED }).length)).toEqual([34, 33]);
	});

	it('has the second a session ends in, by its end or in failure, and none when it fails right after one was finished', () => {
		const ended = opened({ sessionMilliseconds: 1_050 });
		performTicks({ ticking: ended, count: 35 });
		const failed = opened({ app: driftFailingAt(5) });
		performTicks({ ticking: failed, count: 5 });
		const failedAtOnce = opened({ app: driftFailingAt(34) });
		performTicks({ ticking: failedAtOnce, count: 34 });
		expect([ended, failed, failedAtOnce].map(({ finishedSeconds }) => finishedSeconds.map(({ second }) => second))).toEqual([[0, 1], [0], [0]]);
		expect(failed.finishedSeconds[0]?.linesByViewer.get(REVEALED)?.lines).toHaveLength(5);
	});
});

describe('the size of a second', () => {
	/** The line of a viewer of `driftShowingTexts` who is shown `text`. */
	const lineOf = ({ elapsedMilliseconds, text }: { readonly elapsedMilliseconds: number; readonly text: string }) => ({ elapsedMilliseconds, view: { place: 0, score: 0, text } });
	/** A text that takes a second of `linesBefore` and one line more, at `elapsedMilliseconds`, to `bytes`. */
	const textFilling = ({ linesBefore, elapsedMilliseconds, bytes }: { readonly linesBefore: ReadonlyArray<unknown>; readonly elapsedMilliseconds: number; readonly bytes: number }): string =>
		'x'.repeat(bytes - jsonSizeOf([...linesBefore, lineOf({ elapsedMilliseconds, text: '' })]));
	/** `count` texts of which those at `positions` have 60,000 bytes, so that two fit in a second and three do not, and the others none. */
	const textsLargeAt = ({ count, positions }: { readonly count: number; readonly positions: ReadonlyArray<number> }) => Array.from({ length: count }, (_, position) => (positions.includes(position) ? String(position % 10).repeat(60_000) : ''));

	const VIEWERS: ReadonlyArray<readonly [ViewExtractor, number]> = [
		['views', 1],
		['audienceView', AUDIENCE],
		['revealedView', REVEALED],
	];

	it.each(VIEWERS)('may be the largest, and one byte more ends the session, with the tick before kept: `%s`', (extractor, viewer) => {
		const first = 'é'.repeat(30_000);
		const linesBefore = [lineOf({ elapsedMilliseconds: 0, text: first })];
		const textsOf = (bytes: number) => [first, textFilling({ linesBefore, elapsedMilliseconds: 30, bytes })];
		const [fitting, tooLarge] = [MAX_SECOND_BYTES, MAX_SECOND_BYTES + 1].map((bytes) => opened({ app: driftShowingTexts({ extractor, texts: textsOf(bytes) }) })) as [TickSequencer, TickSequencer];
		performTicks({ ticking: fitting, count: 33 });
		const { lines, bytes } = fitting.finishedSeconds[0]?.linesByViewer.get(viewer) ?? {};
		expect([lines?.length, bytes, jsonSizeOf(lines)]).toEqual([2, MAX_SECOND_BYTES, MAX_SECOND_BYTES]);

		const { context, random, lastViews } = tooLarge.stored;
		expect(performTicks({ ticking: tooLarge, count: 1 })).toEqual([{ elapsedMilliseconds: 30, changedViews: [], isOver: true, failed: { elapsedMilliseconds: 30 } }]);
		expect(tooLarge.stored).toMatchObject({ context, random, lastViews, hasFailed: true });
		expect(tooLarge.failure).toMatchObject({ type: 'tomaton', path: `main.extractors.${extractor}`, message: expect.stringContaining('in second 0, from 0 ms on, take 150001 bytes') });
		expect(tooLarge.finishedSeconds.map(({ linesByViewer }) => linesByViewer.get(viewer)?.lines)).toEqual([linesBefore]);
	});

	it.each(VIEWERS)('opens no session when the start alone is over it: `%s`', (extractor) => {
		const openingWith = (bytes: number) => openingTicks({ app: driftShowingTexts({ extractor, texts: [textFilling({ linesBefore: [], elapsedMilliseconds: 0, bytes })] }) });
		expect(given(openingWith(MAX_SECOND_BYTES)).tickReport.isOver).toBe(false);
		expect(failureOf(openingWith(MAX_SECOND_BYTES + 1))).toMatchObject({ _tag: 'TomatonFailed', path: `main.extractors.${extractor}` });
	});

	it('is that of one line for a large view that does not change', () => {
		const sequencer = opened({ app: driftShowingTexts({ extractor: 'audienceView', texts: ['x'.repeat(140_000)] }) });
		performTicks({ ticking: sequencer, count: 100 });
		expect(sequencer.finishedSeconds.map(({ linesByViewer }) => linesByViewer.get(AUDIENCE)?.lines.length)).toEqual([1, 1, 1]);
	});

	it('is counted from nothing in each second, the last and shorter one too', () => {
		const inEachSecond = [0, 1, 34, 35, 67, 68];
		const ended = opened({ app: driftShowingTexts({ extractor: 'audienceView', texts: textsLargeAt({ count: 71, positions: inEachSecond }) }), sessionMilliseconds: 2_100 });
		expect(performTicks({ ticking: ended, count: 70 }).at(-1)).toMatchObject({ elapsedMilliseconds: 2_100, isOver: true, result: [0, 0, 0] });
		const failed = opened({ app: driftShowingTexts({ extractor: 'audienceView', texts: textsLargeAt({ count: 71, positions: [...inEachSecond, 70] }) }), sessionMilliseconds: 2_100 });
		expect(performTicks({ ticking: failed, count: 70 }).at(-1)).toMatchObject({ elapsedMilliseconds: 2_100, isOver: true, failed: { elapsedMilliseconds: 2_100 } });
		expect([ended, failed].map(({ result, finishedSeconds }) => [result, finishedSeconds.map(({ second }) => second)])).toEqual([
			[[0, 0, 0], [0, 1, 2]],
			[undefined, [0, 1, 2]],
		]);
	});

	it('counts the line a session resumed in its first second was stored with', () => {
		const openedWith = { app: driftShowingTexts({ extractor: 'audienceView', texts: textsLargeAt({ count: 3, positions: [0, 1, 2] }) }) };
		const resumed = resumedFrom({ sequencer: opened(openedWith), openedWith });
		expect(performTicks({ ticking: resumed, count: 2 }).map(({ failed }) => failed)).toEqual([undefined, { elapsedMilliseconds: 60 }]);
	});
});

describe('TickSequencer.resume', () => {
	const sentAt = (tick: number) => [0, 1, 2].filter((actorIndex) => (tick + actorIndex) % 7 === 0).map((actorIndex) => ({ actorIndex, action: stepBy(1) }));

	it.each([
		['the start', 0],
		['the end of a second', 33],
	])('goes on from %s as the session that was not stopped does', (_, count) => {
		const sequencer = opened();
		performTicks({ ticking: sequencer, count, sentAt });
		sequencer.releaseFinishedSeconds();
		const resumed = resumedFrom({ sequencer });
		expect(performTicks({ ticking: resumed, count: 40, sentAt })).toEqual(performTicks({ ticking: sequencer, count: 40, sentAt }));
		expect(resumed.stored).toEqual(sequencer.stored);
		expect(resumed.finishedSeconds).toEqual(sequencer.finishedSeconds);
	});

	it('gives a session that is over as it ended', () => {
		const ended = opened({ sessionMilliseconds: 30 });
		performTicks({ ticking: ended, count: 1 });
		const failed = opened();
		given(failed.endSessionInFailure(TOOK_TOO_LONG));
		const [resumedEnded, resumedFailed] = [ended, failed].map((sequencer) => resumedFrom({ sequencer }));
		expect([resumedEnded?.result, resumedFailed?.failure]).toEqual([[0, 0, 0], TOOK_TOO_LONG]);
		expect([resumedEnded, resumedFailed].map((sequencer) => [sequencer?.isOver, sequencer?.finishedSeconds])).toEqual([
			[true, []],
			[true, []],
		]);
		expect(given((resumedEnded as TickSequencer).currentViewOf(REVEALED))).toMatchObject({ place: 1 });
	});
});
