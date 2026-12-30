/** Who is shown a session that goes tick by tick, each by one view at a time, and what each may be shown. */
import { Effect, Schema } from 'effect';
import { AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';

/** The view of one viewer. */
export interface ViewerView {
	/** The index of an actor, `AUDIENCE`, or `REVEALED`. */
	readonly viewer: number;
	readonly view: unknown;
}

/** What one viewer is shown, with its JSON, which is written once: views are compared and measured by it. */
export interface WrittenView {
	readonly view: unknown;
	readonly json: string;
}

/** Why a viewer is not shown what was asked for them. */
export const VIEWER_REFUSALS = [
	/** The session has no actor of that index. */
	'not_an_actor',
	/** The revealed view was asked for of a session that is not over. */
	'not_revealed',
] as const;

export class ViewerRefused extends Schema.TaggedError<ViewerRefused>()('ViewerRefused', { reason: Schema.Literals(VIEWER_REFUSALS), message: Schema.String }) {}

const refuse = ({ reason, message }: { readonly reason: (typeof VIEWER_REFUSALS)[number]; readonly message: string }) => Effect.fail(new ViewerRefused({ reason, message }));

/** Whether a session of `actorCount` actors has one of `actorIndex`. */
export const isActor = ({ actorIndex, actorCount }: { readonly actorIndex: number; readonly actorCount: number }): boolean => Number.isInteger(actorIndex) && actorIndex >= 0 && actorIndex < actorCount;

/** Refuses a viewer who may not be shown the session as it stands: an index that is no actor's, and `REVEALED` before the session is over. */
export const checkMayBeShown = ({ viewer, actorCount, isOver }: { readonly viewer: number; readonly actorCount: number; readonly isOver: boolean }): Effect.Effect<void, ViewerRefused> => {
	if (viewer === REVEALED) {
		return isOver ? Effect.void : refuse({ reason: 'not_revealed', message: 'the revealed view is shown only once the session is over' });
	}
	return viewer === AUDIENCE || isActor({ actorIndex: viewer, actorCount })
		? Effect.void
		: refuse({ reason: 'not_an_actor', message: `there is no actor ${viewer} in a session of ${actorCount}; the audience asks with ${AUDIENCE}` });
};
