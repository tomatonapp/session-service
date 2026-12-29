/**
 * A session as one actor, or the audience, is shown it while it goes
 * on: their views, and what that actor is shown and may do now; and a
 * session that is over, shown so from its whole record alone.
 *
 * It is worked out from a sequencer and lines of its record, and the whole
 * record is with whoever keeps the session, so it is not in `session/`.
 * Nothing here reads a database.
 */
import { Effect } from 'effect';
import type { ActionSequencer } from './session/action_sequencer.ts';
import { AUDIENCE, type TomatonAction } from './session/actors.ts';
import type { SessionRecord } from './session/session_record.ts';
import { checkIsActorOrAudience, requireActorCount, type ShownViews, shownEndingOf, shownViewsOf } from './session/shown_session.ts';

/** A session as one actor, or the audience, is shown it while it goes on: their entries of the lines it was made from, and how the session stands now. It holds only what that actor may see. */
export interface LiveSession {
	/** Whose views these are: the index of an actor, or `AUDIENCE` (-1) for someone who is not taking part. */
	readonly actorIndex: number;
	/** That actor's entries of the lines of the record it was made from, in order: every entry so far when made from the whole record, and the entries one call added when made from its lines. */
	readonly views: ReadonlyArray<ShownViews>;
	/** The scene the session is at, counted from 1: an action that actor sends now is submitted for it. Once the session is over, one more than the scenes performed. */
	readonly scene: number;
	/** Whether that actor is active now. Never for the audience, and never once the session is over. */
	readonly isActive: boolean;
	/** What that actor chooses the action from, whether or not they are active now. None for the audience, and none once the session failed. */
	readonly info?: unknown;
	/** The action that actor submitted for the scene, once they have. Never for the audience. */
	readonly submittedAction?: TomatonAction;
	/** The index of each actor the scene still waits for, in actor order: each who is active and has not submitted, an agent's included. */
	readonly awaitedActors: ReadonlyArray<number>;
	/** How the session ended, one whole number for each actor, once the lines it was made from hold the `end`. */
	readonly result?: ReadonlyArray<number>;
	/** That the session failed, which ended it without a result, and the scene it stopped in, once the lines it was made from hold the `failed`. Why it failed is not given. */
	readonly failed?: { readonly scene: number };
}

/** The action the actor at `actorIndex` submitted for the scene, when they have. Nothing for the audience. */
const submittedOf = ({ sequencer, actorIndex }: { readonly sequencer: ActionSequencer; readonly actorIndex: number }): Pick<LiveSession, 'submittedAction'> => {
	const action = sequencer.submittedActions.get(actorIndex);
	return action === undefined ? {} : { submittedAction: action };
};

/** Whether the actor at `actorIndex` is active now, and their info. No info for the audience, nor once the session failed, when nobody is given anything more. */
const standingOfActor = Effect.fnUntraced(function* ({ sequencer, actorIndex }: { readonly sequencer: ActionSequencer; readonly actorIndex: number }) {
	if (actorIndex === AUDIENCE || sequencer.hasFailed) {
		return { isActive: false };
	}
	const { isActive, info } = yield* sequencer.actorStateOf(actorIndex);
	return { isActive, info };
});

/**
 * The session `sequencer` holds as `actorIndex` is shown it now: an actor's
 * index, an agent's included, or `AUDIENCE` for someone who is not taking
 * part. The views, the result and `failed` are those of `record`, the
 * whole record so far or the lines one call added, and everything else is
 * how the session stands now. Refuses an index the session does not have, as
 * `RecordRefused` `not_an_actor`.
 */
export const liveSessionOf = Effect.fn('liveSessionOf')(function* ({
	sequencer,
	record,
	actorIndex,
}: {
	readonly sequencer: ActionSequencer;
	readonly record: SessionRecord;
	readonly actorIndex: number;
}) {
	yield* checkIsActorOrAudience({ actorCount: sequencer.actorCount, actorIndex });
	const liveSession: LiveSession = {
		actorIndex,
		views: shownViewsOf({ record, actorIndex }),
		scene: sequencer.scene,
		...(yield* standingOfActor({ sequencer, actorIndex })),
		...submittedOf({ sequencer, actorIndex }),
		awaitedActors: sequencer.actorsYetToSubmit,
		...shownEndingOf(record),
	};
	return liveSession;
});

/** How many scenes were performed in the session of `record`: its `scene` lines. */
const scenesPerformedOf = (record: SessionRecord): number => record.filter((line) => line.type === 'scene').length;

/**
 * The session of `record`, the whole record of a session that is over, as
 * `actorIndex` is shown it, with no sequencer: an actor's index, an agent's
 * included, or `AUDIENCE`. Every view of theirs, the result or `failed`, the
 * scene one more than the scenes performed, nobody active or awaited, and no
 * info. Refuses an index the session does not have, and a record without its
 * `start` line, as `RecordRefused`.
 */
export const liveSessionOfFinishedRecord = Effect.fn('liveSessionOfFinishedRecord')(function* ({ record, actorIndex }: { readonly record: SessionRecord; readonly actorIndex: number }) {
	yield* checkIsActorOrAudience({ actorCount: yield* requireActorCount(record), actorIndex });
	const liveSession: LiveSession = {
		actorIndex,
		views: shownViewsOf({ record, actorIndex }),
		scene: scenesPerformedOf(record) + 1,
		isActive: false,
		awaitedActors: [],
		...shownEndingOf(record),
	};
	return liveSession;
});
