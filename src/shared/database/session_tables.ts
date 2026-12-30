/**
 * The database a session is kept in, as Drizzle reads it, an effect run in one
 * transaction of it, and the making of its tables: from the package's own
 * migrations, for a keeper whose database holds nothing else, as the
 * devkit's and the tests' do, or from a keeper's own list, which holds the
 * package's tables beside its own, as a room's on the site does.
 */
import type { DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite';
import { migrate } from 'drizzle-orm/durable-sqlite/migrator';
import { Data, Effect, Exit } from 'effect';
import { MIGRATIONS } from '../../../migrations/migrations.ts';

/** A SQLite database a session is kept in: a Durable Object's storage, or a file of Node's, behind Drizzle's driver for a Durable Object. */
export type SessionDatabase = DrizzleSqliteDODatabase;

/** The tables could not be made, and why. */
export class MigrationFailed extends Data.TaggedError('MigrationFailed')<{ readonly message: string }> {}

/** What a transaction is rolled back with: the effect that failed, as it ended. */
class EffectEnded {
	readonly exit: Exit.Exit<unknown, unknown>;

	constructor(exit: Exit.Exit<unknown, unknown>) {
		this.exit = exit;
	}
}

/**
 * `effect`, a call of the session service, or several, with whatever its
 * keeper writes beside it, run at once in one transaction of `database`:
 * committed when it succeeds, and rolled back when it fails or dies, which
 * it then fails or dies with as it would have. `effect` must not wait.
 */
export const inTransaction = <Value, Failure>({ database, effect }: { readonly database: SessionDatabase; readonly effect: Effect.Effect<Value, Failure> }): Effect.Effect<Value, Failure> =>
	Effect.suspend(() => {
		try {
			return database.transaction(() => {
				const exit = Effect.runSyncExit(effect);
				if (Exit.isFailure(exit)) {
					throw new EffectEnded(exit);
				}
				return exit;
			});
		} catch (error) {
			if (error instanceof EffectEnded) {
				return error.exit as Exit.Exit<Value, Failure>;
			}
			throw error;
		}
	});

/** A list of migrations as Drizzle's migrator for a Durable Object is handed it: its journal, and each migration's SQL by its name. */
export type Migrations = Parameters<typeof migrate>[1];

/** Runs every migration of `migrations` that `database` has not run, in one transaction; a database that has run them all is left as it is. */
export const migrateTables = ({ database, migrations }: { readonly database: SessionDatabase; readonly migrations: Migrations }): Effect.Effect<void, MigrationFailed> =>
	Effect.tryPromise({
		try: () => migrate(database, migrations),
		catch: (error) => new MigrationFailed({ message: error instanceof Error ? error.message : String(error) }),
	});

/** Makes the tables a session is kept in, or those a database made earlier lacks, from the package's own migrations. */
export const migrateSessionTables = (database: SessionDatabase): Effect.Effect<void, MigrationFailed> => migrateTables({ database, migrations: MIGRATIONS });
