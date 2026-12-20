/**
 * Every relative link of the Markdown the package ships leads to a file it
 * ships, so that a guide read in `node_modules` sends its reader to nothing
 * that is missing there. What ships is what `files` of `package.json` names,
 * with what npm adds whatever it says; a source file is not shipped, and is
 * linked by its address on GitHub.
 */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, matchesGlob, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PACKAGE_FOLDER = fileURLToPath(new URL('../..', import.meta.url));

/** What npm puts in a package whatever its `files` says. */
const ALWAYS_SHIPPED = ['package.json', 'README.md', 'LICENSE'];

const SHIPPED_ENTRIES: ReadonlyArray<string> = [...ALWAYS_SHIPPED, ...JSON.parse(readFileSync(join(PACKAGE_FOLDER, 'package.json'), 'utf8')).files];

/** Whether npm ships `path`, a file or a folder of the package: an entry of `files` names it, holds it, or matches it. */
const isShipped = (path: string): boolean => SHIPPED_ENTRIES.some((entry) => path === entry || path.startsWith(`${entry}/`) || matchesGlob(path, entry));

/** The Markdown files npm ships, by their paths in the package. */
const SHIPPED_MARKDOWN = globSync('**/*.md', { cwd: PACKAGE_FOLDER, exclude: ['node_modules'] })
	.filter(isShipped)
	.sort();

/** `markdown` without its code, fenced or inline, where a link is only shown. */
const withoutCode = (markdown: string): string => markdown.replace(/^```[\s\S]*?^```/gmu, '').replace(/`[^`\n]*`/gu, '');

/** The path in the package each relative link of the Markdown file `file` leads to; a link with a scheme, or to a heading of the same file, is left out. */
const relativeLinkTargetsOf = (file: string): ReadonlyArray<string> =>
	[...withoutCode(readFileSync(join(PACKAGE_FOLDER, file), 'utf8')).matchAll(/\]\(([^)\s]+)\)/gu)]
		.map((found) => found[1] ?? '')
		.filter((link) => !/^[a-z][a-z0-9+.-]*:/iu.test(link) && !link.startsWith('#'))
		.map((link) => normalize(join(dirname(file), link.split('#')[0] ?? '')).replace(/\/$/u, ''));

describe('the Markdown the package ships', () => {
	it('is its README alone', () => {
		expect(SHIPPED_MARKDOWN).toEqual(['README.md']);
	});

	it.each(SHIPPED_MARKDOWN)('%s links only to what the package ships', (file) => {
		expect(relativeLinkTargetsOf(file).filter((target) => !existsSync(join(PACKAGE_FOLDER, target)) || !isShipped(target))).toEqual([]);
	});
});
