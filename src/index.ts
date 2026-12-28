/**
 * The session service: a session kept in a SQLite database between the calls
 * that proceed it, as a room keeps one, with its front door, the session
 * service, and each agent actor's service. `@tomatonapp/tomaton-v1` proceeds a session;
 * what is here keeps it in tables, and has it proceed one call at a time.
 *
 * It imports nothing of Node's own, so a Worker uses it as the devkit does;
 * its entry `@tomatonapp/session-service/node` opens a database of Node's own.
 *
 * Reading order:
 *
 *   schema.ts                the tables a session and its agent actors are kept in
 *   session_tables.ts        the database a session is kept in, an effect run in one transaction of it, and the making of its tables
 *   service_failures.ts      what a call is refused for, and a stored value that does not fit
 *   live_session.ts          a session as one actor is shown it while it goes on, and once it is over from its record alone
 *   agent_actor_service.ts   one agent actor kept in a database, which chooses its actor's action
 *   session_service.ts       the front door of one session kept in one database
 */
export { sessionStanding, sessionStart, agentActor, recordLine, submittedAction } from './schema.ts';
export { inTransaction, type SessionDatabase, MigrationFailed, type Migrations, migrateSessionTables, migrateTables } from './session_tables.ts';
export { SERVICE_REFUSALS, ServiceRefused, UnfitStoredSession } from './service_failures.ts';
export { type LiveSession, liveSessionOf, liveSessionOfFinishedRecord } from './live_session.ts';
export { sessionFailureOfAgent, AgentActorService } from './agent_actor_service.ts';
export { ACTION_REFUSALS, ActionRefused, type SessionOpenedWith, SessionService, type SceneReport, type SceneStanding } from './session_service.ts';

// The names of `@tomatonapp/tomaton-v1` that the interface above mentions, as they are, so that whoever keeps a session needs no other package to spell them.
export {
	type TomatonAction,
	TomatonFailed,
	independentSeedsOf,
	InvalidTomaton,
	InvalidAgent,
	InvalidReason,
	type SessionFailure,
	type SessionRecord,
	ActionSequencerRefused,
	ActorFailed,
	type ActorAction,
	type ActorState,
	readTomaton,
	readAgent,
	type RecordLine,
	RecordRefused,
	Refused,
	rootSeedCountOf,
	Seeds,
	SeedsRefused,
	seedsOf,
	toJsonLines,
	type ValidTomaton,
	type ValidAgent,
	AUDIENCE,
	type ShownViews,
} from '@tomatonapp/tomaton-v1';
