/** Who acts in a session, what they send, and how the session stands for one of them. */

/** Who asks for the views of someone who is not taking part. Never the index of an actor. */
export const AUDIENCE = -1;

/** Who asks for the revealed views, the session with everything in it, which are given to nobody until it is over. Never the index of an actor. */
export const REVEALED = -2;

/** An action as it is sent: a JSON object, which may be anything until it is checked against the type `Action` of the tomaton. It does not say who sends it: with the actor it is an `ActorAction`. */
export type TomatonAction = { readonly [field: string]: unknown };

/** A tomaton action with the actor who sends it. */
export interface ActorAction {
	readonly actorIndex: number;
	readonly action: TomatonAction;
}

/**
 * How a session stands for one actor: everything that actor is given to
 * choose its action from, a person or an agent, and nothing more. It is data:
 * nothing in it is a function.
 */
export interface ActorState {
	readonly actorIndex: number;
	readonly actorCount: number;
	/** What the tomaton's extractor `info` gives the actor. */
	readonly info: unknown;
	/** Whether the actor is active now: the tomaton's `activeActors` names them. */
	readonly isActive: boolean;
}

/** The index of every actor of a session of `actorCount`, which is the input `actors` of a tomaton. */
export const actorIndicesOf = (actorCount: number): ReadonlyArray<number> => Array.from({ length: actorCount }, (_, actorIndex) => actorIndex);
