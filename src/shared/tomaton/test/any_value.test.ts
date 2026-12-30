/** A value of a type, within its limits. */
import type { CelObjectSchema, CelValueSchema } from '@tomatonapp/tomaton';
import { describe, expect, it } from 'vitest';
import { anyValueOf } from '../any_value.ts';

const object = (properties: Readonly<Record<string, CelValueSchema>>): CelObjectSchema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const valueOf = (schema: CelValueSchema) => anyValueOf({ schema, definitions: {} });

describe('anyValueOf', () => {
	it('is the first value of each type', () => {
		expect([valueOf({ type: 'boolean' }), valueOf({ type: 'integer' }), valueOf({ type: 'number' }), valueOf({ type: 'string' }), valueOf({ type: 'array', items: { type: 'integer' } })]).toEqual([false, 0, 0, '', []]);
	});

	it('is the number nearest to 0 that the limits allow', () => {
		const numbers = [{ minimum: 1 }, { maximum: -1 }, { minimum: 2, maximum: 5 }, { minimum: -5, maximum: -2 }, { minimum: -1, maximum: 1 }];
		expect(numbers.map((limits) => valueOf({ type: 'integer', ...limits }))).toEqual([1, -1, 2, -2, 0]);
		expect(valueOf({ type: 'number', minimum: 0.5 })).toBe(0.5);
	});

	it('is the first text of an `enum`, and of those that `maxLength` allows, in characters as CEL counts them', () => {
		expect(valueOf({ type: 'string', enum: ['LIFT', 'SANDBAG'] })).toBe('LIFT');
		expect(valueOf({ type: 'string', enum: ['SANDBAG', 'LIFT', 'TOW'], maxLength: 4 })).toBe('LIFT');
		expect(valueOf({ type: 'string', enum: ['three', '\u{1F345}\u{1F345}', 'a'], maxLength: 2 })).toBe('\u{1F345}\u{1F345}');
		expect(valueOf({ type: 'string', maxLength: 0 })).toBe('');
	});

	it('throws for an `enum` none of whose texts `maxLength` allows, since the type has no value', () => {
		expect(() => valueOf({ type: 'string', enum: ['LIFT', 'SANDBAG'], maxLength: 3 })).toThrow('no text of the "enum" ["LIFT","SANDBAG"] is within its "maxLength", 3');
	});

	it('is an object with each of its fields, and of the objects it refers to', () => {
		const definitions = { Card: object({ rank: { type: 'integer', minimum: 1 }, suit: { type: 'string' } }), Move: object({ card: { $ref: '#/$defs/Card' }, isLast: { type: 'boolean' } }) };
		expect(anyValueOf({ schema: { $ref: '#/$defs/Move' }, definitions })).toEqual({ card: { rank: 1, suit: '' }, isLast: false });
	});

	it('throws for a type that is not there, which only what was not validated has', () => {
		expect(() => valueOf({ $ref: '#/$defs/Card' })).toThrow('there is no type "#/$defs/Card"');
	});
});
