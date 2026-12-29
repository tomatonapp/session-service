/** Every limit a session is held to while it runs. No check of an app's files can find one that is reached, since how far the rules go is known only when they run. */

/** How many states one input may go through, `init.json`'s and an agent's too, before it is stopped as going round without end. */
export const MAX_STATES = 10_000;

/** The size of a session's context, in bytes of JSON. It is kept in one row, and a row of a Durable Object's database holds 8 MB. */
export const MAX_SESSION_CONTEXT_BYTES = 1_000_000;

/** The size of an agent's context, in bytes of JSON. Its row holds the agent's JSON too, of up to 1 MB. */
export const MAX_AGENT_CONTEXT_BYTES = 500_000;

/** The size of one line of the record, in bytes of JSON. It is kept in one row, and a scene's holds the views of every viewer for every action. */
export const MAX_RECORD_LINE_BYTES = 1_900_000;

/** How many views one action, or the start, may show one viewer: people sit through each of them. */
export const MAX_VIEWS = 20;

/** The size of one action, in bytes of JSON. A scene's line of the record holds the action of every actor. */
export const MAX_ACTION_BYTES = 10_000;

/** How many scenes are performed in a session unless its sequencer is told otherwise. Actors that keep sending to one another are stopped there. */
export const DEFAULT_SCENE_LIMIT = 10_000;

/** How many characters of a failure's message are recorded. One that names every wrong item of a long list would not fit in a row, and the session could not be ended. */
export const MAX_FAILURE_MESSAGE_LENGTH = 2_000;
