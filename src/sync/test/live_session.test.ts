/** A session as one actor, or the audience, is shown it while it goes on: their views of some lines of its record, and what that actor may do now; and once it is over, from its record alone. */
import { guess, ownNumber, PASS, take, type TestApp } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { type LiveSession, liveSessionOf, liveSessionOfFinishedRecord } from '../live_session.ts';
import type { ActionSequencer } from '../session/action_sequencer.ts';
import { type ActorAction, AUDIENCE, REVEALED } from '../../shared/actors/actors.ts';
import { seedsOf } from '../../shared/tomaton/seeds.ts';
import { type SessionRecord, secretLineOf } from '../session/session_record.ts';
import { shownViewsOf } from '../session/shown_session.ts';
import { resumedFrom } from '../../test/sessions.ts';
import { changedPickUp, everyoneActive, FAILS, given, proceededInMemory, TAKES_ONE } from '../../test/services.ts';

/** An actor of a session a test proceeds: a person, the agent that takes one card, or the agent that fails. */
type TestActor = 'person' | 'agent' | 'failing agent';

const AGENT_NUMBERS = { person: undefined, agent: TAKES_ONE, 'failing agent': FAILS } as const;

/** A session of Pick Up, or of `app`, among `actors`, from seed 1, proceeded in memory as far as the agents and the people's actions take it. */
const proceededWith = ({ actors, ...rest }: { readonly actors: ReadonlyArray<TestActor>; readonly app?: TestApp; readonly personActions?: ReadonlyArray<ActorAction> }): ActionSequencer =>
	proceededInMemory({ agentNumbers: actors.map((actor) => AGENT_NUMBERS[actor]), seed: 1, ...rest });

/** What `actorIndex` is shown of the session of `sequencer` now, with `record` as the lines it is made from (the whole record, unless a test gives others). */
const liveOf = ({ sequencer, actorIndex, record = sequencer.recorded }: { readonly sequencer: ActionSequencer; readonly actorIndex: number; readonly record?: SessionRecord }): LiveSession =>
	Effect.runSync(liveSessionOf({ sequencer, record, actorIndex }));

/** A person as actor 0 and an agent as actor 1: it waits for the person, who is first. */
const waitingForPerson = () => proceededWith({ actors: ['person', 'agent'] });

/** Everyone is active, with people as actors 0 and 1 and an agent as actor 2: the agent has submitted, and the scene waits for both people. */
const waitingForPeople = () => proceededWith({ actors: ['person', 'person', 'agent'], app: changedPickUp(everyoneActive) });

/** Two agents, who take the deck one card at a time. */
const finished = () => proceededWith({ actors: ['agent', 'agent'] });

/** Own Number between two people, who guess `guesses` one after the other: it is over after two. */
const ownNumberWith = (guesses: ReadonlyArray<ReturnType<typeof guess>>) =>
	proceededWith({ actors: ['person', 'person'], app: ownNumber(), personActions: guesses.map((action, actorIndex) => ({ actorIndex, action })) });

/** A person as actor 0 who takes a card, and an agent as actor 1, which fails once it is active. */
const failedWithPerson = () => proceededWith({ actors: ['person', 'failing agent'], personActions: [{ actorIndex: 0, action: take(1) }] });

describe('liveSessionOf', () => {
	it('gives a person their views of the record, the scene, that they are active, their info, and that the scene waits for them, side by side', () => {
		const sequencer = waitingForPerson();
		expect(liveOf({ sequencer, actorIndex: 0 })).toEqual({
			actorIndex: 0,
			views: shownViewsOf({ record: sequencer.recorded, actorIndex: 0 }),
			scene: 1,
			isActive: true,
			info: { isCurrentActor: true, deckSize: 6, myScore: 0 },
			awaitedActors: [0],
		});
	});

	it('gives an actor who is not active now their info all the same', () => {
		const live = liveOf({ sequencer: waitingForPerson(), actorIndex: 1 });
		expect([live.isActive, live.info]).toEqual([false, { isCurrentActor: false, deckSize: 6, myScore: 0 }]);
	});

	it('cuts the record down to what that actor may see, and says nothing of how it ended while it goes on', () => {
		const live = liveOf({ sequencer: waitingForPerson(), actorIndex: 0 });
		expect([live.actorIndex, live.views.length]).toEqual([0, 1]);
		expect(['result' in live, 'failed' in live, 'isOver' in live]).toEqual([false, false, false]);
	});

	it('says that an actor has submitted with the action they submitted, and no longer waits for them', () => {
		const sequencer = waitingForPeople();
		given(sequencer.submit({ actorIndex: 0, scene: sequencer.scene, action: take(1) }));
		const live = liveOf({ sequencer, actorIndex: 0 });
		expect([live.submittedAction, live.awaitedActors]).toEqual([take(1), [1]]);
	});

	it('has no submitted action for an actor who has not submitted, and still waits for them', () => {
		const sequencer = waitingForPeople();
		given(sequencer.submit({ actorIndex: 0, scene: sequencer.scene, action: take(1) }));
		const live = liveOf({ sequencer, actorIndex: 1 });
		expect(['submittedAction' in live, live.awaitedActors]).toEqual([false, [1]]);
	});

	it('gives the audience the audience views, nothing to send, no info, and no submitted action', () => {
		const live = liveOf({ sequencer: waitingForPeople(), actorIndex: AUDIENCE });
		expect([live.actorIndex, live.isActive, 'info' in live, 'submittedAction' in live, live.awaitedActors]).toEqual([AUDIENCE, false, false, false, [0, 1]]);
	});

	it('gives an agent actor what the agent is shown, and the action it submitted', () => {
		const live = liveOf({ sequencer: waitingForPeople(), actorIndex: 2 });
		expect([live.actorIndex, live.isActive, live.submittedAction]).toEqual([2, true, take(1)]);
	});

	it('says that a session is over with its result, and nothing to send and nobody waited for', () => {
		const live = liveOf({ sequencer: finished(), actorIndex: 0 });
		expect([live.result?.length, live.isActive, live.awaitedActors]).toEqual([2, false, []]);
	});

	it('says that a session failed with the scene it stopped in, and no result, nothing to send, no info, and nobody waited for', () => {
		const live = liveOf({ sequencer: failedWithPerson(), actorIndex: 0 });
		expect([live.result, live.failed, live.isActive, 'info' in live, live.awaitedActors]).toEqual([undefined, { scene: 2 }, false, false, []]);
	});

	it('says as its scene once the session is over one more than the scenes performed, as the counting gives it', () => {
		const sequencer = finished();
		const end = sequencer.recorded.find((line) => line.type === 'end');
		expect([liveOf({ sequencer, actorIndex: AUDIENCE }).scene, end?.type === 'end' && end.scenes]).toEqual([7, 6]);
	});

	it('gives a resumed sequencer the views of the whole record it is given, though it recorded nothing since', () => {
		const sequencer = proceededWith({ actors: ['person', 'person'], personActions: [{ actorIndex: 0, action: PASS }] });
		const resumed = resumedFrom({ sequencer });
		const live = liveOf({ sequencer: resumed, actorIndex: AUDIENCE, record: sequencer.recorded });
		expect([resumed.recorded.length, live.views.length, live.scene, live.awaitedActors]).toEqual([0, 2, 2, [1]]);
	});

	it('gives, from the lines one scene added, only the views they hold, and the rest as the session stands now', () => {
		const resumed = resumedFrom({ sequencer: proceededWith({ actors: ['person', 'person'] }) });
		given(resumed.submit({ actorIndex: 0, scene: resumed.scene, action: PASS }));
		given(resumed.performScene({ listeners: [] }));
		const live = liveOf({ sequencer: resumed, actorIndex: AUDIENCE });
		expect([live.views.map(({ scene }) => scene), live.scene, live.awaitedActors]).toEqual([[1], 2, [1]]);
	});

	it('gives the result only when the lines it is given hold the end', () => {
		const sequencer = finished();
		const withoutTheEnd = sequencer.recorded.filter((line) => line.type !== 'end');
		expect(['result' in liveOf({ sequencer, actorIndex: 0, record: withoutTheEnd }), liveOf({ sequencer, actorIndex: 0 }).result?.length]).toEqual([false, 2]);
	});

	it('needs no start line: whether the index is an actor is asked of the sequencer', () => {
		const sequencer = waitingForPerson();
		const record = sequencer.recorded.filter((line) => line.type !== 'start');
		expect(liveOf({ sequencer, actorIndex: 1, record }).views).toHaveLength(0);
	});

	it('refuses the revealed views while the session goes on, and once it is over too, since the whole record alone gives them', () => {
		for (const sequencer of [ownNumberWith([]), ownNumberWith([guess(1), guess(1)])]) {
			expect(Effect.runSync(Effect.flip(liveSessionOf({ sequencer, record: sequencer.recorded, actorIndex: REVEALED })))).toMatchObject({ _tag: 'RecordRefused', reason: 'not_revealed' });
		}
	});

	it.each([5, -3, 0.5])('refuses %d, an index the session does not have, as showing a record does', (actorIndex) => {
		const sequencer = waitingForPerson();
		const refused = Effect.runSync(Effect.flip(liveSessionOf({ sequencer, record: sequencer.recorded, actorIndex })));
		expect(refused).toMatchObject({ _tag: 'RecordRefused', reason: 'not_an_actor', message: `there is no actor ${actorIndex} in a session of 2; the audience asks with -1` });
	});
});

/** The whole record of the session of `sequencer`, which is over, with the `secret` line last, as whoever keeps the session adds it. */
const wholeRecordOf = (sequencer: ActionSequencer): SessionRecord => [...sequencer.recorded, secretLineOf(seedsOf({ seed: 1, actorCount: sequencer.actorCount }))];

/** What `actorIndex` is shown of the session `record` holds the whole of. */
const finishedOf = ({ record, actorIndex }: { readonly record: SessionRecord; readonly actorIndex: number }): LiveSession => Effect.runSync(liveSessionOfFinishedRecord({ record, actorIndex }));

/** `liveSession` as a session read from its record alone has it: without its info, and saying that it has no revealed views. */
const asFinishedWithNothingRevealed = ({ info: _info, ...liveSession }: LiveSession): LiveSession => ({ ...liveSession, hasRevealedViews: false });

describe('liveSessionOfFinishedRecord', () => {
	it.each([0, 1, AUDIENCE])('gives actor %d of a session over by its result what the sequencer gives them, but their info, and says it has nothing to reveal', (actorIndex) => {
		const sequencer = finished();
		expect(finishedOf({ record: wholeRecordOf(sequencer), actorIndex })).toEqual(asFinishedWithNothingRevealed(liveOf({ sequencer, actorIndex })));
	});

	it('gives a session that failed what the sequencer gives, the scene it stopped in and no result', () => {
		const sequencer = failedWithPerson();
		const shown = finishedOf({ record: wholeRecordOf(sequencer), actorIndex: 0 });
		expect([shown, shown.failed]).toEqual([asFinishedWithNothingRevealed(liveOf({ sequencer, actorIndex: 0 })), { scene: 2 }]);
	});

	it('gives every view of the whole session, nobody active or awaited, no info and no submitted action', () => {
		const sequencer = finished();
		const shown = finishedOf({ record: wholeRecordOf(sequencer), actorIndex: 1 });
		expect([shown.views, shown.isActive, shown.awaitedActors, 'info' in shown, 'submittedAction' in shown]).toEqual([
			shownViewsOf({ record: sequencer.recorded, actorIndex: 1 }),
			false,
			[],
			false,
			false,
		]);
	});

	it('gives the revealed views of a session that has them, every number of every view, and says to any viewer that it has them', () => {
		const record = wholeRecordOf(ownNumberWith([guess(1), guess(1)]));
		const numbers = [0, 1].map((actorIndex) => finishedOf({ record, actorIndex }).views[0]?.views[0]).map((view) => (view as { readonly myNumber: number }).myNumber);
		const shown = finishedOf({ record, actorIndex: REVEALED });
		expect(shown.views).toEqual([0, 1, 2].map((guessCount) => ({ scene: guessCount, views: [{ guessCount, myNumber: 0, numbers }] })));
		expect([shown.actorIndex, shown.isActive, shown.awaitedActors, shown.result?.length, 'info' in shown]).toEqual([REVEALED, false, [], 2, false]);
		expect([0, 1, AUDIENCE, REVEALED].map((actorIndex) => finishedOf({ record, actorIndex }).hasRevealedViews)).toEqual([true, true, true, true]);
	});

	it('gives the revealed views of the scenes performed of a session that failed', () => {
		const sequencer = ownNumberWith([guess(1)]);
		given(sequencer.endSessionInFailure({ type: 'actor', actorIndex: 1, path: 'agent.states.start', message: 'no such key' }));
		const shown = finishedOf({ record: wholeRecordOf(sequencer), actorIndex: REVEALED });
		expect([shown.views.map(({ scene }) => scene), shown.failed]).toEqual([[0, 1], { scene: 2 }]);
	});

	it('refuses the revealed views of a session that has none', () => {
		const refused = Effect.runSync(Effect.flip(liveSessionOfFinishedRecord({ record: wholeRecordOf(finished()), actorIndex: REVEALED })));
		expect([refused.reason, refused.message]).toEqual(['not_revealed', 'this session has no revealed views: its app gives none']);
	});

	it.each([2, -3, 0.5])('refuses %d, an index the session does not have, by its start line', (actorIndex) => {
		const refused = Effect.runSync(Effect.flip(liveSessionOfFinishedRecord({ record: wholeRecordOf(finished()), actorIndex })));
		expect([refused._tag, refused.reason]).toEqual(['RecordRefused', 'not_an_actor']);
	});

	it('refuses a record without its start line', () => {
		const record = wholeRecordOf(finished()).filter((line) => line.type !== 'start');
		const refused = Effect.runSync(Effect.flip(liveSessionOfFinishedRecord({ record, actorIndex: 0 })));
		expect([refused._tag, refused.reason]).toEqual(['RecordRefused', 'no_start']);
	});
});

describe('awaitedActors', () => {
	it('is each actor who is active and has not submitted, in actor order, whoever chooses their actions', () => {
		const sequencer = proceededWith({ actors: ['person', 'person', 'person'], app: changedPickUp(everyoneActive) });
		given(sequencer.submit({ actorIndex: 1, scene: sequencer.scene, action: PASS }));
		expect(liveOf({ sequencer, actorIndex: AUDIENCE }).awaitedActors).toEqual([0, 2]);
	});

	it('leaves out an actor who is not active now', () => {
		// Actor 0 is active, and actors 1 and 2 are not.
		expect(liveOf({ sequencer: proceededWith({ actors: ['person', 'person', 'person'] }), actorIndex: AUDIENCE }).awaitedActors).toEqual([0]);
	});
});
