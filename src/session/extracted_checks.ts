/**
 * What must hold of what the extractors of `main.json` give, and no check of a
 * file can say. Each check fails as the tomaton, at the extractor, since what
 * it gave cannot be gone on with.
 */
import type { TomatonFailed } from '@tomatonapp/tomaton';
import { Effect } from 'effect';
import { MAX_VIEWS } from './limits.ts';
import { failTomaton } from './session_failure.ts';
import type { SessionViews } from './session_record.ts';

const VIEWS = 'main.extractors.views';
const AUDIENCE_VIEWS = 'main.extractors.audienceViews';
const REVEALED_VIEWS = 'main.extractors.revealedViews';

/** Refuses `list`, given at `path`, unless it has one item for each actor. */
const checkOneForEachActor = ({ list, actorCount, path }: { readonly list: ReadonlyArray<unknown>; readonly actorCount: number; readonly path: string }): Effect.Effect<void, TomatonFailed> =>
	list.length === actorCount ? Effect.void : failTomaton({ path, message: `gives ${list.length} items, and must give one for each of the ${actorCount} actors` });

/** The views of each viewer while the session goes on, with whose they are in words and the extractor that gave them. */
const viewsByViewer = ({ views, audienceViews }: Pick<SessionViews, 'views' | 'audienceViews'>) => [
	...views.map((shown, actorIndex) => ({ viewer: `actor ${actorIndex}`, shown, path: VIEWS })),
	{ viewer: 'the audience', shown: audienceViews, path: AUDIENCE_VIEWS },
];

/** The revealed views, as `viewsByViewer` gives those of a viewer. */
const revealedToAnyone = ({ revealedViews }: SessionViews) => ({ viewer: 'whoever is shown everything', shown: revealedViews, path: REVEALED_VIEWS });

/** Refuses views without a list for each actor, or with more for one viewer, or revealed, than people are to sit through. */
export const checkSessionViews = Effect.fnUntraced(function* ({ sessionViews, actorCount }: { readonly sessionViews: SessionViews; readonly actorCount: number }) {
	yield* checkOneForEachActor({ list: sessionViews.views, actorCount, path: VIEWS });
	const tooMany = [...viewsByViewer(sessionViews), revealedToAnyone(sessionViews)].find(({ shown }) => shown.length > MAX_VIEWS);
	if (tooMany !== undefined) {
		yield* failTomaton({ path: tooMany.path, message: `gives ${tooMany.viewer} ${tooMany.shown.length} views, and one call shows each viewer at most ${MAX_VIEWS}` });
	}
});

/** Refuses a start that shows a viewer nothing: a page would have nothing to draw. One with no revealed view is taken: the session has none. */
export const checkEveryoneIsShown = (sessionViews: SessionViews): Effect.Effect<void, TomatonFailed> => {
	const unshown = viewsByViewer(sessionViews).find(({ shown }) => shown.length === 0);
	return unshown === undefined ? Effect.void : failTomaton({ path: unshown.path, message: `gives ${unshown.viewer} no view at the start, and init.json must push a first one` });
};

/** Refuses the active actors of a session that is not over when they are nobody, for it would stand still, when one is no actor, and when one is named twice. */
export const checkActiveActors = ({ activeActors, actorCount }: { readonly activeActors: ReadonlyArray<number>; readonly actorCount: number }): Effect.Effect<void, TomatonFailed> => {
	const path = 'main.extractors.activeActors';
	if (activeActors.length === 0) {
		return failTomaton({ path, message: 'gives nobody, and the session is not over' });
	}
	const outside = activeActors.find((actorIndex) => actorIndex < 0 || actorIndex >= actorCount);
	if (outside !== undefined) {
		return failTomaton({ path, message: `gives ${outside}, and there is no such actor in a session of ${actorCount}` });
	}
	const repeated = activeActors.find((actorIndex, place) => activeActors.indexOf(actorIndex) !== place);
	return repeated === undefined ? Effect.void : failTomaton({ path, message: `gives actor ${repeated} twice` });
};

/** Refuses a result without one score for each actor. */
export const checkResult = ({ result, actorCount }: { readonly result: ReadonlyArray<number>; readonly actorCount: number }): Effect.Effect<void, TomatonFailed> =>
	checkOneForEachActor({ list: result, actorCount, path: 'main.extractors.result' });
