/**
 * The session service: a session of a tomaton app kept in a SQLite database
 * between the calls that proceed it, as a room keeps one, with its front door,
 * the session service, and each agent actor's service. `shared/` runs an app's
 * rules and its agents, and holds the database; `sync/` is a session that goes
 * scene by scene: `sync/session/` proceeds it and reads no database, and what
 * is beside that keeps it in tables, and has it proceed one call at a time;
 * `async/` is one that goes tick by tick, divided the same way, which is held
 * in memory and saved as each second of it ends.
 *
 * It validates no file of an app: they were validated before a session is
 * opened, by `@tomatonapp/tomaton-app`.
 *
 * It imports nothing of Node's own, so a Worker uses it as the devkit does;
 * its entry `@tomatonapp/session-service/node` opens a database of Node's own.
 *
 * Reading order:
 *
 *   shared/rules/limits.ts               every limit a session is held to while it runs, whatever its type
 *   shared/actors/actors.ts              who acts, what they send, and how the session stands for one of them
 *   shared/rules/session_failure.ts      why a session fails, and what is refused before it could
 *   shared/tomaton/random_state.ts       the numbers a session draws from, as they are kept
 *   shared/tomaton/seeds.ts              the seeds of a session
 *   shared/tomaton/json_size.ts          how large a value is once it is kept
 *   shared/actors/action_size.ts         whether an action is too large
 *   shared/tomaton/any_value.ts          a value of a type, for an input that has none
 *   shared/tomaton/seeded_tomaton.ts     a tomaton with what it draws from, proceeded from one state to the next
 *   shared/rules/extracted_checks.ts     the views the extractors give, and what must hold of what they give
 *   shared/rules/session_tomaton.ts      the rules of a session, run: its start, an action, the result, an actor's info
 *   shared/actors/agent_actor.ts         an agent as an actor, which chooses its action
 *   shared/database/session_tables.ts    the database a session is kept in, an effect run in one transaction of it, and the making of its tables
 *   shared/database/service_failures.ts  what a call is refused for, and a stored value that does not fit
 *   sync/session/sync_limits.ts          the limits of a session that goes scene by scene
 *   sync/session/active_actors.ts        who is active in a state
 *   sync/session/session_record.ts       the record of a session, line by line
 *   sync/session/action_sequencer.ts     the sequencer: what is submitted, and a scene performed
 *   sync/session/shown_session.ts        a record as one actor or the audience is shown it, or revealed
 *   sync/sync_tables.ts                  the tables a session and its agent actors are kept in
 *   sync/live_session.ts                 a session as one actor is shown it while it goes on, and once it is over from its record alone
 *   sync/agent_actor_service.ts          one agent actor kept in a database, which chooses its actor's action
 *   sync/sync_session_service.ts         the front door of one session kept in one database
 *   async/session/async_limits.ts        the numbers of a session that goes tick by tick
 *   async/session/viewers.ts             who is shown such a session, and what each may be shown
 *   async/session/session_seconds.ts     what each viewer was shown in one second
 *   async/session/tick_rules.ts          the rules of such a session, run: its start, an action checked, a tick
 *   async/session/tick_sequencer.ts      the sequencer of ticks: the actions set, a tick performed, and its report
 *   async/session/agent_pace.ts          which agents are to be asked at a tick
 *   async/async_tables.ts                the tables such a session and its agent actors are kept in
 *   async/async_agent_actor_service.ts   one agent actor held in memory, which chooses its actor's action from a view
 *   async/async_session_service.ts       the front door of one such session
 */
export { sessionStanding, sessionStart, agentActor, recordLine, submittedAction } from './sync/sync_tables.ts';
export { inTransaction, type SessionDatabase, MigrationFailed, type Migrations, migrateSessionTables, migrateTables } from './shared/database/session_tables.ts';
export { SERVICE_REFUSALS, ServiceRefused, UnfitStoredSession } from './shared/database/service_failures.ts';
export { type LiveSession, liveSessionOf, liveSessionOfFinishedRecord } from './sync/live_session.ts';
export { sessionFailureOfAgent, AgentActorService } from './sync/agent_actor_service.ts';
export { ACTION_REFUSALS, ActionRefused, type SessionOpenedWith, SyncSessionService, type SceneReport, type SceneStanding } from './sync/sync_session_service.ts';

export { ActionSequencerRefused } from './sync/session/action_sequencer.ts';
export { type ActorAction, type ActorState, AUDIENCE, REVEALED, type TomatonAction } from './shared/actors/actors.ts';
export { ActorFailed } from './shared/actors/agent_actor.ts';
export { independentSeedsOf, rootSeedCountOf, Seeds, SeedsRefused, seedsOf } from './shared/tomaton/seeds.ts';
export { Refused, type SessionFailure } from './shared/rules/session_failure.ts';
export { type RecordLine, type SessionRecord, toJsonLines } from './sync/session/session_record.ts';
export { readHasRevealedViews, RecordRefused, type ShownViews } from './sync/session/shown_session.ts';
export type { SessionApp } from './shared/rules/session_tomaton.ts';

export { asyncAgentActor, asyncSecond, asyncSessionStanding, asyncSessionStart } from './async/async_tables.ts';
export { type AsyncSessionOpenedWith, AsyncSessionService, type KeptSecond, type TickStanding } from './async/async_session_service.ts';
export { AsyncAgentActorService } from './async/async_agent_actor_service.ts';
export { AGENT_QUESTION_INTERVAL_MILLISECONDS, SECOND_MILLISECONDS, TICK_MILLISECONDS } from './async/session/async_limits.ts';
export { type AgentPace, dueAgentsOf } from './async/session/agent_pace.ts';
export type { SecondLine } from './async/session/session_seconds.ts';
export type { TickReport } from './async/session/tick_sequencer.ts';
export { VIEWER_REFUSALS, ViewerRefused, type ViewerView } from './async/session/viewers.ts';

// The names of the other packages that the interface above mentions, as they are, so that whoever keeps a session needs no other package to spell them.
export { InvalidTomaton, TomatonFailed } from '@tomatonapp/tomaton';
export type { Config } from '@tomatonapp/tomaton-app';
