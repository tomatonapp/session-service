/**
 * The tables of the config (`sync_tables.ts`, and `async_tables.ts` beside
 * them) are what the migrations make: drizzle-kit, run
 * on a copy of `migrations/`, finds nothing to write, and the module the
 * migrator is handed holds every migration as it is; so a column changed
 * without `npm run migrations` fails here instead of on a database.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import drizzleConfig from '../../../drizzle.config.ts';

/** The session service's folder. */
const PACKAGE_FOLDER = fileURLToPath(new URL('../../..', import.meta.url));
const MIGRATIONS_FOLDER = join(PACKAGE_FOLDER, 'migrations');
/** The command `name` installed in the nearest `node_modules` above `folder`: the package's own, or that of the workspaces it is one of. */
const installedCommandAbove = ({ folder, name }: { readonly folder: string; readonly name: string }): string => {
	const command = join(folder, 'node_modules', '.bin', name);
	if (existsSync(command) || dirname(folder) === folder) {
		return command;
	}
	return installedCommandAbove({ folder: dirname(folder), name });
};
/** drizzle-kit's command. */
const DRIZZLE_KIT = installedCommandAbove({ folder: PACKAGE_FOLDER, name: 'drizzle-kit' });
/** What writes the module of the migrations after drizzle-kit. */
const MODULE_WRITER = join(PACKAGE_FOLDER, 'src', 'node', 'write_migrations_module.ts');

let copies: Array<string> = [];

afterEach(() => {
	for (const copy of copies) {
		rmSync(copy, { recursive: true, force: true });
	}
	copies = [];
});

/** A copy of `migrations/` in a folder of its own, removed after the test. */
const copyOfMigrations = (): string => {
	const copy = mkdtempSync(join(tmpdir(), 'session-service-migrations-'));
	copies.push(copy);
	cpSync(MIGRATIONS_FOLDER, join(copy, 'migrations'), { recursive: true });
	return copy;
};

/** Writes the package's config into `folder`, naming the package's tables, and the migrations of `folder`. */
const writeConfigIn = (folder: string): void => {
	const schema = [drizzleConfig.schema ?? []].flat().map((file) => join(PACKAGE_FOLDER, file));
	writeFileSync(join(folder, 'drizzle.config.json'), JSON.stringify({ dialect: 'sqlite', schema, out: './migrations' }));
};

/** The SQL files of the migrations folder in `folder`. */
const sqlFilesIn = (folder: string): ReadonlyArray<string> => readdirSync(folder).filter((file) => file.endsWith('.sql'));

describe('the tables', () => {
	it('are what the migrations make: drizzle-kit writes no migration for them', () => {
		const copy = copyOfMigrations();
		writeConfigIn(copy);
		execFileSync(DRIZZLE_KIT, ['generate'], {
			cwd: copy,
			stdio: ['ignore', 'pipe', 'pipe'],
			timeout: 60_000,
		});
		expect(sqlFilesIn(join(copy, 'migrations'))).toEqual(sqlFilesIn(MIGRATIONS_FOLDER));
	}, 90_000);

	it('are made by the module of the migrations as it is written from them', () => {
		const copy = copyOfMigrations();
		execFileSync(process.execPath, [MODULE_WRITER, join(copy, 'migrations')], { stdio: ['ignore', 'pipe', 'pipe'] });
		expect(readFileSync(join(copy, 'migrations', 'migrations.ts'), 'utf8')).toBe(readFileSync(join(MIGRATIONS_FOLDER, 'migrations.ts'), 'utf8'));
	});

	it('are the two files the config names, one of each type of session', () => {
		expect([drizzleConfig.schema, drizzleConfig.out]).toEqual([['./src/sync/sync_tables.ts', './src/async/async_tables.ts'], './migrations']);
	});
});
