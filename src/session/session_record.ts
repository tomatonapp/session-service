/**
 * The record of a session: enough to play it back, scene by scene, without
 * running the tomaton again.
 *
 * A record holds every actor's views, so it says together what no single
 * actor may know: it stays on the server like a session's context. It holds no
 * seed while its session goes on, since a seed gives away every draw still
 * to come.
 */
import type { ActorAction } from './actors.ts';
import type { Seeds } from './seeds.ts';
import type { SessionFailure } from './session_failure.ts';

/** What everyone was shown by one action, or by the start, as the app pushed it. */
export interface SessionViews {
	/** For each actor, in actor order, the views that actor was shown. An actor may be shown their own only. */
	readonly views: ReadonlyArray<ReadonlyArray<unknown>>;
	/** The views the audience was shown. Anyone may be shown them. */
	readonly audienceViews: ReadonlyArray<unknown>;
	/** The views with everything in them, whatever is hidden from whom. Nobody may be shown them until the session is over. */
	readonly revealedViews: ReadonlyArray<unknown>;
}

/** The `start` line: the session has started, with what everyone is shown before the first scene, one view each or several. */
export interface StartLine extends SessionViews {
	readonly type: 'start';
}

/** An action the tomaton applied, as a `scene` line holds it: with the actor who sent it, and the views it showed everyone. */
export interface AppliedAction extends ActorAction, SessionViews {}

/** A `scene` line: a scene was performed. One in which nothing was applied, since the rules failed on its first action, is there all the same. */
export interface SceneLine {
	readonly type: 'scene';
	/** The scene that was performed, counted from 1: the one its actions were submitted for. */
	readonly scene: number;
	/** The actions the tomaton applied, in the order it applied them. */
	readonly actions: ReadonlyArray<AppliedAction>;
}

/** The `end` line: the session is over. */
export interface EndLine {
	readonly type: 'end';
	/** How many scenes were performed. */
	readonly scenes: number;
	/** How the session ended: one score for each actor, a whole number, in actor order; a higher score is better. */
	readonly result: ReadonlyArray<number>;
}

/** The `failed` line: the session failed, and is over without a result. When the rules failed while a scene was performed, that `scene` is before it, with the actions the tomaton applied before the one they failed on. */
export interface FailedLine {
	readonly type: 'failed';
	/** The scene the session stopped in, counted from 1: the one being performed when the rules failed, or the one the session was at. */
	readonly scene: number;
	/** Why the session failed. It says where in the app's JSON, so it stays on the server. */
	readonly failure: SessionFailure;
}

/** One line of a record: one thing that happened in the session, with the views it showed, or, once it is over, its `secret`. */
export type RecordLine = ({ readonly type: 'secret' } & Seeds) | StartLine | SceneLine | EndLine | FailedLine;

/**
 * A session as it went: its lines, in the order things happened, so a reader
 * goes from the top and can stop anywhere. First `start`, then a `scene` for
 * each scene performed, and `end`, or `failed` for a session that failed; and
 * last, once the session is over, `secret`. A session still going on has none
 * of the last three.
 */
export type SessionRecord = ReadonlyArray<RecordLine>;

/** The last line of the record of a session that is over: every seed of the session, which nobody may be shown, not after the session either. Whoever keeps the session adds it after the `end` line, or the `failed` line, and never before the session is over. */
export const secretLineOf = (seeds: Seeds): RecordLine => ({ type: 'secret', ...seeds });

/** A record as JSON Lines: each line as JSON on a line of its own, in order. */
export const toJsonLines = (record: SessionRecord): string => record.map((line) => `${JSON.stringify(line)}\n`).join('');
