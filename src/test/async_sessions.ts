/**
 * What the tests of `async/` share: a small async app, whose context moves by
 * itself at each tick, and sessions of it, in memory and in a database in
 * memory.
 */
import { type Draft, nothingToChoose, type TestApp } from '@tomatonapp/tomaton-app/test';
import { AsyncAgentActorService } from '../async/async_agent_actor_service.ts';
import { AsyncSessionService } from '../async/async_session_service.ts';
import { type AgentPace, dueAgentsOf } from '../async/session/agent_pace.ts';
import { makeAsyncSessionTomaton } from '../async/session/tick_rules.ts';
import { type TickReport, TickSequencer } from '../async/session/tick_sequencer.ts';
import type { ActorAction, TomatonAction } from '../shared/actors/actors.ts';
import type { SessionDatabase } from '../shared/database/session_tables.ts';
import { seedsOf } from '../shared/tomaton/seeds.ts';
import { agentOfApp, emptyDatabase } from './services.ts';
import { as, changed, given } from './sessions.ts';

export { agentOfApp, as, emptyDatabase, given };
export { failureOf } from './sessions.ts';

const INT = { type: 'integer' };
const STRING = { type: 'string' };
const listOf = (items: object) => ({ type: 'array', items });
const refTo = (name: string) => ({ $ref: `#/$defs/${name}` });
const objectOf = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const View = objectOf({ place: INT, score: INT });
const Action = objectOf({ step: { ...INT, minimum: -100, maximum: 100 }, note: STRING });
const ActorActionType = objectOf({ actorIndex: INT, action: refTo('Action') });
const CONTEXT = objectOf({ position: INT, drawn: INT, scores: listOf(INT), order: listOf(INT), untilOver: INT });

const TO_FINAL = as('to.final', 'to');
const assign = ({ field, value }: { readonly field: string; readonly value: object }) => ({ path: as(`ctx.${field}`, 'ctx'), value });

const main = {
	$defs: { View, Action, ActorAction: ActorActionType },
	context: CONTEXT,
	input: objectOf({ actors: listOf(INT), actions: listOf(refTo('ActorAction')), elapsedMilliseconds: INT, sessionMilliseconds: INT }),
	states: {
		start: {
			assigns: [
				assign({ field: 'position', value: as('ctx.position + 1', 'ctx') }),
				assign({ field: 'drawn', value: as('random(0, 1000000)', 'random') }),
				assign({ field: 'scores', value: as('actors.map(a, ctx.scores[a] + sum(actions.filter(sent, sent.actorIndex == a).map(sent, sent.action.step)))', 'actors', 'ctx', 'sum', 'actions') }),
				assign({ field: 'order', value: as('actions.map(sent, sent.actorIndex)', 'actions') }),
				assign({ field: 'untilOver', value: as('sessionMilliseconds - elapsedMilliseconds', 'sessionMilliseconds', 'elapsedMilliseconds') }),
			],
			next: TO_FINAL,
		},
	},
	extractors: {
		views: { ...as('actors.map(a, View(ctx.position / 10, ctx.scores[a]))', 'actors', 'ctx', 'View'), returns: listOf(refTo('View')) },
		audienceView: { ...as('View(ctx.position / 10, -1)', 'ctx', 'View'), returns: refTo('View') },
		revealedView: { ...as('View(ctx.position, ctx.drawn)', 'ctx', 'View'), returns: refTo('View') },
		isOver: { ...as('ctx.scores.exists(score, score >= 100)', 'ctx'), returns: { type: 'boolean' } },
		result: { ...as('ctx.scores', 'ctx'), returns: listOf(INT) },
	},
};

const init = {
	$defs: { Config: objectOf({}), View },
	context: CONTEXT,
	input: objectOf({ actors: listOf(INT), sessionMilliseconds: INT, config: refTo('Config') }),
	states: { start: { assigns: [assign({ field: 'scores', value: as('actors.map(a, 0)', 'actors') }), assign({ field: 'untilOver', value: as('sessionMilliseconds', 'sessionMilliseconds') })], next: TO_FINAL } },
};

const AGENT_CONTEXT = objectOf({ askedCount: INT, step: INT });

const agent = {
	$defs: { View, Action },
	context: AGENT_CONTEXT,
	input: objectOf({ actors: listOf(INT), actorIndex: INT, view: refTo('View') }),
	states: { start: { assigns: [assign({ field: 'askedCount', value: as('ctx.askedCount + 1', 'ctx') }), assign({ field: 'step', value: as('random(0, 3)', 'random') })], next: TO_FINAL } },
	extractors: { action: { ...as('Action(ctx.step, string(view.place) + "/" + string(view.score))', 'Action', 'ctx', 'view'), returns: refTo('Action') } },
};

/**
 * Drift, made anew each time, so that a test may change it. The position moves
 * by 1 at each tick, and the step of each action is added to its actor's
 * score. An actor's view has the tens of the position and their own score, the
 * audience's the tens alone, and the revealed one the position itself and what
 * was drawn at the tick. It is over early once a score is 100. Its agent
 * draws a step from 0 to 3, and notes the view it chose from. It has nothing
 * to choose.
 */
export const drift = (): TestApp =>
	structuredClone({
		title: 'Drift',
		main,
		init,
		initialContext: { position: 0, drawn: 0, scores: [], order: [], untilOver: 0 },
		defaultConfig: {},
		configNames: {},
		agents: [{ name: 'Steps', agent, initialContext: { askedCount: 0, step: 0 }, ...nothingToChoose(AGENT_CONTEXT) }],
	});

/** Drift after `change`. */
export const changedDrift = (change: (app: Draft) => void): TestApp => changed({ app: drift(), change });

/** Drift whose rules divide by zero at the tick that takes the position to `position`. */
export const driftFailingAt = (position: number): TestApp =>
	changedDrift(({ main: { states } }) => states.start.assigns.push(assign({ field: 'position', value: as(`ctx.position / (ctx.position == ${position} ? 0 : 1)`, 'ctx') })));

/** Which extractor of an async app gives the views. */
export type ViewExtractor = 'views' | 'audienceView' | 'revealedView';

/** Drift whose views stay as they are but for a text that `extractor` gives, to actor 1 alone where it is `views`: that of `texts` at the position, from 0 at the start, and the last of them from then on. */
export const driftShowingTexts = ({ extractor, texts }: { readonly extractor: ViewExtractor; readonly texts: ReadonlyArray<string> }): TestApp =>
	changedDrift((app) => {
		for (const { $defs, context } of [app.main, app.init]) {
			Object.assign($defs, { View: objectOf({ place: INT, score: INT, text: STRING }) });
			Object.assign(context, objectOf({ ...context.properties, texts: listOf(STRING) }));
		}
		Object.assign(app.initialContext, { texts });
		const viewOf = (given: ViewExtractor): string => (given === extractor ? 'View(0, 0, ctx.texts[ctx.position < ctx.texts.size() ? ctx.position : ctx.texts.size() - 1])' : 'View(0, 0, "")');
		Object.assign(app.main.extractors.views, as(`actors.map(a, a == 1 ? ${viewOf('views')} : View(0, 0, ""))`, 'actors', 'ctx', 'View'));
		Object.assign(app.main.extractors.audienceView, as(viewOf('audienceView'), 'ctx', 'View'));
		Object.assign(app.main.extractors.revealedView, as(viewOf('revealedView'), 'ctx', 'View'));
	});

/** The action that adds `step` to its actor's score. */
export const stepBy = (step: number) => ({ step, note: '' });

/** What a test opens a session with; one of Drift among three actors that lasts 10 seconds unless it says otherwise. */
export interface AsyncOpenedWith {
	readonly app?: TestApp;
	readonly actorCount?: number;
	readonly seed?: number;
	readonly sessionMilliseconds?: number;
}

/** The tomaton of a session of `app`. */
export const asyncSessionTomatonOf = ({ app = drift(), actorCount = 3, sessionMilliseconds = 10_000 }: AsyncOpenedWith = {}) => given(makeAsyncSessionTomaton({ main: app.main, actorCount, sessionMilliseconds }));

/** The Effect that opens a sequencer in memory. */
export const openingTicks = (openedWith: AsyncOpenedWith = {}) => {
	const { app = drift(), actorCount = 3, seed = 5 } = openedWith;
	const { sessionSeed, orderSeed } = seedsOf({ seed, actorCount });
	return TickSequencer.open({ sessionTomaton: asyncSessionTomatonOf(openedWith), init: app.init, initialContext: app.initialContext, config: app.defaultConfig, seed: sessionSeed, orderSeed });
};

/** The Effect that opens a session in `database`. */
export const openingIn = ({ database, app = drift(), actorCount = 3, seed = 5, sessionMilliseconds = 10_000 }: AsyncOpenedWith & { readonly database: SessionDatabase }) =>
	AsyncSessionService.open({ database, app, config: app.defaultConfig, actorCount, seeds: seedsOf({ seed, actorCount }), sessionMilliseconds });

/** A session opened in a database in memory: the database, the service and the report of the start. */
export const startedAsyncSession = async (openedWith: AsyncOpenedWith = {}) => {
	const database = await emptyDatabase();
	return { database, ...given(openingIn({ database, ...openedWith })) };
};

/** What takes actions and performs ticks: a sequencer, or the service that holds one. */
type Ticking = Pick<AsyncSessionService, 'submit' | 'performTick'>;

/** Performs `count` ticks, each with the actions `sentAt` gives for its number, from 0, and gives their reports. */
export const performTicks = ({ ticking, count, sentAt = () => [] }: { readonly ticking: Ticking; readonly count: number; readonly sentAt?: (tick: number) => ReadonlyArray<ActorAction> }): ReadonlyArray<TickReport> =>
	Array.from({ length: count }, (_, tick) => {
		for (const actorAction of sentAt(tick)) {
			given(ticking.submit(actorAction));
		}
		return given(ticking.performTick());
	});

/** A whole session among agents alone, with no clock: each tick at once, and each agent that is due asked before it and answering at once. Gives every report. */
export const proceedAmongAgents = async (openedWith: AsyncOpenedWith & { readonly actorCount: number }): Promise<ReadonlyArray<TickReport>> => {
	const { database, service, tickReport } = await startedAsyncSession(openedWith);
	const { actorSeeds } = given(service.readSeeds());
	const agentActors = actorSeeds.map((seed, actorIndex) => given(AsyncAgentActorService.open({ database, actorIndex, actorCount: openedWith.actorCount, ...agentOfApp({ app: openedWith.app ?? drift(), agentNumber: 0 }), seed })));
	let agentPaces: ReadonlyArray<AgentPace> = agentActors.map((_, actorIndex) => ({ actorIndex, isAnswerOut: false, isFrozen: false }));
	const tickReports = [tickReport];
	const askAgent = (actorIndex: number): TomatonAction => {
		const view = given(service.readCurrentView(actorIndex));
		const agentActor = agentActors[actorIndex] as AsyncAgentActorService;
		return given(agentActor.chooseAction({ actorCount: agentActors.length, view }));
	};
	while (!given(service.readStanding()).isOver) {
		const { elapsedMilliseconds } = given(service.readStanding());
		const dueAgents = dueAgentsOf({ agentPaces, elapsedMilliseconds });
		for (const actorIndex of dueAgents) {
			given(service.submit({ actorIndex, action: askAgent(actorIndex) }));
		}
		agentPaces = agentPaces.map((agentPace) => (dueAgents.includes(agentPace.actorIndex) ? { ...agentPace, askedAtMilliseconds: elapsedMilliseconds } : agentPace));
		tickReports.push(given(service.performTick()));
	}
	return tickReports;
};
