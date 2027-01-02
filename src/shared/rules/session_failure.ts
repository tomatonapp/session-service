/** Why a session fails, and what is refused before it could. */
import { TomatonFailed } from '@tomatonapp/tomaton';
import { Effect, Schema } from 'effect';
import type { ActorAction } from '../actors/actors.ts';
import { MAX_FAILURE_MESSAGE_LENGTH } from './limits.ts';

/**
 * Why a session failed, as it is recorded.
 *
 * - `tomaton`: the rules of the app failed, or what they gave cannot be gone on
 *   with, at `path`, which begins with `main.` or `init.`, the file it is in; on
 *   `actorAction` when they failed on an action, which is in no `scene`.
 * - `actor`: an agent did not choose its action, at `path` in the JSON of its
 *   `agent.json`, or in that of its `init.json`, when it begins with `init.`.
 * - `scene_limit`: `sceneLimit` scenes were performed, and the session was not
 *   over.
 */
export type SessionFailure =
	| { readonly type: 'tomaton'; readonly actorAction?: ActorAction; readonly path: string; readonly message: string }
	| { readonly type: 'actor'; readonly actorIndex: number; readonly path: string; readonly message: string }
	| { readonly type: 'scene_limit'; readonly sceneLimit: number };

/** A failure as it is kept: with a message that is no longer than one row can hold. */
export const recordedFailureOf = (failure: SessionFailure): SessionFailure =>
	failure.type === 'scene_limit' || failure.message.length <= MAX_FAILURE_MESSAGE_LENGTH ? failure : { ...failure, message: `${failure.message.slice(0, MAX_FAILURE_MESSAGE_LENGTH)}…` };

/** Why something was refused. */
export const REFUSAL_REASONS = [
	/** The session has no actor of that index. */
	'not_an_actor',
	/** The session is over: it takes no action, and goes no further. */
	'session_over',
	/** What was sent is not of the type `Action` of the tomaton, is past a limit of it, or is too large. */
	'not_an_action',
] as const;

/** What was asked of the session is not done, and changed nothing: the tomaton is fine. An action against the rules is not refused, since the rules take every action of the type. */
export class Refused extends Schema.TaggedError<Refused>()('Refused', { reason: Schema.Literals(REFUSAL_REASONS), message: Schema.String }) {}

/** Fails for a mistake of an app that shows only while it runs, at `path`. */
export const failTomaton = ({ path, message }: { readonly path: string; readonly message: string }): Effect.Effect<never, TomatonFailed> => Effect.fail(new TomatonFailed({ path, message }));
