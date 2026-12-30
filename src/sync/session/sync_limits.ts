/** The limits a session that goes scene by scene is held to beside those of `shared/rules/limits.ts`. */

/** The size of one line of the record, in bytes of JSON. It is kept in one row, and a scene's holds the views of every viewer for every action. */
export const MAX_RECORD_LINE_BYTES = 1_900_000;

/** How many scenes are performed in a session unless its sequencer is told otherwise. Actors that keep sending to one another are stopped there. */
export const DEFAULT_SCENE_LIMIT = 10_000;
