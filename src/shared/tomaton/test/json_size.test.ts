/** The size of a value once it is kept. */
import { describe, expect, it } from 'vitest';
import { jsonSizeOf, writtenJsonSizeOf } from '../json_size.ts';

describe('jsonSizeOf', () => {
	it('is the length of the JSON', () => {
		expect(jsonSizeOf({ count: 1 })).toBe('{"count":1}'.length);
	});

	it('counts bytes and not characters', () => {
		expect([jsonSizeOf('取る'), jsonSizeOf('é')]).toEqual([2 + 6, 2 + 2]);
	});
});

describe('writtenJsonSizeOf', () => {
	it('is that of the value the JSON was written from', () => {
		const value = { text: 'é取る"\n', count: 1 };
		expect(writtenJsonSizeOf(JSON.stringify(value))).toBe(jsonSizeOf(value));
	});
});
