import { describe, expect, it } from 'vitest';
import { splitIntoLines } from './lines';

const words = (n: number): string => Array.from({ length: n }, (_, i) => `w${i + 1}`).join(' ');
const sizes = (text: string): number[] => splitIntoLines(text).map((l) => l.split(' ').length);

describe('splitIntoLines', () => {
	it('keeps a short text as one line', () => {
		expect(splitIntoLines('one two three')).toEqual(['one two three']);
	});

	it('uses 5 to 8 words per line for any run of 10 or more words', () => {
		for (let n = 10; n <= 120; n++) {
			for (const size of sizes(words(n))) {
				expect(size).toBeGreaterThanOrEqual(5);
				expect(size).toBeLessThanOrEqual(8);
			}
		}
	});

	it('never exceeds 8 words, even for 9 words', () => {
		expect(sizes(words(9))).toEqual([5, 4]);
	});

	it('keeps every word exactly once and in order', () => {
		const text = words(53);
		expect(splitIntoLines(text).join(' ')).toBe(text);
	});

	it('is independent of anything but the words (stable across pane widths)', () => {
		expect(splitIntoLines(words(40))).toEqual(splitIntoLines(words(40)));
	});

	it('gives a long token its own line', () => {
		const url = 'https://example.com/a/very/long/path/to/something';
		expect(splitIntoLines(`see the docs at ${url} for more detail please`)).toEqual([
			'see the docs at',
			url,
			'for more detail please',
		]);
	});

	it('treats a newline as a hard break, so a typed heading is its own line', () => {
		expect(splitIntoLines(`Networking\n${words(6)}`)).toEqual(['Networking', words(6)]);
	});

	it('keeps punctuation attached to words', () => {
		expect(splitIntoLines('Hello, world! (really) "yes".')).toEqual(['Hello, world! (really) "yes".']);
	});

	it('returns nothing for empty text', () => {
		expect(splitIntoLines('')).toEqual([]);
		expect(splitIntoLines('  \n ')).toEqual([]);
	});
});
