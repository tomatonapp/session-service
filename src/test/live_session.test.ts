/** A session as one actor, or the audience, is shown it while it goes on: their views of some lines of its record, and what that actor may do now; and once it is over, from its record alone. */
import { ActionSequencer, type SessionRecord, SessionRecorder, type ActorAction, secretLineOf, seedsOf, AUDIENCE, shownViewsOf } from '@tomatonapp/tomaton-v1';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { type LiveSession, liveSessionOf, liveSessionOfFinishedRecord } from '../live_session.ts';
import { type Draft, given, PASS, runnable, proceededInMemory, take, validTaker } from './services.ts';

/** An actor of a session a test proceeds: a person, the small agent, or the small agent after a change. */
type TestActor = 'person' | 'agent' | ((agent: Draft) => void);

/** A session proceeded in memory: its sequencer, and the recorder that watched it from the start. */
interface Proceeded {
	readonly sequencer: ActionSequencer;
	readonly recorder: SessionRecorder;
}

/** The small tomaton where everyone is active, whoever `context.currentActorIndex` names. */
const everyoneActive = (tomaton: Draft) => {
	tomaton.mainFunction.states.start.activeActors = 'actors';
};

/** The small agent whose rules fail whenever it takes cards. */
const failsToTake = (agent: Draft) => {
	agent.mainFunction.states.take.assigns[0].value = 'context.counts[9]';
};

/** A session of the small tomaton after `tomaton` among `actors`, from seed 1, proceeded in memory as far as the agents and the people's actions take it. */
const proceededWith = ({ actors, tomaton: change, personActions = [] }: { readonly actors: ReadonlyArray<TestActor>; readonly tomaton?: (tomaton: Draft) => void; readonly personActions?: ReadonlyArray<ActorAction> }): Proceeded => {
	const tomaton = runnable(change);
	const agents = actors.map((actor) => (actor === 'person' ? undefined : validTaker({ tomaton, ...(typeof actor === 'function' ? { change: actor } : {}) })));
	const { sequencer, recorder } = proceededInMemory({ tomaton, agents, seeds: seedsOf({ seed: 1, actorCount: actors.length }), personActions });
	return { sequencer, recorder };
};

/** `proceeded` stored and resumed, with a recorder that records only what happens from then on. */
const resumedOf = ({ proceeded, tomaton }: { readonly proceeded: Proceeded; readonly tomaton: (tomaton: Draft) => void }): Proceeded => {
	const recorder = SessionRecorder.resume({ stored: proceeded.recorder.stored });
	const sequencer = given(ActionSequencer.resume({ tomaton: runnable(tomaton), stored: proceeded.sequencer.stored, recorder }));
	recorder.watch(sequencer.progressStore);
	return { sequencer, recorder };
};

/** What `actorIndex` is shown of `proceeded` now, with `record` as the lines it is made from (the whole record, unless a test gives others). */
const liveOf = ({ proceeded, actorIndex, record = proceeded.recorder.record }: { readonly proceeded: Proceeded; readonly actorIndex: number; readonly record?: SessionRecord }): LiveSession =>
	Effect.runSync(liveSessionOf({ sequencer: proceeded.sequencer, record, actorIndex }));

/** A person as actor 0 and the small agent as actor 1: it waits for the person, whom `context.currentActorIndex` names. */
const waitingForPerson = (): Proceeded => proceededWith({ actors: ['person', 'agent'] });

/** The small tomaton where everyone is active, with people as actors 0 and 1 and the small agent as actor 2: the agent has submitted, and the scene waits for both people. */
const waitingForPeople = (): Proceeded => proceededWith({ actors: ['person', 'person', 'agent'], tomaton: everyoneActive });

/** A person as actor 0 who takes a card, and the small agent as actor 1, which fails once it is active. */
const failedWithPerson = (): Proceeded => proceededWith({ actors: ['person', failsToTake], personActions: [{ actorIndex: 0, action: take(1) }] });

describe('liveSessionOf', () => {
	it('gives a person their views of the record, the scene, that they are active, their info, and that the scene waits for them, side by side', () => {
		const proceeded = waitingForPerson();
		expect(liveOf({ proceeded, actorIndex: 0 })).toEqual({
			actorIndex: 0,
			views: shownViewsOf({ record: proceeded.recorder.record, actorIndex: 0 }),
			scene: 1,
			isActive: true,
			info: { isCurrentActor: true, deckSize: 6, myScore: 0 },
			awaitedActors: [0],
		});
	});

	it('gives an actor who is not active now their info all the same', () => {
		const live = liveOf({ proceeded: waitingForPerson(), actorIndex: 1 });
		expect([live.isActive, live.info]).toEqual([false, { isCurrentActor: false, deckSize: 6, myScore: 0 }]);
	});

	it('cuts the record down to what that actor may see, and says nothing of how it ended while it goes on', () => {
		const live = liveOf({ proceeded: waitingForPerson(), actorIndex: 0 });
		expect([live.actorIndex, live.views.length]).toEqual([0, 1]);
		expect(['result' in live, 'failed' in live, 'isOver' in live]).toEqual([false, false, false]);
	});

	it('says that an actor has submitted with the action they submitted, and no longer waits for them', () => {
		const proceeded = waitingForPeople();
		given(proceeded.sequencer.submit({ actorIndex: 0, scene: proceeded.sequencer.scene, action: take(1) }));
		const live = liveOf({ proceeded, actorIndex: 0 });
		expect([live.submittedAction, live.awaitedActors]).toEqual([take(1), [1]]);
	});

	it('has no submitted action for an actor who has not submitted, and still waits for them', () => {
		const proceeded = waitingForPeople();
		given(proceeded.sequencer.submit({ actorIndex: 0, scene: proceeded.sequencer.scene, action: take(1) }));
		const live = liveOf({ proceeded, actorIndex: 1 });
		expect(['submittedAction' in live, live.awaitedActors]).toEqual([false, [1]]);
	});

	it('gives the audience the audience views, nothing to send, no info, and no submitted action', () => {
		const live = liveOf({ proceeded: waitingForPeople(), actorIndex: AUDIENCE });
		expect([live.actorIndex, live.isActive, 'info' in live, 'submittedAction' in live, live.awaitedActors]).toEqual([AUDIENCE, false, false, false, [0, 1]]);
	});

	it('gives an agent actor what the agent is shown, and the action it submitted', () => {
		const live = liveOf({ proceeded: waitingForPeople(), actorIndex: 2 });
		expect([live.actorIndex, live.isActive, live.submittedAction]).toEqual([2, true, take(3)]);
	});

	it('says that a session is over with its result, and nothing to send and nobody waited for', () => {
		const live = liveOf({ proceeded: proceededWith({ actors: ['agent', 'agent'] }), actorIndex: 0 });
		expect([live.result?.length, live.isActive, live.awaitedActors]).toEqual([2, false, []]);
	});

	it('says that a session failed with the scene it stopped in, and no result, nothing to send, no info, and nobody waited for', () => {
		const live = liveOf({ proceeded: failedWithPerson(), actorIndex: 0 });
		expect([live.result, live.failed, live.isActive, 'info' in live, live.awaitedActors]).toEqual([undefined, { scene: 2 }, false, false, []]);
	});

	it('says as its scene once the session is over one more than the scenes performed, as the counting gives it', () => {
		const proceeded = proceededWith({ actors: ['agent', 'agent'] });
		const end = proceeded.recorder.record.find((line) => line.type === 'end');
		expect([liveOf({ proceeded, actorIndex: AUDIENCE }).scene, end?.type === 'end' && end.scenes]).toEqual([3, 2]);
	});

	it('gives a resumed sequencer the views of the whole record it is given, though its recorder recorded only what happened since', () => {
		const proceeded = proceededWith({ actors: ['person', 'person'], personActions: [{ actorIndex: 0, action: PASS }] });
		const resumed = resumedOf({ proceeded, tomaton: () => {} });
		const live = liveOf({ proceeded: resumed, actorIndex: AUDIENCE, record: proceeded.recorder.record });
		expect([resumed.recorder.record.length, live.views.length, live.scene, live.awaitedActors]).toEqual([0, 2, 2, [1]]);
	});

	it('gives, from the lines one scene added, only the views they hold, and the rest as the session stands now', () => {
		const resumed = resumedOf({ proceeded: proceededWith({ actors: ['person', 'person'] }), tomaton: () => {} });
		given(resumed.sequencer.submit({ actorIndex: 0, scene: resumed.sequencer.scene, action: PASS }));
		given(resumed.sequencer.performScene());
		const live = liveOf({ proceeded: resumed, actorIndex: AUDIENCE });
		expect([live.views.map(({ scene }) => scene), live.scene, live.awaitedActors]).toEqual([[1], 2, [1]]);
	});

	it('gives the result only when the lines it is given hold the end', () => {
		const proceeded = proceededWith({ actors: ['agent', 'agent'] });
		const withoutTheEnd = proceeded.recorder.record.filter((line) => line.type !== 'end');
		expect(['result' in liveOf({ proceeded, actorIndex: 0, record: withoutTheEnd }), liveOf({ proceeded, actorIndex: 0 }).result?.length]).toEqual([false, 2]);
	});

	it('needs no start line: whether the index is an actor is asked of the sequencer', () => {
		const proceeded = waitingForPerson();
		const record = proceeded.recorder.record.filter((line) => line.type !== 'start');
		expect(liveOf({ proceeded, actorIndex: 1, record }).views).toHaveLength(0);
	});

	it.each([5, -2, 0.5])('refuses %d, an index the session does not have, as showing a record does', (actorIndex) => {
		const proceeded = waitingForPerson();
		const refused = Effect.runSync(Effect.flip(liveSessionOf({ sequencer: proceeded.sequencer, record: proceeded.recorder.record, actorIndex })));
		expect([refused._tag, refused.reason, refused.message]).toEqual(['RecordRefused', 'not_an_actor', `there is no actor ${actorIndex} in a session of 2; the audience asks with -1`]);
	});
});

/** The whole record of the session of `proceeded`, which is over, with the `secret` line last, as whoever keeps the session adds it. */
const wholeRecordOf = (proceeded: Proceeded): SessionRecord => [...proceeded.recorder.record, secretLineOf(seedsOf({ seed: 1, actorCount: proceeded.sequencer.actorCount }))];

/** What `actorIndex` is shown of the session `record` holds the whole of. */
const finishedOf = ({ record, actorIndex }: { readonly record: SessionRecord; readonly actorIndex: number }): LiveSession => Effect.runSync(liveSessionOfFinishedRecord({ record, actorIndex }));

/** `liveSession` without its info, which a session read from its record alone does not have. */
const withoutInfo = ({ info: _info, ...liveSession }: LiveSession): LiveSession => liveSession;

describe('liveSessionOfFinishedRecord', () => {
	it.each([0, 1, AUDIENCE])('gives actor %d of a session over by its result what the sequencer gives them, but their info', (actorIndex) => {
		const proceeded = proceededWith({ actors: ['agent', 'agent'] });
		expect(finishedOf({ record: wholeRecordOf(proceeded), actorIndex })).toEqual(withoutInfo(liveOf({ proceeded, actorIndex })));
	});

	it('gives a session that failed what the sequencer gives, the scene it stopped in and no result', () => {
		const proceeded = failedWithPerson();
		const finished = finishedOf({ record: wholeRecordOf(proceeded), actorIndex: 0 });
		expect([finished, finished.failed]).toEqual([liveOf({ proceeded, actorIndex: 0 }), { scene: 2 }]);
	});

	it('gives every view of the whole session, nobody active or awaited, no info and no submitted action', () => {
		const proceeded = proceededWith({ actors: ['agent', 'agent'] });
		const finished = finishedOf({ record: wholeRecordOf(proceeded), actorIndex: 1 });
		expect([finished.views, finished.isActive, finished.awaitedActors, 'info' in finished, 'submittedAction' in finished]).toEqual([
			shownViewsOf({ record: proceeded.recorder.record, actorIndex: 1 }),
			false,
			[],
			false,
			false,
		]);
	});

	it.each([2, -2, 0.5])('refuses %d, an index the session does not have, by its start line', (actorIndex) => {
		const refused = Effect.runSync(Effect.flip(liveSessionOfFinishedRecord({ record: wholeRecordOf(proceededWith({ actors: ['agent', 'agent'] })), actorIndex })));
		expect([refused._tag, refused.reason]).toEqual(['RecordRefused', 'not_an_actor']);
	});

	it('refuses a record without its start line', () => {
		const record = wholeRecordOf(proceededWith({ actors: ['agent', 'agent'] })).filter((line) => line.type !== 'start');
		const refused = Effect.runSync(Effect.flip(liveSessionOfFinishedRecord({ record, actorIndex: 0 })));
		expect([refused._tag, refused.reason]).toEqual(['RecordRefused', 'no_start']);
	});
});

describe('awaitedActors', () => {
	it('is each actor who is active and has not submitted, in actor order, whoever chooses their actions', () => {
		const proceeded = proceededWith({ actors: ['person', 'person', 'person'], tomaton: everyoneActive });
		given(proceeded.sequencer.submit({ actorIndex: 1, scene: proceeded.sequencer.scene, action: PASS }));
		expect(liveOf({ proceeded, actorIndex: AUDIENCE }).awaitedActors).toEqual([0, 2]);
	});

	it('leaves out an actor who is not active now', () => {
		// Actor 0 is active, and actors 1 and 2 are not.
		expect(liveOf({ proceeded: proceededWith({ actors: ['person', 'person', 'person'] }), actorIndex: AUDIENCE }).awaitedActors).toEqual([0]);
	});
});
