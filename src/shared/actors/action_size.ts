/** The size of an action, which a type need not limit: a person's is refused past it, and an agent's fails the agent. */
import { jsonSizeOf } from '../tomaton/json_size.ts';
import { MAX_ACTION_BYTES } from '../rules/limits.ts';

/** Whether `action`, which may be any JSON, takes more than an action may. */
export const isActionTooLarge = (action: unknown): boolean => jsonSizeOf(action) > MAX_ACTION_BYTES;

/** What is said of an action that is too large. */
export const ACTION_TOO_LARGE = `an action takes at most ${MAX_ACTION_BYTES} bytes as JSON`;
