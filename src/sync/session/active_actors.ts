/** Who is active in a state of a session, which the actors of a scene are, and what must hold of it. */
import type { TomatonFailed } from '@tomatonapp/tomaton';
import { Effect } from 'effect';
import { failTomaton } from '../../shared/rules/session_failure.ts';
import { extractIn, inputOf, type InState } from '../../shared/rules/session_tomaton.ts';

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

/** Whether the session is over in a state, and who is active in it, in actor order: nobody once it is over. */
export const readWhoIsActive = Effect.fnUntraced(function* ({ sessionTomaton, state }: InState) {
	const extracted = yield* extractIn({ sessionTomaton, state, input: inputOf({ sessionTomaton }), extractors: ['isOver', 'activeActors'] });
	if (extracted.isOver === true) {
		return { isOver: true, activeActors: [] };
	}
	const activeActors = extracted.activeActors as ReadonlyArray<number>;
	yield* checkActiveActors({ activeActors, actorCount: sessionTomaton.actorCount });
	return { isOver: false, activeActors: [...activeActors].sort((left, right) => left - right) };
});
