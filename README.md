# `@tomatonapp/session-service`: the session service

A tomaton's session kept in a SQLite database and proceeded one call at a time, each call in one transaction.
It is what a keeper of sessions (the devkit, or a room on a server) stands on, in Node or in a Worker.

```sh
npm install github:tomatonapp/session-service
```

Changes from outside are not taken. A security problem is reported as [`SECURITY.md`](https://github.com/tomatonapp/session-service/blob/main/SECURITY.md) says.

`@tomatonapp/session-service` runs the rules of a tomaton app on version 2 ([`@tomatonapp/tomaton`](https://github.com/tomatonapp/tomaton/blob/main/README.md)) and keeps the session in a SQLite database between the calls that proceed it. Its sources are in three parts. `src/shared/` runs an app's rules, for a session of any type. `src/sync/` is the session of an app of type `sync`, which goes scene by scene: its `session/` proceeds a session and reads no database, and the files beside it keep what it stores in tables with Drizzle, resume it for each call, and have it proceed. `src/async/` is the session of an app of type `async`, which goes tick by tick, whoever sent something ([below](#a-session-that-goes-tick-by-tick)): it is divided the same way, but it is held in memory between calls and saved once a second. It is shaped for a room's Durable Object on the site, which runs each call in a call of its own; the devkit keeps a session the same way, in a SQLite file.

Not the session service's:

- **whether an app is valid.** It validates no file: an app's were validated before a session is opened, by [`@tomatonapp/tomaton-app`](https://github.com/tomatonapp/tomaton-app/blob/main/README.md). Nor does it know the app's manifest, so its caller holds the number of actors to it, and an async session's length.
- **who an actor is** (a name, a person or an agent) and **when each actor is asked**. Those are its keeper's (the devkit, the site's room), and so are a clock, a timer and a time limit.

## Where things are

| File | Holds |
|---|---|
| `src/index.ts` | the entry; it lists every file in reading order |
| `src/shared/` | what a session of any type stands on; nothing in it knows a scene or a tick |
| `src/shared/tomaton/` | a tomaton run with what it draws from: the seeds, the drawing, the sizes |
| `src/shared/actors/` | who acts and what they send, and `AgentActor`: an agent as an actor, with the context and the random state it kept |
| `src/shared/rules/session_tomaton.ts` | what is asked of `main.json` and `init.json`, and with which input |
| `src/shared/rules/` | beside it: the checks of what an extractor gives, why a session fails, and `limits.ts`, the limits of a session of any type |
| `src/shared/database/session_tables.ts` | making the tables, and `inTransaction` |
| `src/shared/database/service_failures.ts` | `ServiceRefused`, a call refused before anything is applied |
| `src/sync/` | the session of an app of type `sync`, which goes scene by scene |
| `src/sync/sync_tables.ts` | the five tables |
| `src/sync/sync_session_service.ts` | `SyncSessionService`: one session in one database |
| `src/sync/agent_actor_service.ts` | `AgentActorService`: one agent actor in one database |
| `src/sync/live_session.ts` | `LiveSession`: what one actor, or the audience, is shown and may do now, and a session that is over revealed |
| `src/sync/session/action_sequencer.ts` | `ActionSequencer`: the actions submitted, a scene performed, and what it recorded |
| `src/sync/session/active_actors.ts` | who is active in a scene, and what must hold of them |
| `src/sync/session/session_record.ts`, `shown_session.ts` | the record of a session, and what one viewer may see of it |
| `src/sync/session/sync_limits.ts` | the limits of a session that goes scene by scene |
| `src/async/` | the session of an app of type `async`, which goes tick by tick |
| `src/async/async_tables.ts` | its four tables |
| `src/async/async_session_service.ts` | `AsyncSessionService`: one session held in memory, saved in one database |
| `src/async/async_agent_actor_service.ts` | `AsyncAgentActorService`: one agent actor held in memory, saved in one database |
| `src/async/session/tick_sequencer.ts` | `TickSequencer`: the actions set, a tick performed, and its report |
| `src/async/session/tick_rules.ts` | what is asked of an async app's `main.json` and `init.json`, and with which input |
| `src/async/session/session_seconds.ts`, `viewers.ts` | what each viewer was shown in one second, and who may be shown what |
| `src/async/session/agent_pace.ts` | which agents are to be asked at a tick |
| `src/async/session/async_limits.ts` | how long a tick is, the time between two questions of one agent, and how much one viewer is shown in one second |
| `src/node/` | the second entry, `@tomatonapp/session-service/node`: a database on Node's own SQLite |
| `src/node/write_migrations_module.ts` | what the `migrations` scripts, the package's and the site's, run after drizzle-kit: a migrations folder's `migrations.ts` |
| `migrations/` | the package's migrations, written by drizzle-kit |

## The tables

These are a sync session's; an async session's are apart from them, in [its own part](#a-session-that-goes-tick-by-tick).

- The session's four: `session_start` (one row, written once: `main.json`, the number of actors, the seeds), `session_standing` (one row: the scene, whether it is over or failed, who is active, the context, and the random states of the session and of the order), `submitted_action` (one row for each actor who submitted for the scene, emptied when the scene is performed) and `record_line` (the record, a row a line).
- `agent_actor`: one row for each agent actor, by its actor index.
- To the session's tables an actor is an index. Which actors have an agent is the keeper's to know.
- `init.json`, the initial context and the config are used once, when the session is opened, and not kept: what `init.json` made of them is in the context, which is. So it is with an agent's three, when its agent actor is opened.

## The calls

These are a sync session's.

- `SyncSessionService.open({ database, app: { main, init, initialContext }, config, actorCount, seeds, listeners })` opens a session in a database that has none, prepared with `config`, what was chosen for it, `{}` for an app with nothing to choose; `SyncSessionService.resume(database)` gives the service of the session a database holds. A keeper holds the service it resumed for as long as it runs, since resuming makes the tomaton again.
- `submit` writes a person's action for the scene and applies nothing; `submitAgentAction` does so with an agent's. `performScene` performs the scene, applying the actions submitted. `endSessionInFailure` ends the session in failure.
- `open`, `performScene` and `endSessionInFailure` give a **scene report** (`SceneReport`): the lines recorded, the live session of each listener, the scene the session is then at, the state of each actor yet to submit, and whether the session is over or failed.
- `AgentActorService.open({ database, actorIndex, actorCount, agent, init, initialContext, config, seed })` opens an agent actor from the JSON of its agent's `agent.json`, `init.json` and `initial-context.json`, with `config`, what was chosen for that actor, and `chooseAction` chooses its action for a scene. What it gives is an `ActorAction`, which `submitAgentAction` takes.

## How a session proceeds

- **The start**: `init` proceeds the initial context, given every actor and the config, and the first views are extracted. A failure in it is a failure of `open`, which writes nothing, since there is no session yet to end in it.
- **The start of an agent actor**: its agent's `init.json` proceeds its initial context once, when `AgentActorService.open` is called, given every actor, its own index and its own config, and drawing from its own random state. What it leaves, the context and the random state, is what its first question begins at. A failure in it is an `ActorFailed` of `open`, which writes nothing, and its keeper does with it as with one of `chooseAction`. Two actors of one agent may have different configs.
- **A scene**: the actions are put in actor order and shuffled from the session's `orderSeed`, so who submitted first does not matter. For each, `main` proceeds, and `views`, `audienceViews` and `revealedViews` are extracted with the very input it was proceeded with. They are recorded as the app pushed them, one equal to the one before it too, since the app says what is a step.
- **After the scene**, and only then: who is active, whether the session is over, and its result. So nobody is shown the session in the middle of a scene.
- **Scenes are counted from 1.** Scene 0 is the start. Once the session is over, `scene` is one more than the scenes performed.
- **`info` is extracted only for whoever is given it**: each active actor, and each listener who is an actor.
- **Where an input is about nobody**, its `actorIndex` is -1, and where there is no action, it is an empty one: `false`, `""`, or the first text of an `enum` that a `maxLength` allows, an empty list, and 0, or the number nearest to it that the type's limits allow (`any_value.ts`). A `description` in a type changes nothing.
- **One random state for the session**, one for the order of the actions, and one for each agent actor. The session's is set before each call of the tomaton and kept only after one that succeeded. The same configs, seeds and actions give the same record, and a session resumed between every two calls gives the record of one that was not.

## What is refused, and what ends a session

This is of a sync session; the limits below that name no scene and no view hold for an async one too.

**`ActionRefused`** is what `submit` fails with, and the actor may send another action: `not_an_actor`, `not_active`, `scene_passed`, `session_over`, and `not_an_action` for what is not of the type `Action`, is past a limit of it (`minimum`, `maximum`, `maxLength`, `enum`, `maxItems`), or takes more than 10,000 bytes as JSON. An action against the rules is not refused: the rules take every action of the type.

**An agent's action that is no action is that agent's failure**: `submitAgentAction` fails with `ActorFailed`, as `chooseAction` does when the agent's rules fail or its action is too large. The keeper ends the session with it (`sessionFailureOfAgent`, `endSessionInFailure`), since an agent asked again would choose the same.

**A session ends in failure** (`SessionFailure`) as one of three types: `tomaton`, `actor` and `scene_limit`. The actions applied before stay applied and recorded. It is of the type `tomaton` when the rules fail, and for what no check of a file can find:

- `views` has not one list for each actor, or the start shows someone nothing;
- `activeActors` is empty while the session is not over, names someone who is no actor, or names one twice;
- `result` has not one score for each actor.

Its `path` begins with `main.` or `init.`, the file it is in, and that of an `actor` with `init.` where it is in the agent's `init.json`, and with no file's name where it is in its `agent.json`. A message is recorded up to 2,000 characters.

**The limits** (`src/shared/rules/limits.ts`, and `src/sync/session/sync_limits.ts` for a scene's line of the record and the scenes of a session), each of which ends the session when it is reached:

| Limit | Value | Why |
|---|---|---|
| states one input goes through | 10,000 | rules may go round without end |
| a session's context | 1,000,000 bytes | it is kept in one row, of which a Durable Object's database takes 8 MB, and it is read and written at each scene |
| an agent's context | 500,000 bytes | its row holds the agent's JSON too, of up to 1 MB |
| a scene's line of the record | 1,900,000 bytes | it is one row too, with the views of every viewer for every action |
| views of one action, or of the start, for one viewer, or revealed | 20 | people sit through each of them |
| scenes of a session | 10,000 | actors may send to one another without end |

## A session that goes tick by tick

A session of an app of type `async` has no scene and nobody is active. Each tick is 30 ms of the session's own time: `main.json` is run once with the actions submitted since the tick before, also when there are none, and everyone's view is read. `AsyncSessionService` is the object that holds such a session between calls, so its keeper holds it for as long as the session goes on.

**It reads no clock and sets no timer.** The keeper calls `performTick` every 30 ms, or as fast as it likes where no clock is wanted. The session's time is counted from its ticks, so the same configs, seeds and actions give the same session, however late a tick was.

### Its calls

- `AsyncSessionService.open({ database, app: { main, init, initialContext }, config, actorCount, seeds, sessionMilliseconds })` opens a session, prepared with `config`, and gives `{ service, tickReport }`, the report of the start, at 0 ms, with every viewer's view. `AsyncSessionService.resume(database)` gives the service of the session as it was last saved, and `canResume(database)` says whether there is one.
- `submit({ actorIndex, action })` sets an actor's action for the next tick, in place of one they submitted since the last. It checks the action and runs no rules. An agent's is submitted with it too.
- `performTick()` performs a tick, and `endSessionInFailure(failure)` ends the session, as when a tick took longer than its keeper allows. Both give a **tick report** (`TickReport`): the session's time, the view of each actor and of the audience who is shown another one than before, and whether the session is over, with its `result`, or `failed` with the time it stopped at.
- `readCurrentView(viewer)` gives what someone who joins is shown, `readSeconds({ viewer, from, count })` a viewer's kept seconds, `readStanding()` the session's time, its length, whether it is over and its result, `readFailure()` why it failed, for the keeper's log alone, and `readSeeds()` its seeds.

A viewer is an actor's index, `AUDIENCE` or, once the session is over, `REVEALED`.

### How it proceeds

- **The input of a tick** is `actors`, `actions` (each `{ actorIndex, action }`, at most one of each actor, in an order drawn from the `orderSeed`), `elapsedMilliseconds` and `sessionMilliseconds`; that of `init.json` is `actors`, `sessionMilliseconds` and `config`. The extractors are given the input of the tick they are read after.
- **It is over** when `isOver` says so, or at the first tick whose `elapsedMilliseconds` is at least `sessionMilliseconds`, which is no failure. `isOver` is read after each tick, and not at the start.
- **When the rules fail** in a tick, or give what cannot be gone on with, the session is over in failure at that tick's time, and nothing else of the tick is kept.
- **What one viewer is shown in one second takes at most 150,000 bytes** (`MAX_SECOND_BYTES`), as JSON, as its row holds it: each actor, the audience and the revealed view, each by itself. A tick that would take a viewer past it fails as one whose rules fail does, at the extractor that gave the view, so no larger row is ever written, and a start past it opens no session. The bytes are counted as the lines are added. The reason is the end of a session: whoever keeps it for good reads one viewer's whole session into memory at a time, and a Durable Object has 128 MB. One view has no limit of its own, so a large one now and then is allowed, and one that did not change adds no line.
- **A view is new when its JSON is.** One that is the same as the last its viewer was shown is not in the report. The revealed view is never in a report.
- **What is refused** is `Refused`: `not_an_actor`, `session_over`, for an action and for a tick, and `not_an_action`. A view asked for by nobody of the session, or the revealed one before the session is over, is `ViewerRefused`.

### What is kept, and what a restart loses

- `async_session_start` is one row, written once: `main.json`, the number of actors, the seeds and the length. `async_session_standing` is one row, overwritten: the time, the context, the random states, each viewer's last view, and the result or the failure. `async_second` is a row for each viewer and second. `async_agent_actor` is a row for each agent actor.
- **The session is saved as each second of it ends, and when it is over**: the standing and that second's rows, in one transaction. An action is never written, and neither is a tick by itself. A session resumed goes on from the last second kept, and one stopped in its first second begins again from 0 ms: the ticks and the actions after that are lost.
- **Second `n`** holds the ticks from `n` times 1,000 ms up to, and not, `n + 1` times. Its lines, `{ elapsedMilliseconds, view }`, are the views that differed from the one before, and **its first is always the view at its first tick**, changed or not, so that a session is shown again from any second without reading the ones before it.
- A second is a row for each viewer and not one row for all, since a row holds only so much, and is kept uncompressed: compressing is for wherever a session is kept for good.

### Its agents

- `AsyncAgentActorService.open` and `resume` are as a sync agent's, and `open` runs the agent's `init.json` in the same way. `chooseAction({ actorCount, view })` gives the action the agent chooses from the view its actor was last shown, and keeps what the agent left in memory; `save()` writes it, which its keeper calls once a second. An agent asked again chooses again.
- **An agent is asked no sooner than 250 ms of the session's time after it was last asked**, about as often as a quick person acts. `dueAgentsOf({ agentPaces, elapsedMilliseconds })` says who is to be asked at a tick: whoever was never asked or not since then, whose answer is not still out, and who is not frozen. The keeper holds that of each agent (`AgentPace`), and asks them.
- An agent whose rules fail (`ActorFailed`) does not end the session by itself: what becomes of it is its keeper's, which may freeze it, so that its actor stands still.

## What holds here

- **A config is taken as it is given**: whoever lets someone choose one validates it, with `validateConfig` of `@tomatonapp/tomaton-app`, against the `Config` of the same `init.json`. One that does not fit fails as an input that is not of its type.
- **The caller runs each call of a sync session in one transaction**: `inTransaction({ database, effect })`, handed the call as an Effect not run yet, with the caller's own writes beside it. The services hold nothing that changes, so a transaction rolled back leaves nothing in memory ahead of the database.
- **An async session's service makes its own transactions**, since it is the one that holds what changes. It is ahead of its database by up to a second, and a transaction around its calls would, rolled back, put nothing in memory back.
- **A tick may be stopped before it is done**, by a keeper that holds it to a time: the session is then as it was before the tick, but for the actions submitted for it, which are gone, and `endSessionInFailure` ends it there.
- **A call of a sync session done twice changes nothing.** `chooseAction` for a scene it already chose an action for gives that action again.
- **A failure of the tomaton's rules while a scene or a tick is performed is not a failure of the call**: the session ends in it, is written, and the report says so, a scene's in `failure` and a tick's in `failed`, without why. A call refused before anything is applied is `ServiceRefused` and gives no scene report; a table holding what does not fit is `UnfitStoredSession`, and a `main.json` or an `agent.json` kept that no tomaton can be made of is `InvalidTomaton`.
- **Nobody is handed the record whole**: it holds every actor's views, and an action can say what the views hide. A viewer is given a live session, which holds their own views alone, their own info and their own submitted action, and the audience's holds the audience's views. Why a session failed is for the keeper, since it names places in the app's JSON.
- **The revealed views are given only once the session is over**: they hold everything that is hidden. They are asked for as `REVEALED` (-2), which `liveSessionOf` always refuses, whatever its caller checked, and `liveSessionOfFinishedRecord` alone gives. Whether the session is over is what the caller of that function knows. A session whose start gave none has none: it refuses then too, as `not_revealed`, and `hasRevealedViews` of a finished live session says which it is, for a page that offers them.
- **The `secret` line of a record is the service's**: the call that ends the session adds it, with every seed, right after the `end` or `failed`. The seeds stay on the server, since one that leaks gives away every draw still to come.
- **A record's order is part of its format**: `start`, a `scene` for each scene performed, `end` or `failed`, and last `secret`. A reader goes from the top, can stop anywhere, and finds a line by its `type`.
- **One list of migrations for each database, never two on one.** Drizzle's migrator keeps one table and runs only what is newer than the last it holds. So on the site each class of Durable Object has a list of its own, and `migrateSessionTables` is for a keeper whose one database holds everything (the devkit, the tests).
- **`src/shared/` imports nothing of `src/sync/` or `src/async/`, and neither of those anything of the other**, so what runs the rules knows no scene and no tick. A test checks it.
- **The entry imports nothing of Node's own**, so a Worker uses it as the devkit does; only `src/node/` imports from `node:`. A test checks it.
- **The entry exports the names its interface mentions**, those of `@tomatonapp/tomaton` among them, so a keeper needs no other package to spell them.
- **A session that is over needs no sequencer**: `liveSessionOfFinishedRecord` gives its live session from the record alone.
- `SyncSessionService` and `AgentActorService` are classes a keeper makes and holds, not Effect's services. Everything else is plain data with functions that return Effects, but for `ActionSequencer` and `AgentActor`, which hold what changes in one call, and `TickSequencer`, which holds an async session from its start to its end. `AsyncSessionService` and `AsyncAgentActorService` are classes too, and hold what changes between calls.

## Building and installing

- **The package is built to JavaScript and type declarations**, in `dist/`, which git ignores: `npm run build` (`tsc -p tsconfig.build.json`, which rewrites the `.ts` of each relative import to `.js`). `prepare` runs it, so npm builds the package when it installs it from git, and a clone is built by `npm install`. Node runs no `.ts` file inside `node_modules`, so an installed package runs what was built.
- The build's root is the package's folder, not `src/`, since `src/shared/database/session_tables.ts` imports `migrations/migrations.ts`: `dist/` holds `src/` without its tests, and that module. An installed package holds `dist/` alone (`files`), so this README links to any other file of the package by its address on GitHub, which `src/test/markdown_links.test.ts` holds.
- **Each entry of `exports` names the built files, and the sources under the condition `tomatonapp-sources`**, which a linked copy (a workspace, or `npm link`) is resolved with, so it runs from its sources with no build between an edit and its effect ([`tomaton-app`'s `docs/architecture.md`](https://github.com/tomatonapp/tomaton-app/blob/main/docs/architecture.md) says how each tool is told). A tool that is not told it reads `dist/`, which is out of date or missing; `src/test/index.test.ts` checks that the two packages it stands on are read from their sources where they are linked, and from their builds where they are installed.
- **It names `@tomatonapp/tomaton` and `@tomatonapp/tomaton-app` by their repositories** (`github:tomatonapp/tomaton`), which npm fetches and builds when it installs this package.

## Commands and tests

- In a clone, `npm install` installs the two packages from their repositories and builds this package, and `npm run lint`, `npm run typecheck` and `npm test` are its three checks, which `.github/workflows/check.yml` runs on every push.
- `npm run migrations` writes a migration from `src/sync/sync_tables.ts` and `src/async/async_tables.ts`, which are one list, so that a database has the tables of both, and then `migrations/migrations.ts` (`src/node/write_migrations_module.ts`), which holds the journal and each migration's SQL as text for Drizzle's migrator. A test fails when either is out of date. In the repository the packages are developed in, `npm run session-service:migrations` runs it from the root.
- `npm run build` builds the package.
- Every source file has a test file, in the `test` folder beside it. The tests run the small apps of `@tomatonapp/tomaton-app/test`, changed where a test needs it, in memory (`src/test/sessions.ts`) and on a database in memory (`src/test/services.ts`), and a small async app of their own (`src/test/async_sessions.ts`), and check that a session proceeded by the calls has the record of one proceeded straight through, that no viewer is given what is hidden from them, and that a call that fails leaves the database as it was.
