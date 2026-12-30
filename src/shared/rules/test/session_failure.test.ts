/** Why a session fails, and what is refused before it could. */
import { TomatonFailed } from '@tomatonapp/tomaton';
import { describe, expect, it } from 'vitest';
import { MAX_FAILURE_MESSAGE_LENGTH } from '../limits.ts';
import { failTomaton, recordedFailureOf, REFUSAL_REASONS, Refused } from '../session_failure.ts';
import { failureOf } from '../../../test/sessions.ts';

describe('failTomaton', () => {
	it('fails as the rules do, at a path', () => {
		const failure = failureOf(failTomaton({ path: 'main.extractors.views', message: 'no' }));
		expect(failure).toBeInstanceOf(TomatonFailed);
		expect(failure).toMatchObject({ path: 'main.extractors.views', message: 'no' });
	});
});

describe('recordedFailureOf', () => {
	const failureSaying = (message: string) => ({ type: 'tomaton', path: 'main.context', message }) as const;

	it('cuts a message that is longer than one row is to hold, and leaves any other failure as it is', () => {
		const longest = failureSaying('x'.repeat(MAX_FAILURE_MESSAGE_LENGTH));
		expect([longest, { type: 'scene_limit', sceneLimit: 9 } as const].map(recordedFailureOf)).toEqual([longest, { type: 'scene_limit', sceneLimit: 9 }]);
		expect(recordedFailureOf(failureSaying(`${longest.message}y`))).toEqual(failureSaying(`${longest.message}…`));
	});
});

describe('Refused', () => {
	it('says why, for one of three reasons', () => {
		expect([...REFUSAL_REASONS]).toEqual(['not_an_actor', 'session_over', 'not_an_action']);
		expect(new Refused({ reason: 'not_an_action', message: 'no' })).toMatchObject({ _tag: 'Refused', reason: 'not_an_action', message: 'no' });
	});
});
