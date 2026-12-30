/** When an agent is asked for its action, so that every keeper of a session decides it alike. */
import { AGENT_QUESTION_INTERVAL_MILLISECONDS } from './async_limits.ts';

/** What a keeper holds of one agent actor to know when to ask it. */
export interface AgentPace {
	readonly actorIndex: number;
	/** Whether it was asked and its answer is not back. */
	readonly isAnswerOut: boolean;
	/** Whether its own rules failed, after which it is not asked again. */
	readonly isFrozen: boolean;
	/** The session's time when it was last asked. Not there before it is asked. */
	readonly askedAtMilliseconds?: number;
}

/** Whether an agent may be asked at `elapsedMilliseconds`, the session's time. */
const isDue = ({ agentPace: { isAnswerOut, isFrozen, askedAtMilliseconds }, elapsedMilliseconds }: { readonly agentPace: AgentPace; readonly elapsedMilliseconds: number }): boolean =>
	!isAnswerOut && !isFrozen && (askedAtMilliseconds === undefined || elapsedMilliseconds - askedAtMilliseconds >= AGENT_QUESTION_INTERVAL_MILLISECONDS);

/** The index of each agent actor to ask at `elapsedMilliseconds`, the session's time, in the order of `agentPaces`. */
export const dueAgentsOf = ({ agentPaces, elapsedMilliseconds }: { readonly agentPaces: ReadonlyArray<AgentPace>; readonly elapsedMilliseconds: number }): ReadonlyArray<number> =>
	agentPaces.filter((agentPace) => isDue({ agentPace, elapsedMilliseconds })).map(({ actorIndex }) => actorIndex);
