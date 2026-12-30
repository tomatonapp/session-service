/** The seconds of a session, and the lines of one. */
import { describe, expect, it } from 'vitest';
import { AUDIENCE, REVEALED } from '../../../shared/actors/actors.ts';
import { jsonSizeOf } from '../../../shared/tomaton/json_size.ts';
import { failureOf, given } from '../../../test/async_sessions.ts';
import { MAX_SECOND_BYTES } from '../async_limits.ts';
import { checkSecondSize, isLastTickOfSecond, type LinesByViewer, secondOf, withTick } from '../session_seconds.ts';

describe('secondOf and isLastTickOfSecond', () => {
	it('has the ticks from a whole second up to, and not, the next', () => {
		expect([0, 30, 990, 1_020, 1_980, 2_010, 2_970, 3_000].map(secondOf)).toEqual([0, 0, 0, 1, 1, 2, 2, 3]);
	});

	it('has one last tick in each second', () => {
		const ticks = Array.from({ length: 134 }, (_, tick) => tick * 30);
		expect(ticks.filter(isLastTickOfSecond)).toEqual([990, 1_980, 2_970, 3_990]);
	});
});

describe('withTick', () => {
	/** The lines of a second after a tick at which viewers 0 and -1 are shown `view`. */
	const after = ({ linesByViewer, elapsedMilliseconds, view, changed = [] }: { readonly linesByViewer: LinesByViewer; readonly elapsedMilliseconds: number; readonly view: string; readonly changed?: ReadonlyArray<number> }) =>
		withTick({ linesByViewer, elapsedMilliseconds, writtenViews: new Map([0, -1].map((viewer) => [viewer, { view, json: JSON.stringify(view) }])), changedViewers: new Set(changed) });

	/** The lines alone of each viewer. */
	const linesOf = (linesByViewer: LinesByViewer) => [...linesByViewer].map(([viewer, { lines }]) => [viewer, lines]);

	it('gives everyone a line at the first tick, changed or not, and then only whoever is shown another view', () => {
		const first = after({ linesByViewer: new Map(), elapsedMilliseconds: 1_020, view: 'a' });
		const second = after({ linesByViewer: first, elapsedMilliseconds: 1_050, view: 'b', changed: [-1] });
		expect(linesOf(first)).toEqual([
			[0, [{ elapsedMilliseconds: 1_020, view: 'a' }]],
			[-1, [{ elapsedMilliseconds: 1_020, view: 'a' }]],
		]);
		expect(linesOf(second)).toEqual([
			[0, [{ elapsedMilliseconds: 1_020, view: 'a' }]],
			[
				-1,
				[
					{ elapsedMilliseconds: 1_020, view: 'a' },
					{ elapsedMilliseconds: 1_050, view: 'b' },
				],
			],
		]);
	});

	it('counts the bytes of the JSON of the lines, of characters of more than one byte too', () => {
		let linesByViewer: LinesByViewer = new Map();
		for (const [tick, view] of ['', 'é', '取る', '🐑 "\n\u2028', '\ud800'].entries()) {
			linesByViewer = after({ linesByViewer, elapsedMilliseconds: 960 + tick * 30, view, changed: [-1] });
			for (const { lines, bytes } of linesByViewer.values()) {
				expect(bytes).toBe(jsonSizeOf(lines));
			}
		}
		expect([...linesByViewer.values()].map(({ lines }) => lines.length)).toEqual([1, 5]);
	});
});

describe('checkSecondSize', () => {
	/** The lines of a second in which each viewer was shown `bytes` of them. */
	const ofBytes = (bytesByViewer: ReadonlyArray<readonly [viewer: number, bytes: number]>): LinesByViewer => new Map(bytesByViewer.map(([viewer, bytes]) => [viewer, { lines: [], bytes }]));

	it('takes a second of the largest size for every viewer, each by itself', () => {
		expect(given(checkSecondSize({ linesByViewer: ofBytes([0, 1, AUDIENCE, REVEALED].map((viewer) => [viewer, MAX_SECOND_BYTES])), elapsedMilliseconds: 990 }))).toBeUndefined();
	});

	it.each([
		[1, 'main.extractors.views', 'the views of actor 1'],
		[AUDIENCE, 'main.extractors.audienceView', 'the views of the audience'],
		[REVEALED, 'main.extractors.revealedView', 'the revealed views'],
	])('refuses one byte more for viewer %i at %s, saying whose views they are, in which second, and the limit', (viewer, path, words) => {
		expect(failureOf(checkSecondSize({ linesByViewer: ofBytes([[0, 10], [viewer, MAX_SECOND_BYTES + 1]]), elapsedMilliseconds: 3_030 }))).toMatchObject({
			_tag: 'TomatonFailed',
			path,
			message: `${words} in second 3, from 3000 ms on, take 150001 bytes as JSON, and one second of one viewer takes at most 150000`,
		});
	});
});
