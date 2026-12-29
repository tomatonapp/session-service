/** What must hold of what the extractors give: each check passes, or fails at the extractor. */
import { TomatonFailed } from '@tomatonapp/tomaton';
import { describe, expect, it } from 'vitest';
import { checkActiveActors, checkEveryoneIsShown, checkResult, checkSessionViews } from '../extracted_checks.ts';
import { MAX_VIEWS } from '../limits.ts';
import { failureOf, given } from './sessions.ts';

const viewsOf = (count: number): ReadonlyArray<unknown> => Array.from({ length: count }, (_, at) => ({ at }));

describe('checkSessionViews', () => {
	it('takes a list for each actor, none to the most views in each', () => {
		expect(given(checkSessionViews({ sessionViews: { views: [[], viewsOf(MAX_VIEWS)], audienceViews: viewsOf(MAX_VIEWS), revealedViews: viewsOf(MAX_VIEWS) }, actorCount: 2 }))).toBeUndefined();
	});

	it.each([1, 3])('fails for %d lists of two actors', (count) => {
		const failure = failureOf(checkSessionViews({ sessionViews: { views: viewsOf(count).map(() => []), audienceViews: [], revealedViews: [] }, actorCount: 2 }));
		expect(failure).toBeInstanceOf(TomatonFailed);
		expect(failure).toMatchObject({ path: 'main.extractors.views', message: `gives ${count} items, and must give one for each of the 2 actors` });
	});

	it('fails for one view too many, of one actor, of the audience or revealed, each counted alone', () => {
		const tooMany = viewsOf(MAX_VIEWS + 1);
		expect(failureOf(checkSessionViews({ sessionViews: { views: [[], tooMany], audienceViews: [], revealedViews: [] }, actorCount: 2 }))).toMatchObject({ path: 'main.extractors.views', message: 'gives actor 1 21 views, and one call shows each viewer at most 20' });
		expect(failureOf(checkSessionViews({ sessionViews: { views: [[], []], audienceViews: tooMany, revealedViews: [] }, actorCount: 2 }))).toMatchObject({ path: 'main.extractors.audienceViews', message: 'gives the audience 21 views, and one call shows each viewer at most 20' });
		expect(failureOf(checkSessionViews({ sessionViews: { views: [[], []], audienceViews: [], revealedViews: tooMany }, actorCount: 2 }))).toMatchObject({ path: 'main.extractors.revealedViews', message: 'gives whoever is shown everything 21 views, and one call shows each viewer at most 20' });
	});
});

describe('checkEveryoneIsShown', () => {
	it('takes a view or more for everyone, and fails for an actor or an audience with none', () => {
		expect(given(checkEveryoneIsShown({ views: [[1], [1, 2]], audienceViews: [1], revealedViews: [] }))).toBeUndefined();
		expect(failureOf(checkEveryoneIsShown({ views: [[1], []], audienceViews: [1], revealedViews: [] }))).toMatchObject({ path: 'main.extractors.views', message: expect.stringContaining('actor 1 no view') });
		expect(failureOf(checkEveryoneIsShown({ views: [[1], [1]], audienceViews: [], revealedViews: [] }))).toMatchObject({ path: 'main.extractors.audienceViews' });
	});
});

it('takes a start with no revealed view, and one with some', () => {
	expect([[], [1]].map((revealedViews) => given(checkEveryoneIsShown({ views: [[1]], audienceViews: [1], revealedViews })))).toEqual([undefined, undefined]);
});

describe('checkActiveActors', () => {
	it('takes any of the actors, in any order', () => {
		expect(given(checkActiveActors({ activeActors: [2, 0], actorCount: 3 }))).toBeUndefined();
	});

	it.each([
		{ activeActors: [], message: 'gives nobody, and the session is not over' },
		{ activeActors: [0, 3], message: 'gives 3, and there is no such actor in a session of 3' },
		{ activeActors: [-1], message: 'gives -1, and there is no such actor in a session of 3' },
		{ activeActors: [1, 0, 1], message: 'gives actor 1 twice' },
	])('fails for $activeActors', ({ activeActors, message }) => {
		expect(failureOf(checkActiveActors({ activeActors, actorCount: 3 }))).toMatchObject({ path: 'main.extractors.activeActors', message });
	});
});

describe('checkResult', () => {
	it('takes one score for each actor, and fails for more or fewer', () => {
		expect(given(checkResult({ result: [0, -3], actorCount: 2 }))).toBeUndefined();
		expect([[1], [1, 2, 3]].map((result) => failureOf(checkResult({ result, actorCount: 2 })).path)).toEqual(['main.extractors.result', 'main.extractors.result']);
	});
});
