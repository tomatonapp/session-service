/** How large a value is once it is kept. */

const encoder = new TextEncoder();

/** The size of `json`, a value already written as JSON, in bytes of UTF-8. */
export const writtenJsonSizeOf = (json: string): number => encoder.encode(json).length;

/** The size of the JSON of `value`, in bytes of UTF-8, which is what a row or a request holds of it. */
export const jsonSizeOf = (value: unknown): number => writtenJsonSizeOf(JSON.stringify(value));
