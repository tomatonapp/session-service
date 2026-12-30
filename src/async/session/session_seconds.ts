/**
 * What each viewer was shown in one second of the session's time, which is
 * how much is kept together, so that a session is shown again from any second
 * of it. Second `n` holds the ticks from `n` times 1,000 milliseconds up to,
 * and not, `n + 1` times.
 */
import type { TomatonFailed } from '@tomatonapp/tomaton';
import { Effect } from 'effect';
import { AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import { failTomaton } from '../../shared/rules/session_failure.ts';
import { writtenJsonSizeOf } from '../../shared/tomaton/json_size.ts';
import { MAX_SECOND_BYTES, SECOND_MILLISECONDS, TICK_MILLISECONDS } from './async_limits.ts';
import type { WrittenView } from './viewers.ts';

/** The view a viewer was shown at a tick. */
export interface SecondLine {
	readonly elapsedMilliseconds: number;
	readonly view: unknown;
}

/** What one viewer was shown in one second. */
export interface ViewerLines {
	/** In order. The first is of the second's first tick, whether or not the view changed at it, so that a second is read without the one before it. */
	readonly lines: ReadonlyArray<SecondLine>;
	/** The size of the JSON of `lines`, in bytes, counted as they are added, since writing them all again at each tick would cost. */
	readonly bytes: number;
}

/** The lines of one second for each viewer, by viewer. */
export type LinesByViewer = ReadonlyMap<number, ViewerLines>;

/** A second that no more ticks come to. */
export interface FinishedSecond {
	/** From 0. */
	readonly second: number;
	readonly linesByViewer: LinesByViewer;
}

/** The second that a tick at `elapsedMilliseconds` is in, from 0. */
export const secondOf = (elapsedMilliseconds: number): number => Math.floor(elapsedMilliseconds / SECOND_MILLISECONDS);

/** Whether the tick after the one at `elapsedMilliseconds` is in another second. */
export const isLastTickOfSecond = (elapsedMilliseconds: number): boolean => secondOf(elapsedMilliseconds + TICK_MILLISECONDS) !== secondOf(elapsedMilliseconds);

/** No line yet: the JSON of an empty list. */
const NO_LINES: ViewerLines = { lines: [], bytes: '[]'.length };

/** The size of the JSON of a line, in bytes, of a view whose JSON is `json`. */
const lineSizeOf = ({ elapsedMilliseconds, json }: { readonly elapsedMilliseconds: number; readonly json: string }): number =>
	`{"elapsedMilliseconds":${elapsedMilliseconds},"view":}`.length + writtenJsonSizeOf(json);

/** `viewerLines` with a line added, for `writtenView` at `elapsedMilliseconds`. */
const withLine = ({ viewerLines: { lines, bytes }, elapsedMilliseconds, writtenView: { view, json } }: { readonly viewerLines: ViewerLines; readonly elapsedMilliseconds: number; readonly writtenView: WrittenView }): ViewerLines => ({
	lines: [...lines, { elapsedMilliseconds, view }],
	bytes: bytes + (lines.length === 0 ? 0 : ','.length) + lineSizeOf({ elapsedMilliseconds, json }),
});

/** The lines of a second with those of a tick added: one for each viewer of `writtenViews`, who are all of them, that has none in the second yet or is among `changedViewers`. */
export const withTick = ({
	linesByViewer,
	elapsedMilliseconds,
	writtenViews,
	changedViewers,
}: {
	readonly linesByViewer: LinesByViewer;
	readonly elapsedMilliseconds: number;
	readonly writtenViews: ReadonlyMap<number, WrittenView>;
	readonly changedViewers: ReadonlySet<number>;
}): LinesByViewer =>
	new Map(
		[...writtenViews].map(([viewer, writtenView]) => {
			const viewerLines = linesByViewer.get(viewer) ?? NO_LINES;
			return [viewer, viewerLines.lines.length === 0 || changedViewers.has(viewer) ? withLine({ viewerLines, elapsedMilliseconds, writtenView }) : viewerLines];
		}),
	);

/** What a message calls the views of `viewer`, and the extractor that gives them. */
const namedViewsOf = (viewer: number): { readonly words: string; readonly path: string } => {
	if (viewer === AUDIENCE) {
		return { words: 'the views of the audience', path: 'main.extractors.audienceView' };
	}
	return viewer === REVEALED ? { words: 'the revealed views', path: 'main.extractors.revealedView' } : { words: `the views of actor ${viewer}`, path: 'main.extractors.views' };
};

/** Refuses the lines of the second `elapsedMilliseconds` is in when those of one viewer are larger than a second may be, as a mistake of the extractor that gave the views. */
export const checkSecondSize = ({ linesByViewer, elapsedMilliseconds }: { readonly linesByViewer: LinesByViewer; readonly elapsedMilliseconds: number }): Effect.Effect<void, TomatonFailed> => {
	const tooLarge = [...linesByViewer].find(([, { bytes }]) => bytes > MAX_SECOND_BYTES);
	if (tooLarge === undefined) {
		return Effect.void;
	}
	const [viewer, { bytes }] = tooLarge;
	const { words, path } = namedViewsOf(viewer);
	const second = secondOf(elapsedMilliseconds);
	return failTomaton({ path, message: `${words} in second ${second}, from ${second * SECOND_MILLISECONDS} ms on, take ${bytes} bytes as JSON, and one second of one viewer takes at most ${MAX_SECOND_BYTES}` });
};
