/** The front door of one async session: what each call gives, refuses and writes, and that a session resumed goes on as one never stopped. */
import { Effect, References } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import type { SessionDatabase } from '../../shared/database/session_tables.ts';
import type { SessionFailure } from '../../shared/rules/session_failure.ts';
import { seedsOf } from '../../shared/tomaton/seeds.ts';
import { as, changedDrift, drift, driftFailingAt, driftShowingTexts, emptyDatabase, failureOf, given, openingIn, performTicks, proceedAmongAgents, startedAsyncSession, stepBy } from '../../test/async_sessions.ts';
import { AsyncSessionService } from '../async_session_service.ts';
import { asyncSecond, asyncSessionStanding, asyncSessionStart } from '../async_tables.ts';

const TOOK_TOO_LONG: SessionFailure = { type: 'tomaton', path: '', message: 'the tick took too long' };

const startRowsOf = (database: SessionDatabase) => database.select().from(asyncSessionStart).all();
const standingOf = (database: SessionDatabase) => database.select().from(asyncSessionStanding).get();
/** Each second kept, as its viewer and its number. */
const secondsKeptIn = (database: SessionDatabase) => database.select({ viewer: asyncSecond.viewer, second: asyncSecond.second }).from(asyncSecond).all();
/** The rows of second `second` of a session of three actors. */
const rowsOfSecond = (second: number) => [REVEALED, AUDIENCE, 0, 1, 2].map((viewer) => ({ viewer, second }));
/** `rows`, in the order of their viewers and seconds. */
const inOrder = (rows: ReturnType<typeof secondsKeptIn>) => [...rows].sort((left, right) => left.second - right.second || left.viewer - right.viewer);

describe('AsyncSessionService.open', () => {
	it('writes how the session was started and where it stands, and gives the report of the start', async () => {
		const { database, tickReport } = await startedAsyncSession();
		expect(startRowsOf(database)).toEqual([{ id: 1, main: drift().main, actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 3 }), sessionMilliseconds: 10_000 }]);
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 0, isOver: false, hasFailed: false, context: { position: 0, untilOver: 10_000 }, result: null, failure: null });
		expect(secondsKeptIn(database)).toEqual([]);
		expect([tickReport.elapsedMilliseconds, tickReport.changedViews.map(({ viewer }) => viewer), tickReport.isOver]).toEqual([0, [0, 1, 2, AUDIENCE], false]);
	});

	it('is refused where a session was started, and for seeds without one for each actor', async () => {
		const { database } = await startedAsyncSession();
		expect(failureOf(openingIn({ database }))).toMatchObject({ _tag: 'ServiceRefused', reason: 'has_session' });
		const opening = AsyncSessionService.open({ database: await emptyDatabase(), app: drift(), config: {}, actorCount: 3, seeds: seedsOf({ seed: 5, actorCount: 2 }), sessionMilliseconds: 10_000 });
		expect(failureOf(opening)).toMatchObject({ _tag: 'ServiceRefused', reason: 'seeds_do_not_match' });
	});

	it('writes nothing when the start fails', async () => {
		const database = await emptyDatabase();
		const app = changedDrift(({ main }) => Object.assign(main.extractors.views, as('[View(0, 0)]', 'View')));
		expect(failureOf(openingIn({ database, app }))).toMatchObject({ _tag: 'TomatonFailed', path: 'main.extractors.views' });
		expect([given(AsyncSessionService.canResume(database)), standingOf(database)]).toEqual([false, undefined]);
	});
});

describe('performTick', () => {
	it('writes nothing until the last tick of a second, and then where the session stands and a row for each viewer', async () => {
		const { database, service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 32, sentAt: (tick) => (tick === 3 ? [{ actorIndex: 0, action: stepBy(2) }] : []) });
		expect([standingOf(database)?.elapsedMilliseconds, secondsKeptIn(database)]).toEqual([0, []]);
		performTicks({ ticking: service, count: 1 });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 990, context: { position: 33, scores: [2, 0, 0] } });
		expect(inOrder(secondsKeptIn(database))).toEqual(rowsOfSecond(0));
		performTicks({ ticking: service, count: 34 });
		expect(standingOf(database)?.elapsedMilliseconds).toBe(1_980);
		expect(inOrder(secondsKeptIn(database))).toEqual([...rowsOfSecond(0), ...rowsOfSecond(1)]);
	});

	it('writes the end, with the second it is in', async () => {
		const { database, service } = await startedAsyncSession({ sessionMilliseconds: 1_100 });
		const reports = performTicks({ ticking: service, count: 37 });
		expect(reports.at(-1)).toMatchObject({ elapsedMilliseconds: 1_110, isOver: true, result: [0, 0, 0] });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 1_110, isOver: true, hasFailed: false, result: [0, 0, 0], failure: null });
		expect(inOrder(secondsKeptIn(database))).toEqual([...rowsOfSecond(0), ...rowsOfSecond(1)]);
		expect(failureOf(service.performTick())).toMatchObject({ _tag: 'Refused', reason: 'session_over' });
	});

	it('writes a failure of the rules, which the report and the standing say nothing of', async () => {
		const { database, service } = await startedAsyncSession({ app: driftFailingAt(4) });
		const report = performTicks({ ticking: service, count: 4 }).at(-1);
		expect(report).toEqual({ elapsedMilliseconds: 120, changedViews: [], isOver: true, failed: { elapsedMilliseconds: 120 } });
		expect(given(service.readStanding())).toEqual({ elapsedMilliseconds: 120, sessionMilliseconds: 10_000, isOver: true });
		expect(given(service.readFailure())).toMatchObject({ type: 'tomaton', path: 'main.states.start.assigns[5].value' });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 120, isOver: true, hasFailed: true, result: null, failure: given(service.readFailure()) });
		expect(inOrder(secondsKeptIn(database))).toEqual(rowsOfSecond(0));
	});

	it('ends the session where a viewer would be shown too much in one second, and writes no row that large', async () => {
		const { database, service } = await startedAsyncSession({ app: driftShowingTexts({ extractor: 'views', texts: ['a', 'b', 'c'].map((letter) => letter.repeat(60_000)) }) });
		expect(performTicks({ ticking: service, count: 2 }).map(({ failed }) => failed)).toEqual([undefined, { elapsedMilliseconds: 60 }]);
		expect(given(service.readFailure())).toMatchObject({ type: 'tomaton', path: 'main.extractors.views' });
		expect(given(service.readSeconds({ viewer: 1, from: 0, count: 1 })).map(({ lines }) => lines.map(({ elapsedMilliseconds }) => elapsedMilliseconds))).toEqual([[0, 30]]);
	});

	it('writes the standing and the second in one transaction, and the second is written later when that one was rolled back', async () => {
		const { database, service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 32 });
		const writing = vi.spyOn(database, 'insert').mockImplementationOnce(database.insert.bind(database)).mockImplementationOnce(() => {
			throw new Error('the disk is full');
		});
		expect(() => given(service.performTick())).toThrow('the disk is full');
		writing.mockRestore();
		expect([standingOf(database)?.elapsedMilliseconds, secondsKeptIn(database)]).toEqual([0, []]);
		performTicks({ ticking: service, count: 33 });
		expect(standingOf(database)?.elapsedMilliseconds).toBe(1_980);
		expect(inOrder(secondsKeptIn(database))).toEqual([...rowsOfSecond(0), ...rowsOfSecond(1)]);
	});
});

describe('submit', () => {
	it('writes nothing, and refuses what is not one of the session', async () => {
		const { database, service } = await startedAsyncSession();
		const before = standingOf(database);
		given(service.submit({ actorIndex: 0, action: stepBy(1) }));
		expect(failureOf(service.submit({ actorIndex: 9, action: stepBy(1) }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_actor' });
		expect(failureOf(service.submit({ actorIndex: 0, action: {} }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action' });
		expect(standingOf(database)).toEqual(before);
	});
});

describe('endSessionInFailure', () => {
	it('ends the session, and writes it with the second it was in', async () => {
		const { database, service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 5 });
		expect(given(service.endSessionInFailure(TOOK_TOO_LONG))).toEqual({ elapsedMilliseconds: 150, changedViews: [], isOver: true, failed: { elapsedMilliseconds: 150 } });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 150, isOver: true, hasFailed: true, failure: TOOK_TOO_LONG });
		expect(inOrder(secondsKeptIn(database))).toEqual(rowsOfSecond(0));
	});

	it('leaves a session that is over as it is', async () => {
		const { database, service } = await startedAsyncSession({ sessionMilliseconds: 60 });
		performTicks({ ticking: service, count: 2 });
		const before = [standingOf(database), secondsKeptIn(database)];
		expect(given(service.endSessionInFailure(TOOK_TOO_LONG)).result).toEqual([0, 0, 0]);
		expect([standingOf(database), secondsKeptIn(database)]).toEqual(before);
	});

	it('ends a session whose tick its keeper stopped, past its time, as if that tick had not begun', async () => {
		const { database, service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 2 });
		const stopped = service.performTick().pipe(
			Effect.timeoutOrElse({ duration: 0, orElse: () => Effect.succeed('stopped') }),
			Effect.provideService(References.MaxOpsBeforeYield, 4),
		);
		expect(await Effect.runPromise(stopped)).toBe('stopped');
		expect(given(service.endSessionInFailure(TOOK_TOO_LONG))).toMatchObject({ elapsedMilliseconds: 60, failed: { elapsedMilliseconds: 60 } });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 60, context: { position: 2 }, failure: TOOK_TOO_LONG });
	});
});

describe('AsyncSessionService.resume and canResume', () => {
	const sentAt = (tick: number) => [0, 1, 2].filter((actorIndex) => (tick + actorIndex) % 5 === 0).map((actorIndex) => ({ actorIndex, action: stepBy(1) }));

	it('goes on from the last second kept, with the views and the seconds of a session never stopped', async () => {
		const whole = await startedAsyncSession();
		const wholeReports = performTicks({ ticking: whole.service, count: 70, sentAt });
		const { database, service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 40, sentAt });
		const resumed = given(AsyncSessionService.resume(database));
		expect(given(resumed.readStanding())).toEqual({ elapsedMilliseconds: 990, sessionMilliseconds: 10_000, isOver: false });
		expect(performTicks({ ticking: resumed, count: 37, sentAt: (tick) => sentAt(tick + 33) })).toEqual(wholeReports.slice(33));
		const keptOf = (one: AsyncSessionService) => [0, AUDIENCE].map((viewer) => given(one.readSeconds({ viewer, from: 0, count: 9 })));
		expect(keptOf(resumed)).toEqual(keptOf(whole.service));
		expect(standingOf(database)).toEqual(standingOf(whole.database));
	});

	it('begins again from 0 ms when it was stopped in its first second, and loses the ticks and the actions after what was saved', async () => {
		const { database, service, tickReport } = await startedAsyncSession();
		performTicks({ ticking: service, count: 20, sentAt });
		given(service.submit({ actorIndex: 0, action: stepBy(9) }));
		const resumed = given(AsyncSessionService.resume(database));
		expect(tickReport.changedViews.map(({ viewer }) => given(resumed.readCurrentView(viewer)))).toEqual(tickReport.changedViews.map(({ view }) => view));
		performTicks({ ticking: resumed, count: 33 });
		expect(standingOf(database)).toMatchObject({ elapsedMilliseconds: 990, context: { scores: [0, 0, 0] } });
		expect(given(resumed.readSeconds({ viewer: 0, from: 0, count: 1 }))[0]?.lines[0]).toEqual({ elapsedMilliseconds: 0, view: { place: 0, score: 0 } });
	});

	it('gives a session that failed with why it did', async () => {
		const { database, service } = await startedAsyncSession();
		given(service.endSessionInFailure(TOOK_TOO_LONG));
		expect(given(given(AsyncSessionService.resume(database)).readFailure())).toEqual(TOOK_TOO_LONG);
	});

	it('is refused where no async session was started, and fails for a row that is not what is kept there', async () => {
		const empty = await emptyDatabase();
		expect([given(AsyncSessionService.canResume(empty)), failureOf(AsyncSessionService.resume(empty))]).toMatchObject([false, { _tag: 'ServiceRefused', reason: 'no_session' }]);
		const { database } = await startedAsyncSession();
		database.update(asyncSessionStanding).set({ orderRandom: 'nonsense' }).run();
		expect(given(AsyncSessionService.canResume(database))).toBe(true);
		expect(failureOf(AsyncSessionService.resume(database))).toMatchObject({ _tag: 'UnfitStoredSession', table: 'async_session_standing' });
		database.delete(asyncSessionStanding).run();
		expect(failureOf(AsyncSessionService.resume(database))).toMatchObject({ _tag: 'UnfitStoredSession', table: 'async_session_standing' });
	});
});

describe('readCurrentView, readSeconds and readSeeds', () => {
	it('give an actor and the audience what is theirs, by the kept second', async () => {
		const { service } = await startedAsyncSession();
		performTicks({ ticking: service, count: 80, sentAt: (tick) => (tick === 70 ? [{ actorIndex: 2, action: stepBy(6) }] : []) });
		expect([2, AUDIENCE].map((viewer) => given(service.readCurrentView(viewer)))).toEqual([
			{ place: 8, score: 6 },
			{ place: 8, score: -1 },
		]);
		const secondsOf = ({ from, count }: { readonly from: number; readonly count: number }) => given(service.readSeconds({ viewer: AUDIENCE, from, count })).map(({ second }) => second);
		expect([secondsOf({ from: 0, count: 5 }), secondsOf({ from: 1, count: 1 }), secondsOf({ from: 2, count: 5 })]).toEqual([[0, 1], [1], []]);
		expect(given(service.readSeconds({ viewer: AUDIENCE, from: 1, count: 1 }))[0]?.lines[0]).toEqual({ elapsedMilliseconds: 1_020, view: { place: 3, score: -1 } });
	});

	it('refuse an index that is nobody’s, and the revealed view until the session is over', async () => {
		const { service } = await startedAsyncSession({ sessionMilliseconds: 90 });
		const refusalsOf = (viewer: number) => [failureOf(service.readCurrentView(viewer)), failureOf(service.readSeconds({ viewer, from: 0, count: 1 }))].map((failure) => failure.reason);
		expect([refusalsOf(3), refusalsOf(REVEALED)]).toEqual([
			['not_an_actor', 'not_an_actor'],
			['not_revealed', 'not_revealed'],
		]);
		performTicks({ ticking: service, count: 3 });
		expect(given(service.readCurrentView(REVEALED))).toMatchObject({ place: 3 });
		expect(given(service.readSeconds({ viewer: REVEALED, from: 0, count: 1 }))[0]?.lines.map(({ view }) => (view as { readonly place: number }).place)).toEqual([0, 1, 2, 3]);
	});

	it('gives the seeds it was opened with', async () => {
		expect(given((await startedAsyncSession({ seed: 8 })).service.readSeeds())).toEqual(seedsOf({ seed: 8, actorCount: 3 }));
	});
});

describe('a whole session among agents, with no clock', () => {
	it('gives the same reports and the same result from the same seeds, and others from others', async () => {
		const [first, again, other] = [await proceedAmongAgents({ actorCount: 4, seed: 1 }), await proceedAmongAgents({ actorCount: 4, seed: 1 }), await proceedAmongAgents({ actorCount: 4, seed: 2 })];
		expect(first).toHaveLength(335);
		expect(first?.at(-1)).toMatchObject({ elapsedMilliseconds: 10_020, isOver: true, result: expect.arrayContaining([expect.any(Number)]) });
		expect(again).toEqual(first);
		expect(other?.at(-1)?.result).not.toEqual(first?.at(-1)?.result);
	});
});
