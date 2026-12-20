/** The module of a migrations folder, as the package's `migrations` script and the site's write it, and the program that writes it. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Effect } from 'effect';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../../migrations/migrations.ts';
import { MODULE_FILE, MODULE_HEADER, MigrationsFileFailed, migrationsModuleTextOf, writeMigrationsModule } from '../write_migrations_module.ts';

const PROGRAM = fileURLToPath(new URL('../write_migrations_module.ts', import.meta.url));
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../migrations', import.meta.url));

let folders: Array<string> = [];

afterEach(() => {
	for (const folder of folders) {
		rmSync(folder, { recursive: true, force: true });
	}
	folders = [];
});

/** A migrations folder as drizzle-kit writes one, with two migrations, in a folder of its own removed after the test. */
const writeMigrationsFolder = (): string => {
	const folder = mkdtempSync(join(tmpdir(), 'session-service-module-'));
	folders.push(folder);
	mkdirSync(join(folder, 'meta'));
	const journal = {
		version: '7',
		dialect: 'sqlite',
		entries: [
			{ idx: 0, version: '6', when: 1000, tag: '0000_first', breakpoints: true },
			{ idx: 1, version: '6', when: 1001, tag: '0001_second', breakpoints: true },
		],
	};
	writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal));
	writeFileSync(join(folder, '0000_first.sql'), 'CREATE TABLE `one` (`id` integer);\n');
	writeFileSync(join(folder, '0001_second.sql'), 'CREATE TABLE `two` (`id` integer);\n');
	return folder;
};

/** A folder of its own with no journal in it, removed after the test. */
const emptyFolder = (): string => {
	const folder = mkdtempSync(join(tmpdir(), 'session-service-module-'));
	folders.push(folder);
	return folder;
};

/** Evaluates a module's text as JavaScript, its one `export const` made a return. */
const migrationsIn = (text: string): unknown => new Function(text.replace('export const MIGRATIONS =', 'return'))();

describe('migrationsModuleTextOf', () => {
	it("gives the header, then the journal's entries with the fields the migrator reads and each migration's SQL under its key", () => {
		const text = Effect.runSync(migrationsModuleTextOf(writeMigrationsFolder()));
		expect(text.split('\n')[0]).toBe(MODULE_HEADER);
		expect(migrationsIn(text)).toEqual({
			journal: {
				entries: [
					{ idx: 0, when: 1000, tag: '0000_first', breakpoints: true },
					{ idx: 1, when: 1001, tag: '0001_second', breakpoints: true },
				],
			},
			migrations: { m0000: 'CREATE TABLE `one` (`id` integer);\n', m0001: 'CREATE TABLE `two` (`id` integer);\n' },
		});
	});

	it("is the package's own module for the package's migrations", () => {
		const text = Effect.runSync(migrationsModuleTextOf(MIGRATIONS_FOLDER));
		expect(text).toBe(readFileSync(join(MIGRATIONS_FOLDER, MODULE_FILE), 'utf8'));
		expect(migrationsIn(text)).toEqual(MIGRATIONS);
	});

	it('fails with the path of a file it cannot read', () => {
		const folder = emptyFolder();
		const failure = Effect.runSync(Effect.flip(migrationsModuleTextOf(folder)));
		expect(failure).toBeInstanceOf(MigrationsFileFailed);
		expect(failure.path).toBe(join(folder, 'meta', '_journal.json'));
	});
});

describe('writeMigrationsModule', () => {
	it('writes the module into the folder', () => {
		const folder = writeMigrationsFolder();
		Effect.runSync(writeMigrationsModule(folder));
		expect(readFileSync(join(folder, MODULE_FILE), 'utf8')).toBe(Effect.runSync(migrationsModuleTextOf(folder)));
	});
});

describe('the program', () => {
	/** Runs the program with `words`, and gives how it ended and what it printed. */
	const run = (words: ReadonlyArray<string>) => {
		const ran = spawnSync(process.execPath, [PROGRAM, ...words], { encoding: 'utf8' });
		return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
	};

	it('writes the module of the folder given and ends with 0', () => {
		const folder = writeMigrationsFolder();
		expect(run([folder])).toEqual({ status: 0, stdout: '', stderr: '' });
		expect(readFileSync(join(folder, MODULE_FILE), 'utf8').split('\n')[0]).toBe(MODULE_HEADER);
	});

	it('says which file it cannot read and ends with 1', () => {
		const folder = emptyFolder();
		const ran = run([folder]);
		expect(ran.status).toBe(1);
		expect(ran.stderr).toContain(`${join(folder, 'meta', '_journal.json')}: `);
	});

	it('prints its usage and ends with 2 when no folder is given', () => {
		expect(run([])).toEqual({ status: 2, stdout: '', stderr: 'usage: node src/node/write_migrations_module.ts <migrations folder>\n' });
	});
});
