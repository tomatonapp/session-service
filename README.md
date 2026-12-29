# `@tomatonapp/session-service`: the session service

A tomaton's session kept in a SQLite database and proceeded one call at a time, each call in one transaction.
It is what a keeper of sessions (the devkit, or a room on a server) stands on, in Node or in a Worker.

```sh
npm install github:tomatonapp/session-service
```

Changes from outside are not taken. A security problem is reported as [`SECURITY.md`](https://github.com/tomatonapp/session-service/blob/main/SECURITY.md) says.

`@tomatonapp/session-service` runs the rules of a tomaton app on version 2 ([`@tomatonapp/tomaton`](https://github.com/tomatonapp/tomaton/blob/main/README.md)) and keeps the session in a SQLite database between the calls that proceed it. `src/session/` proceeds a session and reads no database; the files beside it keep what it stores in tables with Drizzle, resume it for each call, and have it proceed. It is shaped for a room's Durable Object on the site, which runs each call in a call of its own; the devkit keeps a session the same way, in a SQLite file.

Not the session service's:

- **whether an app is valid.** It validates no file: an app's were validated before a session is opened, by [`@tomatonapp/tomaton-app`](https://github.com/tomatonapp/tomaton-app/blob/main/README.md). Nor does it know the app's manifest, so its caller holds the number of actors to it.
- **who an actor is** (a name, a person or an agent) and **when each actor is asked**. Those are its keeper's (the devkit, the site's room).

## Where things are

| File | Holds |
|---|---|
| `src/index.ts` | the entry; it lists every file in reading order |
| `src/schema.ts` | the five tables |
| `src/session_tables.ts` | making the tables, and `inTransaction` |
| `src/session_service.ts` | `SessionService`: one session in one database |
| `src/agent_actor_service.ts` | `AgentActorService`: one agent actor in one database |
| `src/live_session.ts` | `LiveSession`: what one actor, or the audience, is shown and may do now, and a session that is over revealed |
| `src/service_failures.ts` | `ServiceRefused`, a call refused before anything is applied |
| `src/session/action_sequencer.ts` | `ActionSequencer`: the actions submitted, a scene performed, and what it recorded |
| `src/session/session_tomaton.ts` | what is asked of `main.json` and `init.json`, and with which input |
| `src/session/agent_actor.ts` | `AgentActor`: an agent as an actor, with the context and the random state it kept |
| `src/session/session_record.ts`, `shown_session.ts` | the record of a session, and what one viewer may see of it |
| `src/session/limits.ts` | every limit a session is held to while it runs |
| `src/session/` | what these stand on: the seeds, the drawing, the checks of what an extractor gives, the sizes |
| `src/node/` | the second entry, `@tomatonapp/session-service/node`: a database on Node's own SQLite |
| `src/node/write_migrations_module.ts` | what the `migrations` scripts, the package's and the site's, run after drizzle-kit: a migrations folder's `migrations.ts` |
| `migrations/` | the package's migrations, written by drizzle-kit |

## The tables

- The session's four: `session_start` (one row, written once: `main.json`, the number of actors, the seeds), `session_standing` (one row: the scene, whether it is over or failed, who is active, the context, and the random states of the session and of the order), `submitted_action` (one row for each actor who submitted for the scene, emptied when the scene is performed) and `record_line` (the record, a row a line).
- `agent_actor`: one row for each agent actor, by its actor index.
- To the session's tables an actor is an index. Which actors have an agent is the keeper's to know.
- `init.json` and the initial context are used once, when the session is opened, and not kept.

## The calls

- `SessionService.open({ database, app: { main, init, initialContext }, actorCount, seeds, listeners })` opens a session in a database that has none; `SessionService.resume(database)` gives the service of the session a database holds. A keeper holds the service it resumed for as long as it runs, since resuming makes the tomaton again.
- `submit` writes a person's action for the scene and applies nothing; `submitAgentAction` does so with an agent's. `performScene` performs the scene, applying the actions submitted. `endSessionInFailure` ends the session in failure.
- `open`, `performScene` and `endSessionInFailure` give a **scene report** (`SceneReport`): the lines recorded, the live session of each listener, the scene the session is then at, the state of each actor yet to submit, and whether the session is over or failed.
- `AgentActorService.open({ database, actorIndex, agent, initialContext, seed })` opens an agent actor, and `chooseAction` chooses its action for a scene. What it gives is an `ActorAction`, which `submitAgentAction` takes.

## How a session proceeds

- **The start**: `init` proceeds the initial context, and the first views are extracted. A failure in it is a failure of `open`, which writes nothing, since there is no session yet to end in it.
- **A scene**: the actions are put in actor order and shuffled from the session's `orderSeed`, so who submitted first does not matter. For each, `main` proceeds, and `views`, `audienceViews` and `revealedViews` are extracted with the very input it was proceeded with. They are recorded as the app pushed them, one equal to the one before it too, since the app says what is a step.
- **After the scene**, and only then: who is active, whether the session is over, and its result. So nobody is shown the session in the middle of a scene.
- **Scenes are counted from 1.** Scene 0 is the start. Once the session is over, `scene` is one more than the scenes performed.
- **`info` is extracted only for whoever is given it**: each active actor, and each listener who is an actor.
- **Where an input is about nobody**, its `actorIndex` is -1, and where there is no action, it is an empty one: `false`, `""`, or the first text of an `enum` that a `maxLength` allows, an empty list, and 0, or the number nearest to it that the type's limits allow (`any_value.ts`). A `description` in a type changes nothing.
- **One random state for the session**, one for the order of the actions, and one for each agent actor. The session's is set before each call of the tomaton and kept only after one that succeeded. The same seeds and actions give the same record, and a session resumed between every two calls gives the record of one that was not.

## What is refused, and what ends a session

**`ActionRefused`** is what `submit` fails with, and the actor may send another action: `not_an_actor`, `not_active`, `scene_passed`, `session_over`, and `not_an_action` for what is not of the type `Action`, is past a limit of it (`minimum`, `maximum`, `maxLength`, `enum`, `maxItems`), or takes more than 10,000 bytes as JSON. An action against the rules is not refused: the rules take every action of the type.

**An agent's action that is no action is that agent's failure**: `submitAgentAction` fails with `ActorFailed`, as `chooseAction` does when the agent's rules fail or its action is too large. The keeper ends the session with it (`sessionFailureOfAgent`, `endSessionInFailure`), since an agent asked again would choose the same.

**A session ends in failure** (`SessionFailure`) as one of three types: `tomaton`, `actor` and `scene_limit`. The actions applied before stay applied and recorded. It is of the type `tomaton` when the rules fail, and for what no check of a file can find:

- `views` has not one list for each actor, or the start shows someone nothing;
- `activeActors` is empty while the session is not over, names someone who is no actor, or names one twice;
- `result` has not one score for each actor.

Its `path` begins with `main.` or `init.`, the file it is in. A message is recorded up to 2,000 characters.

**The limits** (`src/session/limits.ts`), each of which ends the session when it is reached:

| Limit | Value | Why |
|---|---|---|
| states one input goes through | 10,000 | rules may go round without end |
| a session's context | 1,000,000 bytes | it is kept in one row, of which a Durable Object's database takes 8 MB, and it is read and written at each scene |
| an agent's context | 500,000 bytes | its row holds the agent's JSON too, of up to 1 MB |
| a scene's line of the record | 1,900,000 bytes | it is one row too, with the views of every viewer for every action |
| views of one action, or of the start, for one viewer, or revealed | 20 | people sit through each of them |
| scenes of a session | 10,000 | actors may send to one another without end |

## What holds here

- **The caller runs each call in one transaction**: `inTransaction({ database, effect })`, handed the call as an Effect not run yet, with the caller's own writes beside it. The services hold nothing that changes, so a transaction rolled back leaves nothing in memory ahead of the database.
- **A call done twice changes nothing.** `chooseAction` for a scene it already chose an action for gives that action again.
- **A failure of the tomaton's rules while a scene is performed is not a failure of the call**: the session ends in it, is written, and the scene report says so in `failure`. A call refused before anything is applied is `ServiceRefused` and gives no scene report; a table holding what does not fit is `UnfitStoredSession`, and a `main.json` or an `agent.json` kept that no tomaton can be made of is `InvalidTomaton`.
- **Nobody is handed the record whole**: it holds every actor's views, and an action can say what the views hide. A viewer is given a live session, which holds their own views alone, their own info and their own submitted action, and the audience's holds the audience's views. Why a session failed is for the keeper, since it names places in the app's JSON.
- **The revealed views are given only once the session is over**: they hold everything that is hidden. They are asked for as `REVEALED` (-2), which `liveSessionOf` always refuses, whatever its caller checked, and `liveSessionOfFinishedRecord` alone gives. Whether the session is over is what the caller of that function knows. A session whose start gave none has none: it refuses then too, as `not_revealed`, and `hasRevealedViews` of a finished live session says which it is, for a page that offers them.
- **The `secret` line of a record is the service's**: the call that ends the session adds it, with every seed, right after the `end` or `failed`. The seeds stay on the server, since one that leaks gives away every draw still to come.
- **A record's order is part of its format**: `start`, a `scene` for each scene performed, `end` or `failed`, and last `secret`. A reader goes from the top, can stop anywhere, and finds a line by its `type`.
- **One list of migrations for each database, never two on one.** Drizzle's migrator keeps one table and runs only what is newer than the last it holds. So on the site each class of Durable Object has a list of its own, and `migrateSessionTables` is for a keeper whose one database holds everything (the devkit, the tests).
- **The entry imports nothing of Node's own**, so a Worker uses it as the devkit does; only `src/node/` imports from `node:`. A test checks it.
- **The entry exports the names its interface mentions**, those of `@tomatonapp/tomaton` among them, so a keeper needs no other package to spell them.
- **A session that is over needs no sequencer**: `liveSessionOfFinishedRecord` gives its live session from the record alone.
- `SessionService` and `AgentActorService` are classes a keeper makes and holds, not Effect's services. Everything else is plain data with functions that return Effects, but for `ActionSequencer` and `AgentActor`, which hold what changes in one call.

## Building and installing

- **The package is built to JavaScript and type declarations**, in `dist/`, which git ignores: `npm run build` (`tsc -p tsconfig.build.json`, which rewrites the `.ts` of each relative import to `.js`). `prepare` runs it, so npm builds the package when it installs it from git, and a clone is built by `npm install`. Node runs no `.ts` file inside `node_modules`, so an installed package runs what was built.
- The build's root is the package's folder, not `src/`, since `src/session_tables.ts` imports `migrations/migrations.ts`: `dist/` holds `src/` without its tests, and that module. An installed package holds `dist/` alone (`files`), so this README links to any other file of the package by its address on GitHub, which `src/test/markdown_links.test.ts` holds.
- **Each entry of `exports` names the built files, and the sources under the condition `tomatonapp-sources`**, which a linked copy (a workspace, or `npm link`) is resolved with, so it runs from its sources with no build between an edit and its effect ([`tomaton-app`'s `docs/architecture.md`](https://github.com/tomatonapp/tomaton-app/blob/main/docs/architecture.md) says how each tool is told). A tool that is not told it reads `dist/`, which is out of date or missing; `src/test/index.test.ts` checks that the two packages it stands on are read from their sources where they are linked, and from their builds where they are installed.
- **It names `@tomatonapp/tomaton` and `@tomatonapp/tomaton-app` by their repositories** (`github:tomatonapp/tomaton`), which npm fetches and builds when it installs this package.

## Commands and tests

- In a clone, `npm install` installs the two packages from their repositories and builds this package, and `npm run lint`, `npm run typecheck` and `npm test` are its three checks ([`tomaton`'s `CONVENTIONS.md`](https://github.com/tomatonapp/tomaton/blob/main/CONVENTIONS.md)), which `.github/workflows/check.yml` runs on every push.
- `npm run migrations` writes a migration from `schema.ts`, and then `migrations/migrations.ts` (`src/node/write_migrations_module.ts`), which holds the journal and each migration's SQL as text for Drizzle's migrator. A test fails when either is out of date. In the repository the packages are developed in, `npm run session-service:migrations` runs it from the root.
- `npm run build` builds the package.
- Every source file has a test file, in the `test` folder beside it. The tests run the small apps of `@tomatonapp/tomaton-app/test`, changed where a test needs it, in memory (`src/session/test/sessions.ts`) and on a database in memory (`src/test/services.ts`), and check that a session proceeded by the calls has the record of one proceeded straight through, that no viewer is given what is hidden from them, and that a call that fails leaves the database as it was.
