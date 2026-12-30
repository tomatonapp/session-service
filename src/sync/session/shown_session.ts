/**
 * A recorded session as one actor, or the audience, may be shown it, or
 * revealed once it is over: what is cut from a record so that it can be
 * handed to them as it is.
 *
 * Only that one's views are in it: no seed, no other actor's view, and no
 * action, not even their own, because an action can say what the views hide
 * (a vote, before it is revealed). What a tomaton shows of an action is in the
 * views after it.
 */
import { Effect, Schema } from 'effect';
import { AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import type { SessionViews } from '../../shared/rules/extracted_checks.ts';
import type { AppliedAction, EndLine, FailedLine, RecordLine, SceneLine, SessionRecord, StartLine } from './session_record.ts';

/** Why a record cannot be shown as was asked. */
export const RECORD_REFUSALS = [
	/** The record has no `start` line, which every record starts with: it is not a whole record. */
	'no_start',
	/** The record was to be shown as an actor it does not have. */
	'not_an_actor',
	/** The revealed views were asked for of a session that is not over, or that has none. */
	'not_revealed',
] as const;

export class RecordRefused extends Schema.TaggedError<RecordRefused>()('RecordRefused', { reason: Schema.Literals(RECORD_REFUSALS), message: Schema.String }) {}

const refuse = ({ reason, message }: { readonly reason: (typeof RECORD_REFUSALS)[number]; readonly message: string }) => Effect.fail(new RecordRefused({ reason, message }));

/** One entry of a shown session: the views of the start, or of one action the tomaton applied, and in which scene. */
export interface ShownViews {
	/** The scene the views are of: the one the action was applied in, counted from 1, or 0 for the views the session started with. */
	readonly scene: number;
	/** The views shown, in order: one or several. */
	readonly views: ReadonlyArray<unknown>;
}

/** How a session ended, as anyone may be told it. */
interface ShownEnding {
	/** The result, one whole number for each actor. Not there when the record has no `end`. */
	readonly result?: ReadonlyArray<number>;
	/** That the session failed, which ended it without a result, and the scene it stopped in, counted from 1. Not there when the record has no `failed`. Why it failed is not given: it names places in the app's JSON. */
	readonly failed?: { readonly scene: number };
}

/** The `start` line of a record. Fails when there is none. */
const requireStart = (record: SessionRecord): Effect.Effect<StartLine, RecordRefused> => {
	const line = record.find((candidate): candidate is StartLine => candidate.type === 'start');
	return line === undefined ? refuse({ reason: 'no_start', message: 'the record has no "start" line: every record starts with one' }) : Effect.succeed(line);
};

/** The number of actors of a recorded session, from its `start` line, which has a list of views for each actor. Fails when there is none. */
export const requireActorCount = (record: SessionRecord) => requireStart(record).pipe(Effect.map(({ views }) => views.length));

/** Whether a recorded session has revealed views, which its `start` line says by having some. Fails when there is none. */
export const readHasRevealedViews = (record: SessionRecord) => requireStart(record).pipe(Effect.map(({ revealedViews }) => revealedViews.length > 0));

/** Checks that `actorIndex` is an actor of a session of `actorCount` actors, or `AUDIENCE`: whom a session that goes on may be shown to, so `REVEALED` is refused. */
export const checkIsActorOrAudience = ({ actorCount, actorIndex }: { readonly actorCount: number; readonly actorIndex: number }) => {
	if (actorIndex === REVEALED) {
		return refuse({ reason: 'not_revealed', message: 'the revealed views are shown only once the session is over' });
	}
	return actorIndex === AUDIENCE || (Number.isInteger(actorIndex) && actorIndex >= 0 && actorIndex < actorCount)
		? Effect.void
		: refuse({ reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of ${actorCount}; the audience asks with ${AUDIENCE}` });
};

/** Checks that `actorIndex` is `REVEALED` where the session of `record`, which is over, has revealed views, or an actor of it, or `AUDIENCE`. */
export const checkIsShownOnceOver = Effect.fnUntraced(function* ({ record, actorIndex }: { readonly record: SessionRecord; readonly actorIndex: number }) {
	if (actorIndex !== REVEALED) {
		return yield* checkIsActorOrAudience({ actorCount: yield* requireActorCount(record), actorIndex });
	}
	if (!(yield* readHasRevealedViews(record))) {
		return yield* refuse({ reason: 'not_revealed', message: 'this session has no revealed views: its app gives none' });
	}
});

/** What one actor, or the audience, was shown of what everyone was shown: their own views, or the audience's; for `REVEALED`, the revealed views. */
const viewsSeenBy = ({ sessionViews, actorIndex }: { readonly sessionViews: SessionViews; readonly actorIndex: number }): ReadonlyArray<unknown> => {
	switch (actorIndex) {
		case AUDIENCE:
			return sessionViews.audienceViews;
		case REVEALED:
			return sessionViews.revealedViews;
		default:
			return sessionViews.views[actorIndex] ?? [];
	}
};

/** The views a session started with, as one actor or the audience is shown them, of scene 0: from the `start` line. */
const startingViewsOf = ({ start, actorIndex }: { readonly start: StartLine; readonly actorIndex: number }): ReadonlyArray<ShownViews> => [{ scene: 0, views: viewsSeenBy({ sessionViews: start, actorIndex }) }];

/** The views one action of a scene that was performed showed one actor or the audience. None when it showed them nothing, their own action included. */
const viewsOfAppliedAction = ({ scene, appliedAction, actorIndex }: { readonly scene: number; readonly appliedAction: AppliedAction; readonly actorIndex: number }): ReadonlyArray<ShownViews> => {
	const seen = viewsSeenBy({ sessionViews: appliedAction, actorIndex });
	return seen.length === 0 ? [] : [{ scene, views: seen }];
};

/** The views each action of a scene that was performed showed one actor or the audience. */
const viewsOfScene = ({ scene, actorIndex }: { readonly scene: SceneLine; readonly actorIndex: number }): ReadonlyArray<ShownViews> =>
	scene.actions.flatMap((appliedAction) => viewsOfAppliedAction({ scene: scene.scene, appliedAction, actorIndex }));

/** The entries one line of a record gives one actor or the audience: the start's views, the views of a scene's actions, and nothing for any other line. */
const viewsOfLine = ({ line, actorIndex }: { readonly line: RecordLine; readonly actorIndex: number }): ReadonlyArray<ShownViews> => {
	switch (line.type) {
		case 'start':
			return startingViewsOf({ start: line, actorIndex });
		case 'scene':
			return viewsOfScene({ scene: line, actorIndex });
		default:
			return [];
	}
};

/**
 * The entries of `record` that one actor, or the audience
 * (`AUDIENCE`), is shown, in order. `record` is any lines of a record, the
 * whole of it or the lines one action added, so a room can tell an actor
 * what is new without reading the record again. Whether `actorIndex` is an
 * actor of the session, or may be shown the revealed views, is not checked: an
 * index the session does not have is shown no view.
 */
export const shownViewsOf = ({ record, actorIndex }: { readonly record: SessionRecord; readonly actorIndex: number }): ReadonlyArray<ShownViews> =>
	record.flatMap((line) => viewsOfLine({ line, actorIndex }));

/** How the session ended, when the record has its `end`. */
const resultOf = (record: SessionRecord): Pick<ShownEnding, 'result'> => {
	const end = record.find((line): line is EndLine => line.type === 'end');
	return end === undefined ? {} : { result: end.result };
};

/** That the session failed, and the scene it stopped in, when the record has its `failed`: why is not given. */
const failedOf = (record: SessionRecord): Pick<ShownEnding, 'failed'> => {
	const failed = record.find((line): line is FailedLine => line.type === 'failed');
	return failed === undefined ? {} : { failed: { scene: failed.scene } };
};

/** How the session ended, as anyone may be told it, from `record`, any lines of a record: `result` once they hold the `end`, `failed` (the scene it stopped in, and not why) once they hold the `failed`, and neither before. */
export const shownEndingOf = (record: SessionRecord): ShownEnding => ({ ...resultOf(record), ...failedOf(record) });
