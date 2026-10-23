import { describe, expect, it } from 'vitest';
import { cellWidth, layoutLines, splitIntoLines, textCells } from './lines';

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

describe('cell widths', () => {
	it('counts wide characters as two cells and combining marks as none', () => {
		expect(cellWidth('a')).toBe(1);
		expect(cellWidth('日')).toBe(2);
		expect(cellWidth('한')).toBe(2);
		expect(cellWidth('Ａ')).toBe(2);
		expect(cellWidth('🎉')).toBe(2);
		expect(cellWidth('\u0301')).toBe(0);
		expect(textCells('ab日')).toBe(4);
		expect(textCells('cafe\u0301')).toBe(4);
	});
});

describe('layoutLines in width layout', () => {
	const width = (maxCells: number) => ({ kind: 'width' as const, maxCells });
	const texts = (text: string, cells: number): string[] => layoutLines(text, width(cells)).map((l) => l.text);

	it('fills each line with whole words up to the width', () => {
		expect(texts('alpha bravo charlie delta echo', 20)).toEqual(['alpha bravo charlie', 'delta echo']);
		expect(texts('alpha bravo charlie delta echo', 19)).toEqual(['alpha bravo charlie', 'delta echo']);
		expect(texts('alpha bravo charlie delta echo', 18)).toEqual(['alpha bravo', 'charlie delta echo']);
	});
	it('puts a word on the next line when it is one cell too wide', () => {
		expect(texts('aaaa bbbb', 9)).toEqual(['aaaa bbbb']);
		expect(texts('aaaa bbbb', 8)).toEqual(['aaaa', 'bbbb']);
	});
	it('gives a word wider than the line its own line', () => {
		expect(texts('see https://example.com/a/long/path now', 12)).toEqual(['see', 'https://example.com/a/long/path', 'now']);
	});
	it('copes with a width smaller than any word', () => {
		expect(texts('alpha bravo', 1)).toEqual(['alpha', 'bravo']);
		expect(texts('alpha bravo', 0)).toEqual(['alpha', 'bravo']);
	});
	it('treats a newline as a hard break, so a typed heading is its own line', () => {
		expect(texts('Networking\nalpha bravo charlie', 100)).toEqual(['Networking', 'alpha bravo charlie']);
	});
	it('counts wide characters as two cells', () => {
		expect(texts('日本 語語 テスト', 9)).toEqual(['日本 語語', 'テスト']);
		expect(texts('日本 語語 テスト', 8)).toEqual(['日本', '語語', 'テスト']);
	});
	it('keeps every word once, in order, and records where each line starts', () => {
		const text = 'one two three four five six seven eight nine ten';
		const lines = layoutLines(text, width(14));
		expect(lines.map((l) => l.text).join(' ')).toBe(text);
		for (const line of lines) expect(text.slice(line.start, line.start + line.text.length)).toBe(line.text);
	});
	it('never exceeds the width except for a single over-long word', () => {
		const text = Array.from({ length: 80 }, (_, i) => `w${'x'.repeat(i % 7)}`).join(' ');
		for (const cells of [10, 17, 33, 80, 200]) {
			for (const line of layoutLines(text, width(cells))) expect(textCells(line.text)).toBeLessThanOrEqual(cells);
		}
	});
	it('is empty for empty text', () => {
		expect(layoutLines('', width(20))).toEqual([]);
	});
	it('leaves the word-count layout exactly as before, now with positions', () => {
		const text = 'a b c d e f g h i j k';
		const lines = layoutLines(text);
		expect(lines.map((l) => l.text)).toEqual(splitIntoLines(text));
		expect(lines[1]?.start).toBe(text.indexOf(lines[1]?.text ?? ''));
	});
});
