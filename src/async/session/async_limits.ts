/** The numbers of a session that goes tick by tick, beside the limits of `shared/rules/limits.ts`, which it is held to as well. */

/** How much of the session one tick is, in milliseconds. */
export const TICK_MILLISECONDS = 30;

/** How much of the session passes, in milliseconds, before an agent is asked again: about as often as a quick person acts. */
export const AGENT_QUESTION_INTERVAL_MILLISECONDS = 250;

/** How much of the session is kept together, in milliseconds. */
export const SECOND_MILLISECONDS = 1_000;

/** The size of what one viewer is shown in one second, in bytes of JSON. Whoever keeps a session for good reads one viewer's whole session into memory at a time, and a Durable Object has 128 MB. */
export const MAX_SECOND_BYTES = 150_000;
