/** Why a session fails, and what is refused before it could. */
import { TomatonFailed } from '@tomatonapp/tomaton';
import { describe, expect, it } from 'vitest';
import { failTomaton, REFUSAL_REASONS, Refused } from '../session_failure.ts';
import { failureOf } from './sessions.ts';

describe('failTomaton', () => {
	it('fails as the rules do, at a path', () => {
		const failure = failureOf(failTomaton({ path: 'main.extractors.views', message: 'no' }));
		expect(failure).toBeInstanceOf(TomatonFailed);
		expect(failure).toMatchObject({ path: 'main.extractors.views', message: 'no' });
	});
});

describe('Refused', () => {
	it('says why, for one reason', () => {
		expect([...REFUSAL_REASONS]).toEqual(['not_an_action']);
		expect(new Refused({ reason: 'not_an_action', message: 'no' })).toMatchObject({ _tag: 'Refused', reason: 'not_an_action', message: 'no' });
	});
});
