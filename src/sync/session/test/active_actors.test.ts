/** Who is active in a state: as the rules give it, in actor order, and nobody once the session is over. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import { pickUp, type TestApp } from '@tomatonapp/tomaton-app/test';
import { describe, expect, it } from 'vitest';
import { prepareState } from '../../../shared/rules/session_tomaton.ts';
import { as, changedPickUp, failureOf, given, pickUpExtracting, sessionTomatonOf } from '../../../test/sessions.ts';
import { checkActiveActors, readWhoIsActive } from '../active_actors.ts';

/** The tomaton of a session of `app` among three actors, and its first state. */
const startedOf = ({ app = pickUp() }: { readonly app?: TestApp } = {}) => ({
	sessionTomaton: sessionTomatonOf({ app, actorCount: 3 }),
	state: given(prepareState({ init: app.init, initialContext: app.initialContext, config: app.defaultConfig, actorCount: 3, random: seedRandom([7]) })),
});

describe('checkActiveActors', () => {
	it('takes any of the actors, in any order', () => {
		expect(given(checkActiveActors({ activeActors: [2, 0], actorCount: 3 }))).toBeUndefined();
	});

	it.each([
		{ activeActors: [], message: 'gives nobody, and the session is not over' },
		{ activeActors: [0, 3], message: 'gives 3, and there is no such actor in a session of 3' },
		{ activeActors: [-1], message: 'gives -1, and there is no such actor in a session of 3' },
		{ activeActors: [1, 0, 1], message: 'gives actor 1 twice' },
	])('fails for $activeActors', ({ activeActors, message }) => {
		expect(failureOf(checkActiveActors({ activeActors, actorCount: 3 }))).toMatchObject({ path: 'main.extractors.activeActors', message });
	});
});

describe('readWhoIsActive', () => {
	it('gives who is active, in actor order', () => {
		const app = pickUpExtracting({ name: 'activeActors', expression: '[2, 0]', scope: [] });
		expect([given(readWhoIsActive(startedOf())), given(readWhoIsActive(startedOf({ app })))]).toEqual([
			{ isOver: false, activeActors: [0] },
			{ isOver: false, activeActors: [0, 2] },
		]);
	});

	it('gives nobody once it is over, whoever the rules name', () => {
		const app = changedPickUp(({ main }) => {
			Object.assign(main.extractors.activeActors, as('actors', 'actors'));
			Object.assign(main.extractors.isOver, as('true'));
		});
		expect(given(readWhoIsActive(startedOf({ app })))).toEqual({ isOver: true, activeActors: [] });
	});

	it.each(['[]', '[3]', '[-1]', '[1, 1]'])('fails for %s while it is not over', (expression) => {
		expect(failureOf(readWhoIsActive(startedOf({ app: pickUpExtracting({ name: 'activeActors', expression, scope: [] }) }))).path).toBe('main.extractors.activeActors');
	});
});
