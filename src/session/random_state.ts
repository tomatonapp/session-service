/** The numbers a session draws from, as they are kept, and the drawing the session itself does. */
import { implementationsOf } from '@tomatonapp/tomaton';
import { makeSyncFunctions, type RandomState } from '@tomatonapp/tomaton-app';
import { Schema } from 'effect';

/** A whole number from 0 to 2^32 - 1. */
export const Uint32 = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 32 - 1 }));

/** A `RandomState` as it is stored: four 32-bit numbers. */
export const StoredRandomState = Schema.Tuple([Uint32, Uint32, Uint32, Uint32]);

/** Gives a copy of `items` in an order drawn from `random`, with the random state to draw from next. It is the `shuffle` of an app's expressions, so there is one way of drawing. */
export const shuffled = <Item>({ random, items }: { readonly random: RandomState; readonly items: ReadonlyArray<Item> }): { readonly items: ReadonlyArray<Item>; readonly random: RandomState } => {
	const source = { state: random };
	const shuffle = implementationsOf(makeSyncFunctions(source)).shuffle as unknown as (given: ReadonlyArray<Item>) => ReadonlyArray<Item>;
	return { items: shuffle(items), random: source.state };
};
