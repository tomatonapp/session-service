/** A value of a type, for a field of an input that has none, since every field is required. */
import type { CelObjectSchema, CelValue, CelValueSchema } from '@tomatonapp/tomaton';

/** The number nearest to 0 from `minimum` to `maximum`. */
const nearestToZero = ({ minimum = -Infinity, maximum = Infinity }: { readonly minimum?: number; readonly maximum?: number }): number => Math.min(Math.max(0, minimum), maximum);

/** The first of the texts of an `enum` that `maxLength` allows, or `""` where there is no `enum`. It throws when `maxLength` allows none, since the type then has no value. */
const firstTextOf = ({ maxLength = Infinity, enum: words = [''] }: { readonly maxLength?: number; readonly enum?: ReadonlyArray<string> }): string => {
	const text = words.find((word) => [...word].length <= maxLength);
	if (text === undefined) {
		throw new Error(`no text of the "enum" ${JSON.stringify(words)} is within its "maxLength", ${maxLength}`);
	}
	return text;
};

/** The value of an object type: a value of each of its fields. */
const anyObjectOf = ({ schema: { properties }, definitions }: { readonly schema: CelObjectSchema; readonly definitions: Readonly<Record<string, CelObjectSchema>> }): CelValue =>
	Object.fromEntries(Object.entries(properties).map(([field, schema]) => [field, anyValueOf({ schema, definitions })]));

/** The object type of `definitions` that `$ref` names. It throws when there is none, which only a definition that was not validated has. */
const referredObject = ({ $ref, definitions }: { readonly $ref: string; readonly definitions: Readonly<Record<string, CelObjectSchema>> }): CelObjectSchema => {
	const object = definitions[$ref.slice('#/$defs/'.length)];
	if (object === undefined) {
		throw new Error(`there is no type "${$ref}"`);
	}
	return object;
};

/**
 * Gives the first value of the type `schema`, within its limits: `false`, 0 or
 * the number nearest to it, `""` or the first text of an `enum`, an empty
 * list, and an object with each of its fields so. `definitions` are the object
 * types it may refer to. It always ends, since no type may contain itself.
 */
export const anyValueOf = ({ schema, definitions }: { readonly schema: CelValueSchema; readonly definitions: Readonly<Record<string, CelObjectSchema>> }): CelValue => {
	if ('$ref' in schema) {
		return anyObjectOf({ schema: referredObject({ $ref: schema.$ref, definitions }), definitions });
	}
	switch (schema.type) {
		case 'integer':
		case 'number':
			return nearestToZero(schema);
		case 'boolean':
			return false;
		case 'string':
			return firstTextOf(schema);
		case 'array':
			return [];
	}
};
