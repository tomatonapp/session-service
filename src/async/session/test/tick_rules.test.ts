/** The rules of a session that goes tick by tick, run: its start, an action checked, and a tick. */
import { type Config, seedRandom } from '@tomatonapp/tomaton-app';
import type { TestApp } from '@tomatonapp/tomaton-app/test';
import { describe, expect, it } from 'vitest';
import { AUDIENCE, REVEALED } from '../../../shared/actors/actors.ts';
import { MAX_ACTION_BYTES } from '../../../shared/rules/limits.ts';
import { as, asyncSessionTomatonOf, type AsyncOpenedWith, changedDrift, drift, failureOf, given, stepBy } from '../../../test/async_sessions.ts';
import { applyTick, checkActionOfTick, makeAsyncSessionTomaton, prepareAsyncState, readViewsOfStart } from '../tick_rules.ts';

/** The Effect that prepares the first state of a session of `app`. */
const preparing = ({ config, ...openedWith }: AsyncOpenedWith & { readonly app: TestApp; readonly config?: Config }) =>
	prepareAsyncState({ sessionTomaton: asyncSessionTomatonOf(openedWith), init: openedWith.app.init, initialContext: openedWith.app.initialContext, config: config ?? openedWith.app.defaultConfig, random: seedRandom([7]) });

/** The tomaton of a session of `app` between two actors, and its first state. */
const startedOf = (app: TestApp = drift()) => ({ sessionTomaton: asyncSessionTomatonOf({ app, actorCount: 2 }), state: given(preparing({ app, actorCount: 2 })) });

describe('makeAsyncSessionTomaton', () => {
	it.each([{ schemaVersion: 1 }, {}, null, 'x'])('fails with `InvalidTomaton` for %j', (main) => {
		expect(failureOf(makeAsyncSessionTomaton({ main, actorCount: 2, sessionMilliseconds: 10_000 }))._tag).toBe('InvalidTomaton');
	});
});

describe('prepareAsyncState', () => {
	it('gives init.json every actor and the length of the session', () => {
		expect(given(preparing({ app: drift(), actorCount: 4, sessionMilliseconds: 12_000 })).context).toEqual({ position: 0, drawn: 0, scores: [0, 0, 0, 0], order: [], untilOver: 12_000 });
	});

	it('gives init.json the config', () => {
		const app = changedDrift(({ init }) => {
			Object.assign(init.$defs.Config, { properties: { position: { type: 'integer', minimum: 0, maximum: 9 } }, required: ['position'] });
			init.states.start.assigns.push({ path: as('ctx.position', 'ctx'), value: as('config.position', 'config') });
		});
		expect(given(preparing({ app, config: { position: 7 } })).context.position).toBe(7);
	});

	it('says that a failure is in init.json', () => {
		const app = changedDrift(({ init }) => init.states.start.assigns.push({ path: as('ctx.position', 'ctx'), value: as('1 / ctx.position', 'ctx') }));
		expect(failureOf(preparing({ app }))).toMatchObject({ _tag: 'TomatonFailed', path: 'init.states.start.assigns[2].value' });
	});
});

describe('readViewsOfStart', () => {
	it('gives a view for each actor, for the audience and the revealed one', () => {
		expect(given(readViewsOfStart(startedOf()))).toEqual([
			{ viewer: 0, view: { place: 0, score: 0 } },
			{ viewer: 1, view: { place: 0, score: 0 } },
			{ viewer: AUDIENCE, view: { place: 0, score: -1 } },
			{ viewer: REVEALED, view: { place: 0, score: 0 } },
		]);
	});

	it('is read with no action, at 0 ms', () => {
		const app = changedDrift(({ main }) => Object.assign(main.extractors.audienceView, as('View(size(actions), elapsedMilliseconds + sessionMilliseconds)', 'View', 'actions', 'elapsedMilliseconds', 'sessionMilliseconds')));
		expect(given(readViewsOfStart(startedOf(app))).find(({ viewer }) => viewer === AUDIENCE)?.view).toEqual({ place: 0, score: 10_000 });
	});

	it('fails at the extractor for views that are not one for each actor', () => {
		const app = changedDrift(({ main }) => Object.assign(main.extractors.views, as('[View(0, 0)]', 'View')));
		expect(failureOf(readViewsOfStart(startedOf(app)))).toMatchObject({ path: 'main.extractors.views', message: 'gives 1 items, and must give one for each of the 2 actors' });
	});
});

describe('checkActionOfTick', () => {
	const checking = (action: unknown) => checkActionOfTick({ ...startedOf(), actorAction: { actorIndex: 1, action: action as { readonly step: number } }, elapsedMilliseconds: 60 });

	it('takes an action of the type', () => {
		expect(given(checking(stepBy(100)))).toBeUndefined();
	});

	it.each([
		['no object', 3],
		['nothing', undefined],
		['a field missing', { step: 1 }],
		['a field too many', { step: 1, note: '', other: 1 }],
		['past a limit', stepBy(101)],
		['too large', { step: 1, note: 'x'.repeat(MAX_ACTION_BYTES) }],
	])('refuses one that is %s', (_, action) => {
		expect(failureOf(checking(action))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action' });
	});
});

describe('applyTick', () => {
	it('runs the rules once with every action, in the order given, each with its actor, and the time', () => {
		const actions = [
			{ actorIndex: 1, action: stepBy(5) },
			{ actorIndex: 0, action: stepBy(-2) },
		];
		const { state, viewerViews, result } = given(applyTick({ ...startedOf(), actions, elapsedMilliseconds: 30 }));
		expect(state.context).toMatchObject({ position: 1, scores: [-2, 5], order: [1, 0], untilOver: 9_970 });
		expect(viewerViews.map(({ view }) => view)).toEqual([
			{ place: 0, score: -2 },
			{ place: 0, score: 5 },
			{ place: 0, score: -1 },
			{ place: 1, score: state.context.drawn },
		]);
		expect(result).toBeUndefined();
	});

	it('gives the result once `isOver` says so, and once the time is up', () => {
		const started = startedOf();
		const actions = [{ actorIndex: 0, action: stepBy(100) }];
		expect(given(applyTick({ ...started, actions, elapsedMilliseconds: 30 })).result).toEqual([100, 0]);
		expect([9_990, 10_000, 10_020].map((elapsedMilliseconds) => given(applyTick({ ...started, actions: [], elapsedMilliseconds })).result)).toEqual([undefined, [0, 0], [0, 0]]);
	});

	it('fails at the extractor for a result without one score for each actor', () => {
		const app = changedDrift(({ main }) => Object.assign(main.extractors.result, as('[1]')));
		expect(failureOf(applyTick({ ...startedOf(app), actions: [], elapsedMilliseconds: 10_020 }))).toMatchObject({ path: 'main.extractors.result' });
	});

	it('says that a failure is in main.json', () => {
		const app = changedDrift(({ main }) => main.states.start.assigns.push({ path: as('ctx.position', 'ctx'), value: as('1 / 0') }));
		expect(failureOf(applyTick({ ...startedOf(app), actions: [], elapsedMilliseconds: 30 }))).toMatchObject({ _tag: 'TomatonFailed', path: 'main.states.start.assigns[5].value' });
	});
});
