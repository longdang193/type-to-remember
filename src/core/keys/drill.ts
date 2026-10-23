import type { Rng } from '../random/types';
import type { Chunk } from '../types';

export interface WeightedKey {
	key: string;
	weight: number;
}

/** Words shorter or longer than this are not worth drilling. */
const MIN_LENGTH = 3;
const MAX_LENGTH = 14;

/** The words of some texts: letters only, lower case, each once, in alphabetical order (so the result is the same every time). */
export function extractVocabulary(texts: Iterable<string>): string[] {
	const seen = new Set<string>();
	for (const text of texts) {
		for (const match of text.toLowerCase().matchAll(/\p{L}+/gu)) {
			const word = match[0];
			const length = Array.from(word).length;
			if (length >= MIN_LENGTH && length <= MAX_LENGTH) seen.add(word);
		}
	}
	return [...seen].sort((a, b) => a.localeCompare(b));
}

/** How useful a word is for the weak keys: each weak key it has counts by its weight, a repeat a little, and long words count less. */
export function wordScore(word: string, keys: readonly WeightedKey[]): number {
	const chars = Array.from(word);
	let score = 0;
	for (const { key, weight } of keys) {
		const n = chars.filter((c) => c === key).length;
		if (n > 0) score += weight * (1 + 0.25 * (n - 1));
	}
	return score / Math.sqrt(chars.length);
}

function pickWeighted<T>(items: readonly T[], weight: (item: T) => number, rng: Rng): number {
	const total = items.reduce((sum, item) => sum + weight(item), 0);
	let at = rng.next() * total;
	for (let i = 0; i < items.length; i++) {
		at -= weight(items[i] as T);
		if (at < 0) return i;
	}
	return items.length - 1;
}

/**
 * Choose `count` different words from your own vocabulary that give the weak keys the most practice. The
 * choice is weighted by score, not strictly the top ones, so each drill differs. With no weak keys, or
 * too few matching words, it fills up with other words at random.
 */
export function buildDrill(vocabulary: readonly string[], keys: readonly WeightedKey[], count: number, rng: Rng): string[] {
	const scored = vocabulary.map((word) => ({ word, score: wordScore(word, keys) })).filter((w) => w.score > 0);
	const chosen: string[] = [];
	const pool = [...scored].sort((a, b) => b.score - a.score || a.word.localeCompare(b.word)).slice(0, Math.max(count * 4, 40));
	while (chosen.length < count && pool.length > 0) {
		const i = pickWeighted(pool, (w) => w.score, rng);
		chosen.push((pool.splice(i, 1)[0] as { word: string }).word);
	}
	if (chosen.length < count) {
		const used = new Set(chosen);
		const rest = vocabulary.filter((w) => !used.has(w));
		while (chosen.length < count && rest.length > 0) chosen.push(rest.splice(Math.floor(rng.next() * rest.length), 1)[0] as string);
	}
	return chosen;
}

/** A short stable hash, so the same words always give the same chunk id. */
function hash(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

/** A chunk of drill words. It belongs to no note (its path is empty), so it never reaches the schedule or a note's history. */
export function drillChunk(words: readonly string[], index: number): Chunk {
	const text = words.join(' ');
	const contentHash = hash(text);
	return { id: `drill-${contentHash}:${index}`, notePath: '', headingPath: [], text, wordCount: words.length, keyTerms: [], contentHash, index };
}

/** Split drill words into chunks of `size` words. */
export function drillChunks(words: readonly string[], size = 25): Chunk[] {
	const out: Chunk[] = [];
	for (let i = 0; i < words.length; i += size) out.push(drillChunk(words.slice(i, i + size), out.length));
	return out;
}
