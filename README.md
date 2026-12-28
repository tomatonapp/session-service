# `@tomatonapp/session-service`: the session service

A tomaton's session kept in a SQLite database and proceeded one call at a time, each call in one transaction.
It is what a keeper of sessions (the devkit, or a room on a server) stands on, in Node or in a Worker.

```sh
npm install github:tomatonapp/session-service
```

Changes from outside are not taken. A security problem is reported as [`SECURITY.md`](https://github.com/tomatonapp/session-service/blob/main/SECURITY.md) says.

`@tomatonapp/session-service` keeps a session in a SQLite database between the calls that proceed it. `tomaton-v1/` proceeds a session in memory (the sequencer, the recorder, an agent actor, each stored as plain JSON and resumed from it); this package keeps those values in tables with Drizzle, resumes them for each call, and has them proceed. It is shaped for a room's Durable Object on the site, which runs each call in a call of its own; the devkit keeps a session the same way, in a SQLite file.

Not the session service's: who an actor is (a name, a person or an agent) and when each actor is asked. Those are its keeper's (the devkit, the site's room). How the layers of a session fit together is in [`tomaton-v1`'s `docs/architecture.md`](https://github.com/tomatonapp/tomaton-v1/blob/main/docs/architecture.md), and the classes it keeps in [`tomaton-v1/src/session/README.md`](https://github.com/tomatonapp/tomaton-v1/blob/main/src/session/README.md).

## Where things are

| File | Holds |
|---|---|
| `src/index.ts` | the entry; it lists every file in reading order |
| `src/schema.ts` | the five tables |
| `src/session_tables.ts` | making the tables, and `inTransaction` |
| `src/session_service.ts` | `SessionService`: one session in one database |
| `src/agent_actor_service.ts` | `AgentActorService`: one agent actor in one database |
| `src/live_session.ts` | `LiveSession`: what one actor, or the audience, is shown and may do now |
| `src/service_failures.ts` | `ServiceRefused`, a call refused before anything is applied |
| `src/node/` | the second entry, `@tomatonapp/session-service/node`: a database on Node's own SQLite |
| `src/node/write_migrations_module.ts` | what the `migrations` scripts, the package's and the site's, run after drizzle-kit: a migrations folder's `migrations.ts` |
| `migrations/` | the package's migrations, written by drizzle-kit |

## The tables

- The session's four: `session_start` (one row, written once: the tomaton, the number of actors, the seeds), `session_standing` (one row: the scene, whether it is over or failed, who is active, the stored state), `submitted_action` (one row for each actor who submitted for the scene, emptied when the scene is performed) and `record_line` (the record, a row a line).
- `agent_actor`: one row for each agent actor, by its actor index.
- To the session's tables an actor is an index. Which actors have an agent is the keeper's to know.

## How a session proceeds

- `SessionService.open` opens a session in a database that has none; `SessionService.resume` gives the service of the session a database holds. A keeper holds the service it resumed for as long as it runs, since resuming reads and checks the tomaton again.
- `submit` writes an actor's action for the scene and applies nothing. `performScene` performs the scene, applying the actions submitted. `endSessionInFailure` ends the session in failure.
- `open`, `performScene` and `endSessionInFailure` give a **scene report** (`SceneReport`): the lines recorded, the live session of each listener, the scene the session is then at, the state of each actor yet to submit, and whether the session is over or failed.
- `AgentActorService.chooseAction` chooses an agent actor's action for a scene. What it gives is an `ActorAction`, which `submit` takes.

## What holds here

- **The caller runs each call in one transaction**: `inTransaction({ database, effect })`, handed the call as an Effect not run yet, with the caller's own writes beside it. The services hold nothing that changes, so a transaction rolled back leaves nothing in memory ahead of the database.
- **A call done twice changes nothing.** `chooseAction` for a scene it already chose an action for gives that action again.
- **A failure of the tomaton's rules while a scene is performed is not a failure of the call**: the session ends in it, is written, and the scene report says so in `failure`. A call refused before anything is applied is `ServiceRefused` and gives no scene report; a table holding what does not fit is `UnfitStoredSession`.
- **The `secret` line of a record is the service's**: the call that ends the session adds it. The seeds stay on the server.
- **One list of migrations for each database, never two on one.** Drizzle's migrator keeps one table and runs only what is newer than the last it holds. So on the site each class of Durable Object has a list of its own, and `migrateSessionTables` is for a keeper whose one database holds everything (the devkit, the tests).
- **The entry imports nothing of Node's own**, so a Worker uses it as the devkit does; only `src/node/` imports from `node:`. A test checks it.
- **The entry exports again the names of `@tomatonapp/tomaton-v1` its interface mentions**, so a keeper needs no other package to spell them.
- **A session that is over needs no sequencer**: `liveSessionOfFinishedRecord` gives its live session from the record alone.
- `SessionService` and `AgentActorService` are classes a keeper makes and holds, not Effect's services. Everything else is plain data with functions that return Effects.

## Building and installing

- **The package is built to JavaScript and type declarations**, in `dist/`, which git ignores: `npm run build` (`tsc -p tsconfig.build.json`, which rewrites the `.ts` of each relative import to `.js`). `prepare` runs it, so npm builds the package when it installs it from git, and a clone is built by `npm install`. Node runs no `.ts` file inside `node_modules`, so an installed package runs what was built.
- The build's root is the package's folder, not `src/`, since `src/session_tables.ts` imports `migrations/migrations.ts`: `dist/` holds `src/` without its tests, and that module. An installed package holds `dist/` alone (`files`), so this README links to any other file of the package by its address on GitHub, which `src/test/markdown_links.test.ts` holds.
- **Each entry of `exports` names the built files, and the sources under the condition `tomatonapp-sources`**, which a linked copy (a workspace, or `npm link`) is resolved with, so it runs from its sources with no build between an edit and its effect ([`tomaton-v1`'s `docs/architecture.md`](https://github.com/tomatonapp/tomaton-v1/blob/main/docs/architecture.md) says how each tool is told). A tool that is not told it reads `dist/`, which is out of date or missing; `src/test/index.test.ts` checks that `@tomatonapp/tomaton-v1` is read from its sources where it is linked, and from its build where it is installed.
- **It names `@tomatonapp/tomaton-v1` by its repository** (`github:tomatonapp/tomaton-v1`), which npm fetches and builds when it installs this package.

## Commands and tests

- In a clone, `npm install` installs `@tomatonapp/tomaton-v1` from its repository and builds this package, and `npm run lint`, `npm run typecheck` and `npm test` are its three checks ([`tomaton-v1`'s `CONVENTIONS.md`](https://github.com/tomatonapp/tomaton-v1/blob/main/CONVENTIONS.md)), which `.github/workflows/check.yml` runs on every push.
- `npm run migrations` writes a migration from `schema.ts`, and then `migrations/migrations.ts` (`src/node/write_migrations_module.ts`), which holds the journal and each migration's SQL as text for Drizzle's migrator. A test fails when either is out of date. In the repository the packages are developed in, `npm run session-service:migrations` runs it from the root.
- `npm run build` builds the package.
- Every source file has a test file in `src/test/` (`src/node/test/` for the second entry). The tests run Pick Up, the small tomaton of `tomaton-v1/`'s tests, with its agent, both taken from `@tomatonapp/tomaton-v1/test`, on a database in memory (`src/test/services.ts`), and check that a session proceeded by the calls has the record of one proceeded straight through, and that a call that fails leaves the database as it was.
