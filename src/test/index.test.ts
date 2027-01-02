/** What the package gives to code outside it. */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tomaton from '@tomatonapp/tomaton';
import { pickUp, take } from '@tomatonapp/tomaton-app/test';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };
import * as sessionService from '../index.ts';
import { IN_MEMORY, openSessionDatabase } from '../node/index.ts';

/** Whether a file's text imports from one of Node's own modules (`node:fs`, `node:path`, ...). */
const isImportingFromNode = (file: string): boolean => /(?:\bfrom|\bimport)\s*\(?\s*['"]node:/.test(readFileSync(file, 'utf8'));

/** The files a file imports by a relative path, each by its whole path. */
const relativeImportsOf = (file: string): ReadonlyArray<string> =>
	[...readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.[^'"]+)['"]/g)].map(([, specifier = '']) => join(dirname(file), specifier));

/** Every source file in `folder`, by its path from it, the `test` folders left out. */
const sourceFilesIn = (folder: string): ReadonlyArray<string> =>
	readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !file.split(sep).includes('test'));

/** The folder `node_modules/<name>` of the nearest folder from `folder` up that has one, where Node finds the package `name`. */
const folderInNodeModules = ({ name, folder }: { readonly name: string; readonly folder: string }): string => {
	const found = join(folder, 'node_modules', name);
	if (existsSync(found) || dirname(folder) === folder) {
		return found;
	}
	return folderInNodeModules({ name, folder: dirname(folder) });
};

/** Whether the package `name` is linked here (a workspace, or `npm link`), and so read from its sources: its folder in `node_modules` is a link to a folder outside it. */
const isLinkedPackage = (name: string): boolean => lstatSync(folderInNodeModules({ name, folder: fileURLToPath(new URL('../..', import.meta.url)) })).isSymbolicLink();

/** Where a file an entry was resolved to is: among a package's sources (`src/`, `.ts`), in its build (`dist/`, `.js`), or elsewhere. */
const readFromOf = (file: string): 'sources' | 'build' | 'elsewhere' => {
	if (/[/\\]src[/\\][^]*\.ts$/u.test(file)) {
		return 'sources';
	}
	if (/[/\\]dist[/\\][^]*\.js$/u.test(file)) {
		return 'build';
	}
	return 'elsewhere';
};

/** The names the package exports again from `@tomatonapp/tomaton`, as they are. */
const FROM_TOMATON = ['TomatonFailed', 'InvalidTomaton'] as const;

/** The names of `async/` the package exports. */
const FROM_ASYNC = [
	'asyncAgentActor',
	'asyncSecond',
	'asyncSessionStanding',
	'asyncSessionStart',
	'AsyncAgentActorService',
	'AsyncSessionService',
	'AGENT_QUESTION_INTERVAL_MILLISECONDS',
	'SECOND_MILLISECONDS',
	'TICK_MILLISECONDS',
	'dueAgentsOf',
	'VIEWER_REFUSALS',
	'ViewerRefused',
];

/** The names of `shared/` and `sync/session/` the package exports. */
const FROM_SESSION = ['independentSeedsOf', 'ActionSequencerRefused', 'ActorFailed', 'RecordRefused', 'Refused', 'rootSeedCountOf', 'Seeds', 'seedsOf', 'SeedsRefused', 'toJsonLines', 'AUDIENCE', 'readHasRevealedViews', 'REVEALED'];

/** Has each agent actor the scene waits for choose its action and performs the scene once it is ready, through what the package exports alone, until the session is over or waits for an actor without an agent. */
const proceedWithExports = ({ service, agentActorServices }: { readonly service: sessionService.SyncSessionService; readonly agentActorServices: ReadonlyMap<number, sessionService.AgentActorService> }) =>
	Effect.gen(function* () {
		for (;;) {
			const standing: sessionService.SceneStanding = yield* service.readSceneStanding();
			if (standing.isSceneReady) {
				yield* service.performScene({ listeners: [] });
				continue;
			}
			if (standing.isOver || !standing.actorsYetToSubmit.some((actorIndex) => agentActorServices.has(actorIndex))) {
				return standing;
			}
			for (const state of yield* service.readActorStatesYetToSubmit()) {
				const agentActorService = agentActorServices.get(state.actorIndex);
				if (agentActorService !== undefined) {
					const actorAction: sessionService.ActorAction = yield* agentActorService.chooseAction({ scene: standing.scene, state });
					yield* service.submitAgentAction({ ...actorAction, scene: standing.scene });
				}
			}
		}
	});

describe('@tomatonapp/session-service', () => {
	it('exports the tables, their making, what a call is refused for, the live session, the services of each type of session and what they refuse, and the names their interface mentions', () => {
		expect(Object.keys(sessionService).sort()).toEqual(
			[
				'sessionStanding',
				'sessionStart',
				'agentActor',
				'recordLine',
				'submittedAction',
				'inTransaction',
				'MigrationFailed',
				'migrateSessionTables',
				'migrateTables',
				'SERVICE_REFUSALS',
				'ServiceRefused',
				'UnfitStoredSession',
				'liveSessionOf',
				'liveSessionOfFinishedRecord',
				'sessionFailureOfAgent',
				'AgentActorService',
				'ACTION_REFUSALS',
				'ActionRefused',
				'SyncSessionService',
				...FROM_SESSION,
				...FROM_ASYNC,
				...FROM_TOMATON,
			].sort(),
		);
	});

	it('exports again the names of @tomatonapp/tomaton as they are, so that a failure is told apart the same way whichever package it is imported from', () => {
		expect(FROM_TOMATON.filter((name) => sessionService[name] !== tomaton[name])).toEqual([]);
	});

	it("has two entries: the session service, and Node's database for it; each names its built files, and its sources under the condition `tomatonapp-sources`", () => {
		expect(packageJson.exports).toEqual({
			'.': { 'tomatonapp-sources': './src/index.ts', types: './dist/src/index.d.ts', default: './dist/src/index.js' },
			'./node': { 'tomatonapp-sources': './src/node/index.ts', types: './dist/src/node/index.d.ts', default: './dist/src/node/index.js' },
		});
	});

	it.each([
		{ name: '@tomatonapp/tomaton', entries: ['@tomatonapp/tomaton'] },
		{ name: '@tomatonapp/tomaton-app', entries: ['@tomatonapp/tomaton-app', '@tomatonapp/tomaton-app/test'] },
	])('reads $name from its sources where it is linked, not from what its build wrote, and from its build where it is installed', ({ name, entries }) => {
		const expected = isLinkedPackage(name) ? 'sources' : 'build';
		for (const entry of entries) {
			const file = fileURLToPath(import.meta.resolve(entry));
			expect({ readFrom: readFromOf(file), isThere: existsSync(file) }, entry).toEqual({ readFrom: expected, isThere: true });
		}
	});

	it('imports nothing of version 1', () => {
		const sourceFolder = fileURLToPath(new URL('..', import.meta.url));
		expect(sourceFilesIn(sourceFolder).filter((file) => readFileSync(join(sourceFolder, file), 'utf8').includes('-v1'))).toEqual([]);
	});

	it("has no file outside its entry for Node that imports from Node's own modules, so a Worker may import it", () => {
		const sourceFolder = fileURLToPath(new URL('..', import.meta.url));
		const sourceFiles = sourceFilesIn(sourceFolder);
		const importingFromNode = sourceFiles.filter((file) => isImportingFromNode(join(sourceFolder, file)));
		expect(sourceFiles.length).toBeGreaterThan(5);
		expect([importingFromNode.length > 0, importingFromNode.filter((file) => !file.startsWith(`node${sep}`))]).toEqual([true, []]);
	});

	it.each([
		{ folder: 'shared', others: ['sync', 'async'] },
		{ folder: 'sync', others: ['async'] },
		{ folder: 'async', others: ['sync'] },
	])('has no file of `$folder/` that imports from $others, so that what a session of any type stands on knows none, and neither type knows the other', ({ folder, others }) => {
		const folderOf = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
		const files = sourceFilesIn(folderOf(folder)).map((file) => join(folderOf(folder), file));
		expect(files.length).toBeGreaterThan(5);
		expect(files.filter((file) => relativeImportsOf(file).some((imported) => others.some((other) => imported.startsWith(`${folderOf(other)}${sep}`))))).toEqual([]);
	});

	it('proceeds a session with a person in a database through what it exports alone, so that whoever keeps one, a room on a server included, does it the same way', async () => {
		const database = await Effect.runPromise(openSessionDatabase(IN_MEMORY));
		const app = pickUp();
		const [agent] = app.agents;
		const agents = [undefined, agent, agent];
		const proceeded = Effect.gen(function* () {
			const rootSeeds = Array.from({ length: sessionService.rootSeedCountOf(agents.length) }, (_, place) => place * 104729);
			const seeds: sessionService.Seeds = yield* sessionService.independentSeedsOf({ actorCount: agents.length, rootSeeds });
			const opened = yield* sessionService.SyncSessionService.open({ database, app, config: app.defaultConfig, actorCount: agents.length, seeds, listeners: [] });
			const started: sessionService.SceneReport = opened.sceneReport;
			const agentActorServices = new Map<number, sessionService.AgentActorService>();
			for (const [actorIndex, one] of agents.entries()) {
				if (one !== undefined) {
					const seed = seeds.actorSeeds[actorIndex] ?? [];
					agentActorServices.set(actorIndex, yield* sessionService.AgentActorService.open({
						database,
						actorIndex,
						actorCount: agents.length,
						agent: one.agent,
						init: one.init,
						initialContext: one.initialContext,
						config: one.defaultConfig,
						seed,
					}));
				}
			}
			const services = { service: opened.service, agentActorServices };
			const before = yield* proceedWithExports(services);
			yield* opened.service.submit({ actorIndex: 0, scene: before.scene, action: take(3) });
			const between = yield* proceedWithExports(services);
			yield* opened.service.submit({ actorIndex: 0, scene: between.scene, action: take(1) });
			const after = yield* proceedWithExports(services);
			const live: sessionService.LiveSession = yield* opened.service.readLiveSession(sessionService.AUDIENCE);
			return { started, before, after, live };
		});
		const { started, before, after, live } = Effect.runSync(proceeded);
		expect([started.actorStatesYetToSubmit.map(({ actorIndex }) => actorIndex), before.actorsYetToSubmit]).toEqual([[0], [0]]);
		expect([after.scene, after.isOver, live.views.length > 1]).toEqual([5, true, true]);
		expect(database.select({ actorIndex: sessionService.agentActor.actorIndex }).from(sessionService.agentActor).all()).toEqual([{ actorIndex: 1 }, { actorIndex: 2 }]);
	});
});
