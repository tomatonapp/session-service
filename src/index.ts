/**
 * The session service: a session of a tomaton app kept in a SQLite database
 * between the calls that proceed it, as a room keeps one, with its front door,
 * the session service, and each agent actor's service. `session/` proceeds a
 * session on `@tomatonapp/tomaton` and reads no database; what is beside it
 * keeps the session in tables, and has it proceed one call at a time.
 *
 * It validates no file of an app: they were validated before a session is
 * opened, by `@tomatonapp/tomaton-app`.
 *
 * It imports nothing of Node's own, so a Worker uses it as the devkit does;
 * its entry `@tomatonapp/session-service/node` opens a database of Node's own.
 *
 * Reading order:
 *
 *   session/limits.ts             every limit a session is held to while it runs
 *   session/actors.ts             who acts, what they send, and how the session stands for one of them
 *   session/session_failure.ts    why a session fails, and what is refused before it could
 *   session/seeds.ts              the seeds of a session
 *   session/random_state.ts       the numbers a session draws from, as they are kept
 *   session/json_size.ts          how large a value is once it is kept
 *   session/action_size.ts        whether an action is too large
 *   session/any_value.ts          a value of a type, for an input that has none
 *   session/seeded_tomaton.ts     a tomaton with what it draws from, proceeded from one state to the next
 *   session/session_record.ts     the record of a session, line by line
 *   session/extracted_checks.ts   what must hold of what the extractors give
 *   session/session_tomaton.ts    the rules of a session, run: its start, an action, who is active, the result, an actor's info
 *   session/action_sequencer.ts   the sequencer: what is submitted, and a scene performed
 *   session/agent_actor.ts        an agent as an actor, which chooses its action
 *   session/shown_session.ts      a record as one actor or the audience is shown it, or revealed
 *   schema.ts                     the tables a session and its agent actors are kept in
 *   session_tables.ts             the database a session is kept in, an effect run in one transaction of it, and the making of its tables
 *   service_failures.ts           what a call is refused for, and a stored value that does not fit
 *   live_session.ts               a session as one actor is shown it while it goes on, and once it is over from its record alone
 *   agent_actor_service.ts        one agent actor kept in a database, which chooses its actor's action
 *   session_service.ts            the front door of one session kept in one database
 */
export { sessionStanding, sessionStart, agentActor, recordLine, submittedAction } from './schema.ts';
export { inTransaction, type SessionDatabase, MigrationFailed, type Migrations, migrateSessionTables, migrateTables } from './session_tables.ts';
export { SERVICE_REFUSALS, ServiceRefused, UnfitStoredSession } from './service_failures.ts';
export { type LiveSession, liveSessionOf, liveSessionOfFinishedRecord } from './live_session.ts';
export { sessionFailureOfAgent, AgentActorService } from './agent_actor_service.ts';
export { ACTION_REFUSALS, ActionRefused, type SessionApp, type SessionOpenedWith, SessionService, type SceneReport, type SceneStanding } from './session_service.ts';

export { ActionSequencerRefused } from './session/action_sequencer.ts';
export { type ActorAction, type ActorState, AUDIENCE, REVEALED, type TomatonAction } from './session/actors.ts';
export { ActorFailed } from './session/agent_actor.ts';
export { independentSeedsOf, rootSeedCountOf, Seeds, SeedsRefused, seedsOf } from './session/seeds.ts';
export { Refused, type SessionFailure } from './session/session_failure.ts';
export { type RecordLine, type SessionRecord, toJsonLines } from './session/session_record.ts';
export { readHasRevealedViews, RecordRefused, type ShownViews } from './session/shown_session.ts';

// The names of `@tomatonapp/tomaton` that the interface above mentions, as they are, so that whoever keeps a session needs no other package to spell them.
export { InvalidTomaton, TomatonFailed } from '@tomatonapp/tomaton';
