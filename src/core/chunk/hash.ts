import { collapseWhitespace } from '../text';

/** Normalise text before hashing so whitespace-only edits keep the same hash. */
export function normaliseForHash(text: string): string {
	return collapseWhitespace(text.normalize('NFC'));
}

/** cyrb53: a fast synchronous 53-bit string hash, hex encoded. Not cryptographic; collisions are negligible at vault scale. */
export function hashText(text: string, seed = 0): string {
	let h1 = 0xdeadbeef ^ seed;
	let h2 = 0x41c6ce57 ^ seed;
	for (let i = 0; i < text.length; i++) {
		const ch = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	const value = 4294967296 * (2097151 & h2) + (h1 >>> 0);
	return value.toString(16).padStart(14, '0');
}

/** Hash of a chunk's text, stable across whitespace-only edits. */
export function contentHashOf(text: string): string {
	return hashText(normaliseForHash(text));
}
