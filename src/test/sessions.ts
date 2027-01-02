/** What the tests of `shared/` and `sync/` share: sessions of the test apps of `@tomatonapp/tomaton-app`, changed where a test needs it, and proceeded in memory. */
import type { CelValue } from '@tomatonapp/tomaton';
import type { Config, RandomState } from '@tomatonapp/tomaton-app';
import { type Draft, pickUp, type TestApp } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { ActionSequencer } from '../sync/session/action_sequencer.ts';
import type { ActorState, TomatonAction } from '../shared/actors/actors.ts';
import { AgentActor } from '../shared/actors/agent_actor.ts';
import { makeSeededTomaton } from '../shared/tomaton/seeded_tomaton.ts';
import type { SessionRecord } from '../sync/session/session_record.ts';
import { makeSessionTomaton, type SessionTomaton } from '../shared/rules/session_tomaton.ts';

/** What an Effect gives, when it must succeed. */
export const given = <Value, Failure>(effect: Effect.Effect<Value, Failure>): Value => Effect.runSync(effect);

/** What an Effect fails with, when it must fail. */
export const failureOf = <Value, Failure>(effect: Effect.Effect<Value, Failure>): Failure => Effect.runSync(Effect.flip(effect));

/** What an agent actor of a sync session is given to choose its action from `state`. */
export const chosenFromState = ({ actorIndex, actorCount, info }: ActorState) => ({ actorIndex, actorCount, chosenFrom: { info: info as CelValue } });

/** The Effect that opens an agent actor in memory, from the JSON of its agent's files. */
export const openingAgentActor = ({ agent, init, ...openedWith }: {
	readonly agent: unknown;
	readonly init: unknown;
	readonly initialContext: unknown;
	readonly config: Config;
	readonly actorIndex: number;
	readonly actorCount: number;
	readonly seed: ReadonlyArray<number>;
}) => AgentActor.open({ agent: given(makeSeededTomaton(agent)), init: given(makeSeededTomaton(init)), ...openedWith });

/** An expression, with the names it uses. */
export const as = (expression: string, ...scope: ReadonlyArray<string>) => ({ expression, scope });

/** `app` after `change`. Nothing in it is one object with anything else in it, as types are in a test app, so a change is of what it names alone. */
export const changed = ({ app, change }: { readonly app: TestApp; readonly change: (app: Draft) => void }): TestApp => {
	const copy = JSON.parse(JSON.stringify(app));
	change(copy);
	return copy;
};

/** Pick Up after `change`. */
export const changedPickUp = (change: (app: Draft) => void): TestApp => changed({ app: pickUp(), change });

/** Pick Up, whose expression at `name` of the extractors is `expression`, which uses `scope`. */
export const pickUpExtracting = ({ name, expression, scope }: { readonly name: string; readonly expression: string; readonly scope: ReadonlyArray<string> }): TestApp =>
	changedPickUp(({ main }) => Object.assign(main.extractors[name], { expression, scope }));

/** Pick Up where everyone is active until it is over. */
export const everyoneActive = (app: Draft): void => {
	Object.assign(app.main.extractors.activeActors, as('size(ctx.deck) == 0 || ctx.actionCount >= 20 ? [] : actors', 'ctx', 'actors'));
};

/** Pick Up whose rules divide by zero on an action that takes three cards. */
export const failsOnThree = ({ main }: Draft): void => {
	main.states.start.assigns.push({ path: as('ctx.toTake', 'ctx'), value: as('ctx.toTake / (action.count == 3 ? 0 : 1)', 'ctx', 'action') });
};

/** Pick Up whose rules draw who is next. */
export const drawsWhoIsNext = ({ main }: Draft): void => {
	main.states.goOn.assigns[0].value = as('random(0, size(actors) - 1)', 'random', 'actors');
};

/** Pick Up whose rules go round without end in a state that has `assigns`. */
export const goesRound = (assigns: ReadonlyArray<unknown>): TestApp =>
	changedPickUp(({ main }) => {
		main.states.start.next = as('to.around', 'to');
		main.states.around = { assigns, next: as('to.around', 'to') };
	});

/** Assigns a deck twice as large. */
export const DOUBLES_DECK = { path: as('ctx.deck', 'ctx'), value: as('ctx.deck + ctx.deck', 'ctx') };

/** The tomaton of a session of `app`. */
export const sessionTomatonOf = ({ app, actorCount }: { readonly app: TestApp; readonly actorCount: number }): SessionTomaton => given(makeSessionTomaton({ main: app.main, actorCount }));

/** What a test opens a sequencer with; a session of Pick Up among three actors unless it says otherwise. */
export interface OpenedWith {
	readonly app?: TestApp;
	readonly actorCount?: number;
	readonly seed?: ReadonlyArray<number>;
	readonly orderSeed?: ReadonlyArray<number>;
	readonly sceneLimit?: number;
}

/** The Effect that opens a sequencer. */
export const opening = ({ app = pickUp(), actorCount = 3, seed = [7, 0, 0, 0], orderSeed = [7, 1, 0, 0], ...rest }: OpenedWith) =>
	ActionSequencer.open({ sessionTomaton: sessionTomatonOf({ app, actorCount }), init: app.init, initialContext: app.initialContext, config: app.defaultConfig, seed, orderSeed, ...rest });

export const opened = (openedWith: OpenedWith = {}): ActionSequencer => given(opening(openedWith));

/** `sequencer` stored as JSON and resumed, for a session of `app`. */
export const resumedFrom = ({ sequencer, app = pickUp() }: { readonly sequencer: ActionSequencer; readonly app?: TestApp }): ActionSequencer =>
	given(ActionSequencer.resume({ sessionTomaton: sessionTomatonOf({ app, actorCount: sequencer.actorCount }), stored: JSON.parse(JSON.stringify(sequencer.stored)) }));

/** What some actors send, each by their index. */
export type Submitted = ReadonlyArray<readonly [actorIndex: number, action: TomatonAction]>;

/** Submits each for the scene the session is at. */
export const submitAll = ({ sequencer, submitted }: { readonly sequencer: ActionSequencer; readonly submitted: Submitted }): void => {
	for (const [actorIndex, action] of submitted) {
		given(sequencer.submit({ actorIndex, scene: sequencer.scene, action }));
	}
};

/** Submits each, and performs the scene. */
export const performSceneOf = ({ sequencer, submitted, listeners = [] }: { readonly sequencer: ActionSequencer; readonly submitted: Submitted; readonly listeners?: ReadonlyArray<number> }): void => {
	submitAll({ sequencer, submitted });
	given(sequencer.performScene({ listeners }));
};

/** What each line of a record is, in order. */
export const typesOf = (record: SessionRecord): ReadonlyArray<string> => record.map(({ type }) => type);

/** The actions applied in a record, each as its actor and what they sent. */
export const appliedIn = (record: SessionRecord): Submitted => record.flatMap((line) => (line.type === 'scene' ? line.actions.map(({ actorIndex, action }) => [actorIndex, action] as const) : []));

/** The random state a sequencer's tomaton draws from next. */
export const randomOf = (sequencer: ActionSequencer): RandomState => sequencer.stored.random;
