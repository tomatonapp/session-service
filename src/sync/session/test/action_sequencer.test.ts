/** The sequencer: it keeps what is submitted, performs a scene when it is asked to, records it, and works out how the session stands. */
import { seedRandom } from '@tomatonapp/tomaton-app';
import { allAtOnce, type Draft, guess, nameNumber, ownNumber, PASS, pickUp, take, type TestApp } from '@tomatonapp/tomaton-app/test';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ActionSequencer, ACTION_SEQUENCER_REFUSALS, StoredActionSequencer } from '../action_sequencer.ts';
import { AUDIENCE, type TomatonAction } from '../../../shared/actors/actors.ts';
import { jsonSizeOf } from '../../../shared/tomaton/json_size.ts';
import { MAX_FAILURE_MESSAGE_LENGTH } from '../../../shared/rules/limits.ts';
import { MAX_RECORD_LINE_BYTES } from '../sync_limits.ts';
import type { SessionRecord } from '../session_record.ts';
import { appliedIn, as, changedPickUp, DOUBLES_DECK, drawsWhoIsNext, everyoneActive, failsOnThree, failureOf, given, goesRound, opened, type OpenedWith, opening, performSceneOf, pickUpExtracting, randomOf, resumedFrom, sessionTomatonOf, submitAll, typesOf } from '../../../test/sessions.ts';

/** The last line of what `sequencer` recorded. */
const lastLineOf = (sequencer: ActionSequencer) => sequencer.recorded.at(-1);

/** Pick Up where everyone is active, and the rules fail on taking three cards. */
const everyoneActiveFailingOnThree = (): TestApp =>
	changedPickUp((app) => {
		everyoneActive(app);
		failsOnThree(app);
	});

/** Pick Up where everyone is active, and which is never over. */
const neverOver = (): TestApp =>
	changedPickUp(({ main }) => {
		Object.assign(main.extractors.activeActors, as('actors', 'actors'));
		Object.assign(main.extractors.isOver, as('false'));
	});

/** Pick Up with a deck that takes long to write, whose one action shows each actor twenty views of it. */
const showingTooMuch = (): TestApp =>
	changedPickUp(({ main, initialContext }) => {
		initialContext.deck = [1, 2, 3].map((rank) => ({ rank, suit: 'x'.repeat(50_000) }));
		const twenty = JSON.stringify(Array.from({ length: 20 }, (_, number) => number));
		Object.assign(main.extractors.views, as(`actors.map(a, ctx.actionCount == 0 ? ctx.views : ${twenty}.map(n, ctx.views[size(ctx.views) - 1]))`, 'actors', 'ctx'));
	});

/** Performs scenes in which each active actor sends what `actionOf` gives, until the session is over. Gives everything recorded. When `isResumed`, the sequencer is stored and resumed before every call. */
const proceededToItsEnd = ({ app, isResumed = false, actionOf, ...openedWith }: OpenedWith & { readonly app: TestApp; readonly isResumed?: boolean; readonly actionOf: (given: { readonly actorIndex: number; readonly scene: number }) => TomatonAction }): SessionRecord => {
	let sequencer = opened({ app, ...openedWith });
	const recorded = [...sequencer.recorded];
	const renew = () => {
		sequencer = isResumed ? resumedFrom({ sequencer, app }) : sequencer;
	};
	while (!sequencer.isOver) {
		for (const actorIndex of sequencer.actorsYetToSubmit) {
			renew();
			submitAll({ sequencer, submitted: [[actorIndex, actionOf({ actorIndex, scene: sequencer.scene })]] });
		}
		renew();
		const before = sequencer.recorded.length;
		given(sequencer.performScene({ listeners: [] }));
		recorded.push(...sequencer.recorded.slice(before));
	}
	return recorded;
};

describe('ActionSequencer.open', () => {
	it('is at scene 1 with nothing submitted, waits for who is active, and recorded the start', () => {
		const sequencer = opened();
		const view = { currentActorIndex: 0, deckSize: 6, hands: [[], [], []] };
		expect([sequencer.scene, sequencer.actorCount, sequencer.submittedActions.size, sequencer.activeActors, sequencer.actorsYetToSubmit, sequencer.isSceneReady, sequencer.isOver, sequencer.hasFailed]).toEqual([1, 3, 0, [0], [0], false, false, false]);
		expect(sequencer.recorded).toEqual([{ type: 'start', views: [[view], [view], [view]], audienceViews: [view], revealedViews: [] }]);
	});

	it('records the end too for a session that is over at its start', () => {
		const sequencer = opened({ app: changedPickUp(({ initialContext }) => (initialContext.deck = [])) });
		expect(typesOf(sequencer.recorded)).toEqual(['start', 'end']);
		expect([lastLineOf(sequencer), sequencer.isOver, sequencer.activeActors]).toEqual([{ type: 'end', scenes: 0, result: [0, 0, 0] }, true, []]);
	});

	it.each([
		{ of: 'init', app: changedPickUp(({ init }) => (init.states.start.assigns[0].value = as('[ctx.deck[9]]', 'ctx'))), path: 'init.states.start.assigns[0].value' },
		{ of: 'the views', app: pickUpExtracting({ name: 'audienceViews', expression: '[]', scope: [] }), path: 'main.extractors.audienceViews' },
		{ of: 'who is active', app: pickUpExtracting({ name: 'activeActors', expression: '[]', scope: [] }), path: 'main.extractors.activeActors' },
	])('fails when $of does: there is no session yet to end in it', ({ app, path }) => {
		expect(failureOf(opening({ app }))).toMatchObject({ _tag: 'TomatonFailed', path });
	});

	it('fails when the first views are too large to be recorded', () => {
		const app = changedPickUp(({ main, initialContext }) => {
			initialContext.deck = [{ rank: 1, suit: 'x'.repeat(700_000) }];
			Object.assign(main.extractors.views, as('actors.map(a, [View(0, 0, [ctx.deck])])', 'actors', 'View', 'ctx'));
		});
		expect(failureOf(opening({ app }))).toMatchObject({ path: 'main.extractors.views', message: expect.stringContaining(`${MAX_RECORD_LINE_BYTES} bytes`) });
	});

	it('fails when the revealed views alone make them too large', () => {
		const app = changedPickUp(({ main, initialContext }) => {
			initialContext.deck = [{ rank: 1, suit: 'x'.repeat(700_000) }];
			Object.assign(main.extractors.revealedViews, as('[View(0, 0, [ctx.deck, ctx.deck, ctx.deck])]', 'View', 'ctx'));
		});
		expect(failureOf(opening({ app }))).toMatchObject({ message: expect.stringContaining(`${MAX_RECORD_LINE_BYTES} bytes`) });
	});
});

describe('submit', () => {
	it('keeps an action, in place of an earlier one, and applies nothing', () => {
		const sequencer = opened();
		const { context } = sequencer.stored;
		submitAll({ sequencer, submitted: [[0, take(1)], [0, take(2)]] });
		expect([...sequencer.submittedActions]).toEqual([[0, take(2)]]);
		expect([sequencer.actorsYetToSubmit, sequencer.isSceneReady, sequencer.stored.context, sequencer.recorded.length]).toEqual([[], true, context, 1]);
	});

	it('waits for each active actor, in actor order, whoever submitted first', () => {
		const sequencer = opened({ app: changedPickUp(everyoneActive) });
		expect(sequencer.actorsYetToSubmit).toEqual([0, 1, 2]);
		submitAll({ sequencer, submitted: [[2, PASS], [0, PASS]] });
		expect([sequencer.actorsYetToSubmit, sequencer.isSceneReady]).toEqual([[1], false]);
	});

	it.each([-1, 3, 0.5])('is refused for actor %d, whom the session does not have', (actorIndex) => {
		expect(failureOf(opened().submit({ actorIndex, scene: 1, action: PASS }))).toMatchObject({ _tag: 'ActionSequencerRefused', reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of 3 actors` });
	});

	it('is refused for another scene than the one the session is at', () => {
		expect(failureOf(opened().submit({ actorIndex: 0, scene: 2, action: PASS }))).toMatchObject({ _tag: 'ActionSequencerRefused', reason: 'scene_passed' });
		expect([...ACTION_SEQUENCER_REFUSALS]).toEqual(['not_an_actor', 'scene_passed']);
	});

	it('is refused for what is no action, and keeps nothing', () => {
		const sequencer = opened();
		expect(failureOf(sequencer.submit({ actorIndex: 0, scene: 1, action: { count: 'x' } }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action' });
		expect(sequencer.submittedActions.size).toBe(0);
	});
});

describe('a session whose action has a text with an `enum`', () => {
	const WORDS = ['ONE', 'TWO'];
	/** Pick Up whose action says in a word how many cards it takes, and whose views are extracted by reading it. */
	const takingInWords = (): TestApp =>
		changedPickUp(({ main }) => {
			main.$defs.Action = { type: 'object', properties: { word: { type: 'string', enum: WORDS, description: 'How many cards to take' } }, required: ['word'], additionalProperties: false };
			main.states.start.assigns[2].value = as('action.word == "ONE" ? 1 : 2', 'action');
			Object.assign(main.extractors.views, as(`action.word in ${JSON.stringify(WORDS)} ? actors.map(a, ctx.views) : []`, 'action', 'actors', 'ctx'));
		});

	it('starts, whose empty action has a text of the `enum`, and applies an action of one', () => {
		const sequencer = opened({ app: takingInWords() });
		expect(typesOf(sequencer.recorded)).toEqual(['start']);
		performSceneOf({ sequencer, submitted: [[0, { word: 'TWO' }]] });
		expect(appliedIn(sequencer.recorded)).toEqual([[0, { word: 'TWO' }]]);
		expect([sequencer.scene, sequencer.activeActors, sequencer.hasFailed]).toEqual([2, [1], false]);
	});

	it.each(['THREE', 'one', ''])('refuses %j as no action, and keeps nothing', (word) => {
		const sequencer = opened({ app: takingInWords() });
		expect(failureOf(sequencer.submit({ actorIndex: 0, scene: 1, action: { word } }))).toMatchObject({ _tag: 'Refused', reason: 'not_an_action' });
		expect(sequencer.submittedActions.size).toBe(0);
	});
});

describe('performScene', () => {
	it('applies what was submitted, records it with its views, and counts the scene', () => {
		const sequencer = opened();
		performSceneOf({ sequencer, submitted: [[0, take(2)]] });
		expect([sequencer.scene, sequencer.submittedActions.size, sequencer.activeActors]).toEqual([2, 0, [1]]);
		const scene = lastLineOf(sequencer);
		expect(scene).toMatchObject({ type: 'scene', scene: 1, actions: [{ actorIndex: 0, action: take(2) }] });
		expect(scene?.type === 'scene' && scene.actions[0]?.audienceViews.map((view) => (view as Draft).deckSize)).toEqual([5, 4, 4]);
	});

	it('records an action that showed nothing, with no view', () => {
		const sequencer = opened({ app: allAtOnce() });
		performSceneOf({ sequencer, submitted: [0, 1, 2].map((actorIndex) => [actorIndex, nameNumber(1)]) });
		const scene = lastLineOf(sequencer);
		expect(scene?.type === 'scene' && scene.actions.map(({ views, audienceViews }) => [views.map((shown) => shown.length), audienceViews.length])).toEqual([[[0, 0, 0], 0], [[0, 0, 0], 0], [[1, 1, 1], 1]]);
	});

	it('records the end once the session is over, with the scenes performed and the result, and does nothing after', () => {
		const sequencer = opened({ actorCount: 2 });
		performSceneOf({ sequencer, submitted: [[0, take(3)]] });
		performSceneOf({ sequencer, submitted: [[1, take(3)]] });
		expect(typesOf(sequencer.recorded)).toEqual(['start', 'scene', 'scene', 'end']);
		const end = lastLineOf(sequencer);
		expect(end).toEqual({ type: 'end', scenes: 2, result: sequencer.stored.context.scores });
		expect([sequencer.isOver, sequencer.hasFailed, sequencer.activeActors, sequencer.isSceneReady]).toEqual([true, false, [], false]);
		const { stored } = sequencer;
		given(sequencer.performScene({ listeners: [] }));
		expect([sequencer.stored, sequencer.recorded.length]).toEqual([stored, 4]);
	});

	it('does nothing until its Effect is run', () => {
		const sequencer = opened();
		submitAll({ sequencer, submitted: [[0, PASS]] });
		const performing = sequencer.performScene({ listeners: [] });
		expect(sequencer.scene).toBe(1);
		given(performing);
		expect(sequencer.scene).toBe(2);
	});
});

describe('the order of the actions of a scene', () => {
	/** The order the actions of twelve scenes were applied in, by three actors who all pass. */
	const ordersWith = ({ orderSeed, submittedOrder = [0, 1, 2] }: { readonly orderSeed: number; readonly submittedOrder?: ReadonlyArray<number> }): ReadonlyArray<string> => {
		const sequencer = opened({ app: neverOver(), orderSeed: [orderSeed] });
		for (let performed = 0; performed < 12; performed++) {
			performSceneOf({ sequencer, submitted: submittedOrder.map((actorIndex) => [actorIndex, PASS]) });
		}
		return sequencer.recorded.flatMap((line) => (line.type === 'scene' ? [line.actions.map(({ actorIndex }) => actorIndex).join('')] : []));
	};

	it('has each action once, and is not always the same', () => {
		const orders = ordersWith({ orderSeed: 1 });
		expect(orders.map((order) => [...order].sort().join(''))).toEqual(orders.map(() => '012'));
		expect(new Set(orders).size).toBeGreaterThan(1);
	});

	it('is the same for the same seed whoever submitted first, and another for another', () => {
		expect(ordersWith({ orderSeed: 1, submittedOrder: [2, 0, 1] })).toEqual(ordersWith({ orderSeed: 1 }));
		expect(ordersWith({ orderSeed: 2 })).not.toEqual(ordersWith({ orderSeed: 1 }));
	});

	it('draws nothing from the session', () => {
		const sequencer = opened({ app: changedPickUp(everyoneActive) });
		const { random, orderRandom } = sequencer.stored;
		performSceneOf({ sequencer, submitted: [[0, PASS], [1, PASS], [2, PASS]] });
		expect(sequencer.stored.random).toEqual(random);
		expect(sequencer.stored.orderRandom).not.toEqual(orderRandom);
	});
});

describe('a session that fails', () => {
	/** Three actors send, one of them the action the rules fail on. */
	const failedOnOne = () => {
		const sequencer = opened({ app: everyoneActiveFailingOnThree(), orderSeed: [2] });
		performSceneOf({ sequencer, submitted: [[0, take(1)], [1, take(3)], [2, take(1)]] });
		return sequencer;
	};

	it('says where in main.json and on which action, and is over without a result', () => {
		const sequencer = failedOnOne();
		expect(typesOf(sequencer.recorded)).toEqual(['start', 'scene', 'failed']);
		expect(lastLineOf(sequencer)).toEqual({ type: 'failed', scene: 1, failure: { type: 'tomaton', actorAction: { actorIndex: 1, action: take(3) }, path: 'main.states.start.assigns[3].value', message: expect.any(String) } });
		expect([sequencer.isOver, sequencer.hasFailed, sequencer.activeActors, sequencer.scene]).toEqual([true, true, [], 2]);
	});

	it('keeps and records the actions applied before the one it failed on, and applies none after', () => {
		const countsBySeed = [1, 2, 3, 4, 5, 6].map((seed) => {
			const sequencer = opened({ app: everyoneActiveFailingOnThree(), orderSeed: [seed] });
			performSceneOf({ sequencer, submitted: [[0, take(1)], [1, take(3)], [2, take(1)]] });
			const applied = appliedIn(sequencer.recorded);
			expect(applied.map(([actorIndex]) => actorIndex)).not.toContain(1);
			expect(sequencer.stored.context.actionCount).toBe(applied.length);
			return applied.length;
		});
		expect(new Set(countsBySeed).size).toBeGreaterThan(1);
	});

	it('leaves the random state as it was before the call that failed', () => {
		const app = changedPickUp((draft) => {
			drawsWhoIsNext(draft);
			Object.assign(draft.main.extractors.audienceViews, as('ctx.actionCount == 2 ? [ctx.views[9]] : ctx.views', 'ctx'));
		});
		const sequencer = opened({ app });
		performSceneOf({ sequencer, submitted: [[0, PASS]] });
		const before = sequencer.stored;
		expect(before.random).not.toEqual(randomOf(opened({ app })));
		performSceneOf({ sequencer, submitted: [[before.activeActors[0] as number, PASS]] });
		expect(sequencer.hasFailed).toBe(true);
		expect([sequencer.stored.random, sequencer.stored.context]).toEqual([before.random, before.context]);
	});

	it.each([
		{ of: 'who is active', app: pickUpExtracting({ name: 'activeActors', expression: 'ctx.actionCount == 0 ? [0] : []', scope: ['ctx'] }), path: 'main.extractors.activeActors' },
		{ of: 'an active actor given twice', app: pickUpExtracting({ name: 'activeActors', expression: 'ctx.actionCount == 0 ? [0] : [1, 1]', scope: ['ctx'] }), path: 'main.extractors.activeActors' },
		{ of: 'an active actor who is none', app: pickUpExtracting({ name: 'activeActors', expression: 'ctx.actionCount == 0 ? [0] : [3]', scope: ['ctx'] }), path: 'main.extractors.activeActors' },
		{ of: 'the info of an active actor', app: pickUpExtracting({ name: 'info', expression: 'Info(true, 1 / (1 - ctx.actionCount), 0)', scope: ['Info', 'ctx'] }), path: 'main.extractors.info' },
		{
			of: 'the result',
			app: changedPickUp(({ main }) => {
				Object.assign(main.extractors.isOver, as('ctx.actionCount == 1', 'ctx'));
				Object.assign(main.extractors.result, as('[1]'));
			}),
			path: 'main.extractors.result',
		},
	])('after its scene, for $of, has the scene recorded, and names no action', ({ app, path }) => {
		const sequencer = opened({ app });
		performSceneOf({ sequencer, submitted: [[0, PASS]] });
		expect(typesOf(sequencer.recorded)).toEqual(['start', 'scene', 'failed']);
		expect(lastLineOf(sequencer)).toEqual({ type: 'failed', scene: 1, failure: { type: 'tomaton', path, message: expect.any(String) } });
	});

	it.each([
		{ of: 'too few lists of views', app: pickUpExtracting({ name: 'views', expression: 'ctx.actionCount == 0 ? actors.map(a, ctx.views) : []', scope: ['actors', 'ctx'] }), path: 'main.extractors.views' },
		{ of: 'too many views', app: pickUpExtracting({ name: 'audienceViews', expression: `ctx.actionCount == 0 ? ctx.views : [${Array.from({ length: 21 }, () => 'ctx.views[0]').join(', ')}]`, scope: ['ctx'] }), path: 'main.extractors.audienceViews' },
		{ of: 'a scene too large to be recorded', app: showingTooMuch(), path: 'main.extractors.views' },
		{ of: 'rules without end', app: goesRound([]), path: 'main.states' },
		{ of: 'a context too large', app: goesRound([DOUBLES_DECK]), path: 'main.states.around.assigns[0]' },
	])('on an action, for $of, does not have that action recorded', ({ app, path }) => {
		const sequencer = opened({ app });
		performSceneOf({ sequencer, submitted: [[0, take(3)]] });
		expect(sequencer.recorded.slice(1)).toEqual([
			{ type: 'scene', scene: 1, actions: [] },
			{ type: 'failed', scene: 1, failure: { type: 'tomaton', actorAction: { actorIndex: 0, action: take(3) }, path, message: expect.any(String) } },
		]);
	});

	it('counts the size of a line over all its actions, and records no line that is larger than a row holds', () => {
		const app = changedPickUp((draft) => {
			everyoneActive(draft);
			draft.initialContext.deck = [1, 2, 3, 4, 5, 6].map((rank) => ({ rank, suit: 'x'.repeat(30_000) }));
			Object.assign(draft.main.extractors.views, as('actors.map(a, ctx.actionCount == 0 ? ctx.views : ctx.views + ctx.views + ctx.views)', 'actors', 'ctx'));
		});
		const sequencer = opened({ app });
		performSceneOf({ sequencer, submitted: [[0, take(1)], [1, take(1)], [2, take(1)]] });
		const [, scene, failed] = sequencer.recorded;
		expect(appliedIn(sequencer.recorded).length).toBeGreaterThan(0);
		expect(appliedIn(sequencer.recorded).length).toBeLessThan(3);
		expect(jsonSizeOf(scene)).toBeLessThanOrEqual(MAX_RECORD_LINE_BYTES);
		expect(failed).toMatchObject({ type: 'failed', failure: { path: 'main.extractors.views' } });
	});

	it('at its scene limit applies nothing more', () => {
		const sequencer = opened({ sceneLimit: 2 });
		performSceneOf({ sequencer, submitted: [[0, PASS]] });
		performSceneOf({ sequencer, submitted: [[1, PASS]] });
		expect(sequencer.isOver).toBe(false);
		performSceneOf({ sequencer, submitted: [[2, PASS]] });
		expect([typesOf(sequencer.recorded), lastLineOf(sequencer)]).toEqual([['start', 'scene', 'scene', 'failed'], { type: 'failed', scene: 3, failure: { type: 'scene_limit', sceneLimit: 2 } }]);
	});

	it('for a listener whose info fails, though they are not active', () => {
		const app = pickUpExtracting({ name: 'info', expression: 'Info(true, 1 / (actorIndex == 2 && ctx.actionCount > 0 ? 0 : 1), 0)', scope: ['Info', 'actorIndex', 'ctx'] });
		const [heard, unheard] = [[2, AUDIENCE], [0, AUDIENCE]].map((listeners) => {
			const sequencer = opened({ app });
			performSceneOf({ sequencer, submitted: [[0, PASS]], listeners });
			return sequencer.hasFailed;
		});
		expect([heard, unheard]).toEqual([true, false]);
	});
});

describe('endSessionInFailure', () => {
	const failure = { type: 'actor', actorIndex: 1, path: 'states.start', message: 'too slow' } as const;

	it('ends the session in the scene it is at', () => {
		const sequencer = opened();
		given(sequencer.endSessionInFailure(failure));
		expect([lastLineOf(sequencer), sequencer.isOver, sequencer.hasFailed, sequencer.scene]).toEqual([{ type: 'failed', scene: 1, failure }, true, true, 1]);
	});

	it('leaves a session that is over as it is', () => {
		const sequencer = opened();
		given(sequencer.endSessionInFailure(failure));
		given(sequencer.endSessionInFailure({ ...failure, message: 'again' }));
		expect(typesOf(sequencer.recorded)).toEqual(['start', 'failed']);
	});

	it('records a long message cut, so that the line can be kept', () => {
		const sequencer = opened();
		given(sequencer.endSessionInFailure({ ...failure, message: 'x'.repeat(3_000_000) }));
		const line = lastLineOf(sequencer);
		expect(line?.type === 'failed' && line.failure.type === 'actor' && line.failure.message).toBe(`${'x'.repeat(MAX_FAILURE_MESSAGE_LENGTH)}…`);
	});
});

describe('actorStateOf', () => {
	it('gives an actor their own info and whether they are active, also one who is not', () => {
		const sequencer = opened({ app: ownNumber() });
		const numbers = sequencer.stored.context.numbers as ReadonlyArray<number>;
		expect([0, 1, 2].map((actorIndex) => given(sequencer.actorStateOf(actorIndex)))).toEqual(numbers.map((myNumber, actorIndex) => ({ actorIndex, actorCount: 3, info: { guessCount: 0, myNumber }, isActive: actorIndex === 0 })));
	});

	it('is the one after the whole scene once it was performed', () => {
		const sequencer = opened({ app: ownNumber() });
		given(sequencer.actorStateOf(0));
		performSceneOf({ sequencer, submitted: [[0, guess(1)]] });
		expect(given(sequencer.actorStateOf(0))).toMatchObject({ isActive: false, info: { guessCount: 1 } });
	});

	it.each([AUDIENCE, 3])('is refused for %d, who is no actor', (actorIndex) => {
		expect(failureOf(opened().actorStateOf(actorIndex))).toMatchObject({ _tag: 'ActionSequencerRefused', reason: 'not_an_actor' });
	});
});

describe('stored, and ActionSequencer.resume', () => {
	it('is plain JSON that its schema reads back, from which the same sequencer is resumed with nothing recorded', () => {
		const sequencer = opened({ app: changedPickUp(everyoneActive) });
		submitAll({ sequencer, submitted: [[2, PASS], [0, take(1)]] });
		const { stored } = sequencer;
		expect(Schema.decodeUnknownSync(StoredActionSequencer)(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
		expect(stored.submittedActions).toEqual([{ actorIndex: 0, action: take(1) }, { actorIndex: 2, action: PASS }]);
		const resumed = resumedFrom({ sequencer, app: changedPickUp(everyoneActive) });
		expect([resumed.stored, resumed.recorded, resumed.actorsYetToSubmit]).toEqual([stored, [], [1]]);
	});

	it('is resumed over, and failed, as it was stored', () => {
		const sequencer = opened();
		given(sequencer.endSessionInFailure({ type: 'scene_limit', sceneLimit: 1 }));
		const resumed = resumedFrom({ sequencer });
		expect([resumed.isOver, resumed.hasFailed, resumed.actorsYetToSubmit]).toEqual([true, true, []]);
	});

	it('refuses something stored as submitted by an actor the session does not have', () => {
		const { stored } = opened();
		const resuming = ActionSequencer.resume({ sessionTomaton: sessionTomatonOf({ app: pickUp(), actorCount: 3 }), stored: { ...stored, submittedActions: [{ actorIndex: 3, action: PASS }] } });
		expect(failureOf(resuming)).toMatchObject({ _tag: 'ActionSequencerRefused', reason: 'not_an_actor' });
	});
});

describe('the record of a whole session', () => {
	const sessions = [
		{ name: 'Pick Up', app: pickUp(), actionOf: ({ scene }: { readonly scene: number }) => take(scene % 3) },
		{ name: 'Pick Up that draws who is next', app: changedPickUp(drawsWhoIsNext), actionOf: ({ scene }: { readonly scene: number }) => take(scene % 2) },
		{ name: 'All at Once', app: allAtOnce(), actionOf: ({ actorIndex, scene }: { readonly actorIndex: number; readonly scene: number }) => nameNumber(actorIndex + scene) },
		{ name: 'Own Number', app: ownNumber(), actionOf: ({ actorIndex }: { readonly actorIndex: number }) => guess(actorIndex + 1) },
	];

	it.each(sessions)('of $name is the same for the same seeds and actions', (session) => {
		const record = proceededToItsEnd(session);
		expect(record.at(-1)?.type).toBe('end');
		expect(proceededToItsEnd(session)).toEqual(record);
	});

	it.each(sessions)('of $name is the same when the session is resumed before every call', (session) => {
		expect(proceededToItsEnd({ ...session, isResumed: true })).toEqual(proceededToItsEnd(session));
	});

	it('of a session that draws is another for another seed', () => {
		const session = { app: changedPickUp(drawsWhoIsNext), actionOf: () => take(1) };
		expect(proceededToItsEnd({ ...session, seed: [8] })).not.toEqual(proceededToItsEnd({ ...session, seed: [9] }));
		expect(randomOf(opened({ seed: [8] }))).not.toEqual(seedRandom([8]));
	});
});
