/**
 * Writes the migrations of a folder drizzle-kit wrote as a TypeScript module,
 * `migrations.ts` in that folder: the journal and each migration's SQL as
 * text, which Drizzle's migrator is handed (`Migrations` of
 * `session_tables.ts`). A Worker and Node both import it, and neither imports
 * `.sql` as text. The package's `migrations` script runs it, and so does the
 * site's.
 *
 *   node src/node/write_migrations_module.ts <migrations folder>
 *
 * Ends with 0 when the module is written, 1 when a file of the folder cannot
 * be read or written, and 2 when no folder is given.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Console, Data, Effect } from 'effect';

/** The file this writes, in the migrations folder. */
export const MODULE_FILE = 'migrations.ts';

const USAGE = 'usage: node src/node/write_migrations_module.ts <migrations folder>';

/** The first line of the module, which says where it comes from. */
export const MODULE_HEADER =
	"/** The migrations of this folder, as Drizzle's migrator is handed them. Written by `src/node/write_migrations_module.ts` of `@tomatonapp/session-service` after drizzle-kit: do not edit. */";

/** One migration of drizzle-kit's journal, with the fields the migrator reads. */
type JournalEntry = { readonly idx: number; readonly when: number; readonly tag: string; readonly breakpoints: boolean };

/** The file at `path`, of a migrations folder, could not be read or written. */
export class MigrationsFileFailed extends Data.TaggedError('MigrationsFileFailed')<{ readonly path: string; readonly message: string }> {}

/** What `error`, thrown by Node or by `JSON.parse`, says. */
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The text of the file at `path`. */
const readText = (path: string): Effect.Effect<string, MigrationsFileFailed> =>
	Effect.try({
		try: () => readFileSync(path, 'utf8'),
		catch: (error) => new MigrationsFileFailed({ path, message: messageOf(error) }),
	});

/** The entries of the journal drizzle-kit keeps in `folder`, each with the fields the migrator reads alone. */
const readJournalEntries = (folder: string): Effect.Effect<ReadonlyArray<JournalEntry>, MigrationsFileFailed> => {
	const path = join(folder, 'meta', '_journal.json');
	return readText(path).pipe(
		Effect.flatMap((text) =>
			Effect.try({
				try: () => (JSON.parse(text) as { readonly entries: ReadonlyArray<JournalEntry> }).entries.map(({ idx, when, tag, breakpoints }) => ({ idx, when, tag, breakpoints })),
				catch: (error) => new MigrationsFileFailed({ path, message: messageOf(error) }),
			}),
		),
	);
};

/** The key the migrator finds a migration's SQL under: `m` and its index in four digits. */
const migrationKeyOf = (idx: number): string => `m${String(idx).padStart(4, '0')}`;

/** The text of the module of the migrations in `folder`. */
export const migrationsModuleTextOf = (folder: string): Effect.Effect<string, MigrationsFileFailed> =>
	Effect.gen(function* () {
		const entries = yield* readJournalEntries(folder);
		const keyedSql = yield* Effect.forEach(entries, ({ idx, tag }) => readText(join(folder, `${tag}.sql`)).pipe(Effect.map((sql) => [migrationKeyOf(idx), sql] as const)));
		const migrations = Object.fromEntries(keyedSql);
		return [MODULE_HEADER, `export const MIGRATIONS = ${JSON.stringify({ journal: { entries }, migrations }, null, '\t')};`, ''].join('\n');
	});

/** Writes the module of the migrations in `folder` into it, as `MODULE_FILE`. */
export const writeMigrationsModule = (folder: string): Effect.Effect<void, MigrationsFileFailed> =>
	migrationsModuleTextOf(folder).pipe(
		Effect.flatMap((text) => {
			const path = join(folder, MODULE_FILE);
			return Effect.try({
				try: () => writeFileSync(path, text),
				catch: (error) => new MigrationsFileFailed({ path, message: messageOf(error) }),
			});
		}),
	);

const main = Effect.gen(function* () {
	const [folder] = process.argv.slice(2);
	if (folder === undefined) {
		yield* Console.error(USAGE);
		return 2;
	}
	yield* writeMigrationsModule(folder);
	return 0;
}).pipe(Effect.catch((failure) => Console.error(`${failure.path}: ${failure.message}`).pipe(Effect.as(1))));

if (import.meta.main) {
	process.exit(Effect.runSync(main));
}
