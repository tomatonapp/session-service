/** The rules of a session, run: its start, an action, who is active, the result, and what one actor is given. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import { type Draft, guess, ownNumber, PASS, pickUp, take, type TestApp } from '@tomatonapp/tomaton-app/test';
import { describe, expect, it } from 'vitest';
import { MAX_ACTION_BYTES, MAX_SESSION_CONTEXT_BYTES } from '../limits.ts';
import type { TomatonState } from '../seeded_tomaton.ts';
import { applyAction, checkAction, makeSessionTomaton, prepareState, readInfo, readResult, readStartViews, readWhoIsActive } from '../session_tomaton.ts';
import { as, changed, changedPickUp, drawsWhoIsNext, failsOnThree, failureOf, given, pickUpExtracting, sessionTomatonOf } from './sessions.ts';

/** The Effect that prepares the first state of a session of `app`. */
const preparing = ({ app, actorCount = 3 }: { readonly app: TestApp; readonly actorCount?: number }) => prepareState({ init: app.init, initialContext: app.initialContext, actorCount, random: seedRandom([7]) });

/** The tomaton of a session of `app`, and its first state. */
const startedOf = ({ app = pickUp(), actorCount = 3 }: { readonly app?: TestApp; readonly actorCount?: number } = {}) => ({ sessionTomaton: sessionTomatonOf({ app, actorCount }), state: given(preparing({ app, actorCount })) });

/** Pick Up with a limit on the cards an action names. */
const countOf = (limits: { readonly minimum?: number; readonly maximum?: number }): TestApp => changedPickUp(({ main }) => (main.$defs.Action.properties.count = { type: 'integer', ...limits }));

/** Pick Up whose actions hold a note of any length. */
const withNote = (): TestApp =>
	changedPickUp(({ main }) => {
		main.$defs.Action.properties.note = { type: 'string' };
		main.$defs.Action.required.push('note');
	});

describe('makeSessionTomaton', () => {
	it.each([{ schemaVersion: 1 }, {}, null, 'x'])('fails with `InvalidTomaton` for %j', (main) => {
		expect(failureOf(makeSessionTomaton({ main, actorCount: 2 }))._tag).toBe('InvalidTomaton');
	});

	it('has an empty action within the limits of the type', () => {
		expect([{}, { minimum: 1 }, { maximum: -1 }].map((limits) => sessionTomatonOf({ app: countOf(limits), actorCount: 2 }).emptyAction)).toEqual([take(0), take(1), take(-1)]);
	});
});

describe('prepareState', () => {
	it('has init prepare the initial context, drawing from the random state it is given', () => {
		const { state } = startedOf();
		expect((state.context.deck as ReadonlyArray<{ rank: number }>).map(({ rank }) => rank).sort()).toEqual([1, 2, 3, 4, 5, 6]);
		expect(state.context).toMatchObject({ hands: [[], [], []], scores: [0, 0, 0] });
		expect(state.random).not.toEqual(seedRandom([7]));
		expect(startedOf().state).toEqual(state);
	});

	it('says that a failure is in init.json', () => {
		const app = changedPickUp(({ init }) => (init.states.start.assigns[0].value = as('[ctx.deck[9]]', 'ctx')));
		expect(failureOf(preparing({ app }))).toMatchObject({ _tag: 'TomatonFailed', path: 'init.states.start.assigns[0].value' });
	});

	it('fails for a context larger than one row is to hold', () => {
		const app = changedPickUp(({ initialContext }) => (initialContext.deck = [{ rank: 1, suit: 'x'.repeat(MAX_SESSION_CONTEXT_BYTES) }]));
		expect(failureOf(preparing({ app }))).toMatchObject({ path: 'init.context' });
	});
});

describe('readStartViews', () => {
	it('gives everyone the views init pushed', () => {
		const view = { currentActorIndex: 0, deckSize: 6, hands: [[], [], []] };
		expect(given(readStartViews(startedOf()))).toEqual({ views: [[view], [view], [view]], audienceViews: [view], revealedViews: [] });
	});

	it('gives the revealed views of an app that has some, with everything in them', () => {
		const { views, audienceViews, revealedViews } = given(readStartViews(startedOf({ app: ownNumber() })));
		const dealt = views.map(([view]) => (view as { readonly myNumber: number }).myNumber);
		expect([...dealt].sort()).toEqual([1, 2, 3]);
		expect([audienceViews, revealedViews]).toEqual([[{ guessCount: 0, myNumber: 0, numbers: [] }], [{ guessCount: 0, myNumber: 0, numbers: dealt }]]);
	});

	it('is given an input about nobody, and an empty action within its limits', () => {
		const { main } = pickUpExtracting({ name: 'audienceViews', expression: '[View(actorIndex, action.count, [])]', scope: ['View', 'actorIndex', 'action'] });
		main.$defs.Action = countOf({ minimum: 1 }).main.$defs.Action;
		expect(given(readStartViews(startedOf({ app: { ...pickUp(), main } }))).audienceViews).toEqual([{ currentActorIndex: -1, deckSize: 1, hands: [] }]);
	});

	it('fails when someone is shown nothing', () => {
		const forActors = pickUpExtracting({ name: 'views', expression: 'actors.map(a, a == 1 ? [] : ctx.views)', scope: ['actors', 'ctx'] });
		const forAudience = pickUpExtracting({ name: 'audienceViews', expression: '[]', scope: [] });
		expect([forActors, forAudience].map((app) => failureOf(readStartViews(startedOf({ app }))).path)).toEqual(['main.extractors.views', 'main.extractors.audienceViews']);
	});
});

describe('applyAction', () => {
	it('gives the state after the action, and every view it showed, as the app pushed them', () => {
		const started = startedOf();
		const { state, sessionViews } = given(applyAction({ ...started, actorAction: { actorIndex: 0, action: take(2) } }));
		expect([state.context.currentActorIndex, (state.context.deck as ReadonlyArray<unknown>).length]).toEqual([1, 4]);
		expect(sessionViews.views.map((views) => views.length)).toEqual([3, 3, 3]);
		expect(sessionViews.audienceViews).toEqual(state.context.views);
	});

	it('keeps a view that is equal to the one before it', () => {
		const app = pickUpExtracting({ name: 'audienceViews', expression: 'ctx.views + ctx.views', scope: ['ctx'] });
		const { sessionViews } = given(applyAction({ ...startedOf({ app }), actorAction: { actorIndex: 0, action: PASS } }));
		expect(sessionViews.audienceViews).toHaveLength(2);
		expect(sessionViews.audienceViews[0]).toEqual(sessionViews.audienceViews[1]);
	});

	it('extracts the views with the very input of the action', () => {
		const app = pickUpExtracting({ name: 'audienceViews', expression: '[View(actorIndex, action.count, actors.map(a, []))]', scope: ['View', 'actors', 'actorIndex', 'action'] });
		const { sessionViews } = given(applyAction({ ...startedOf({ app }), actorAction: { actorIndex: 2, action: take(3) } }));
		expect(sessionViews.audienceViews).toEqual([{ currentActorIndex: 2, deckSize: 3, hands: [[], [], []] }]);
	});

	it('says that a failure is in main.json', () => {
		expect(failureOf(applyAction({ ...startedOf({ app: changedPickUp(failsOnThree) }), actorAction: { actorIndex: 0, action: take(3) } }))).toMatchObject({ path: 'main.states.start.assigns[3].value' });
	});

	it('fails for views without a list for each actor, and for more than people are to sit through', () => {
		const pathWith = (extracting: Parameters<typeof pickUpExtracting>[0]) => failureOf(applyAction({ ...startedOf({ app: pickUpExtracting(extracting) }), actorAction: { actorIndex: 0, action: PASS } })).path;
		const numbers = JSON.stringify(Array.from({ length: 21 }, (_, number) => number));
		expect(pathWith({ name: 'views', expression: '[ctx.views]', scope: ['ctx'] })).toBe('main.extractors.views');
		expect(pathWith({ name: 'audienceViews', expression: `${numbers}.map(n, ctx.views[0])`, scope: ['ctx'] })).toBe('main.extractors.audienceViews');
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

describe('readResult', () => {
	it('gives a score for each actor, and fails when there is not one for each', () => {
		expect(given(readResult(startedOf()))).toEqual([0, 0, 0]);
		expect(failureOf(readResult(startedOf({ app: pickUpExtracting({ name: 'result', expression: '[1]', scope: [] }) }))).path).toBe('main.extractors.result');
	});
});

describe('readInfo', () => {
	it('gives an actor their own info, and not what another alone may know', () => {
		const started = startedOf({ app: ownNumber() });
		const numbers = started.state.context.numbers as ReadonlyArray<number>;
		expect([0, 1, 2].map((actorIndex) => given(readInfo({ ...started, actorIndex })))).toEqual(numbers.map((myNumber) => ({ guessCount: 0, myNumber })));
		expect([...numbers].sort()).toEqual([1, 2, 3]);
	});

	it('is given no action but the empty one', () => {
		const app = pickUpExtracting({ name: 'info', expression: 'Info(false, action.count, actorIndex)', scope: ['Info', 'action', 'actorIndex'] });
		expect(given(readInfo({ ...startedOf({ app }), actorIndex: 2 }))).toEqual({ isCurrentActor: false, deckSize: 0, myScore: 2 });
	});
});

describe('checkAction', () => {
	const checking = ({ app, action }: { readonly app?: TestApp; readonly action: Draft }) => checkAction({ ...startedOf({ ...(app === undefined ? {} : { app }) }), actorAction: { actorIndex: 0, action } });

	it('takes an action of the type, also one the rules do nothing with', () => {
		expect([given(checking({ action: take(3) })), given(checking({ action: take(-99) }))]).toEqual([undefined, undefined]);
	});

	it.each([{}, { count: '1' }, { count: 1.5 }, { count: null }, { count: 1, more: 1 }, [], 'x', 3, null, undefined, guess(1)])('refuses %j, which is not of the type', (action) => {
		expect(failureOf(checking({ action }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action' });
	});

	it('refuses one past a limit of the type, and takes one at it', () => {
		const app = countOf({ minimum: 1, maximum: 3 });
		expect([1, 3].map((count) => given(checking({ app, action: take(count) })))).toEqual([undefined, undefined]);
		expect([0, 4].map((count) => failureOf(checking({ app, action: take(count) }))._tag)).toEqual(['Refused', 'Refused']);
	});

	it('refuses one that is too large, though its type has no limit', () => {
		const actionOf = (length: number) => ({ count: 1, note: 'x'.repeat(length) });
		expect(given(checking({ app: withNote(), action: actionOf(MAX_ACTION_BYTES - 100) }))).toBeUndefined();
		expect(failureOf(checking({ app: withNote(), action: actionOf(MAX_ACTION_BYTES) }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action', message: 'an action takes at most 10000 bytes as JSON' });
	});

	it('draws nothing and changes nothing', () => {
		const started = startedOf({ app: changed({ app: pickUp(), change: drawsWhoIsNext }) });
		const before: TomatonState = structuredClone(started.state);
		given(checkAction({ ...started, actorAction: { actorIndex: 0, action: PASS } }));
		expect(started.state).toEqual(before);
	});
});
