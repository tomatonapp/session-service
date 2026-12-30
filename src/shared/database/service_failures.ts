/**
 * What a call of the session service or of an agent actor's service is refused
 * for, and the failure of a value of a table that is not what is kept
 * there, which both services read their rows with.
 */
import { Data, Effect, Schema } from 'effect';
import type { Seeds } from '../tomaton/seeds.ts';

/** Why a call was refused. */
export const SERVICE_REFUSALS = [
	/** A session was to be opened in a database that has one. */
	'has_session',
	/** The database has no session. */
	'no_session',
	/** A scene was to be performed before every active actor had submitted. */
	'scene_not_ready',
	/** A session was to be opened with seeds that do not have one for each actor. */
	'seeds_do_not_match',
	/** An agent actor was to be opened in a database that has one of that actor. */
	'has_agent_actor',
	/** The database has no agent actor of that actor. */
	'no_agent_actor',
] as const;

export class ServiceRefused extends Schema.TaggedError<ServiceRefused>()('ServiceRefused', { reason: Schema.Literals(SERVICE_REFUSALS), message: Schema.String }) {}

/** A value of the database is not what is kept there: its table, and what its schema said of it. */
export class UnfitStoredSession extends Data.TaggedError('UnfitStoredSession')<{ readonly table: string; readonly message: string }> {}

/** Refuses a call for `reason`, in `message`'s words. */
export const refuse = ({ reason, message }: { readonly reason: (typeof SERVICE_REFUSALS)[number]; readonly message: string }) => Effect.fail(new ServiceRefused({ reason, message }));

/** Refuses seeds without one for each actor. */
export const checkSeeds = ({ seeds, actorCount }: { readonly seeds: Seeds; readonly actorCount: number }) =>
	seeds.actorSeeds.length === actorCount
		? Effect.void
		: refuse({ reason: 'seeds_do_not_match', message: `a session of ${actorCount} actors has a seed for each, and ${seeds.actorSeeds.length} were given` });

/** `value`, a value of `table`, read with `schema`; `UnfitStoredSession` when it is not what is kept there. */
export const readStored = <S extends Schema.Top & { readonly DecodingServices: never }>({ schema, value, table }: { readonly schema: S; readonly value: unknown; readonly table: string }) =>
	Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError((error) => new UnfitStoredSession({ table, message: error.message })));
