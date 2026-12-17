import { describe, expect, it } from 'vitest';
import { cellWidth, CODE_TAB_SPACES, expandCodeTabs, layoutLines, layoutLiteralLines, splitIntoLines, textCells } from './lines';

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
	const texts = (text: string, cells: number): string[] => layoutLines(text, width(cells)).map((l) => l.text.trimEnd());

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
		expect(lines.map((l) => l.text).join('')).toBe(text);
		for (const line of lines) expect(text.slice(line.start, line.start + line.text.length)).toBe(line.text);
	});
	it('never exceeds the width except for a single over-long word', () => {
		const text = Array.from({ length: 80 }, (_, i) => `w${'x'.repeat(i % 7)}`).join(' ');
		for (const cells of [10, 17, 33, 80, 200]) {
			for (const line of layoutLines(text, width(cells))) expect(textCells(line.text.trimEnd())).toBeLessThanOrEqual(cells);
		}
	});
	it('is empty for empty text', () => {
		expect(layoutLines('', width(20))).toEqual([]);
	});
	it('leaves the word-count layout exactly as before, now with positions', () => {
		const text = 'a b c d e f g h i j k';
		const lines = layoutLines(text);
		expect(lines.map((l) => l.text.trimEnd())).toEqual(splitIntoLines(text));
		expect(lines[1]?.start).toBe(text.indexOf(lines[1]?.text ?? ''));
	});
});

describe('the space where a line breaks', () => {
	it('belongs to the line before it, so the lines of a paragraph put back together are the text', () => {
		const text = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet';
		for (const layout of [{ kind: 'words' as const }, { kind: 'width' as const, maxCells: 20 }]) {
			const lines = layoutLines(text, layout);
			expect(lines.length).toBeGreaterThan(1);
			expect(lines.map((l) => l.text).join('')).toBe(text);
			for (const line of lines.slice(0, -1)) expect(line.text.endsWith(' ')).toBe(true);
			expect(lines[lines.length - 1]?.text.endsWith(' ')).toBe(false);
		}
	});
	it('is not added where a newline breaks the text, because a newline is not typed', () => {
		const lines = layoutLines('Networking\nalpha bravo charlie', { kind: 'width', maxCells: 100 });
		expect(lines.map((l) => l.text)).toEqual(['Networking', 'alpha bravo charlie']);
	});
	it('is also on a line that holds one long word', () => {
		const lines = layoutLines('see https://example.com/a/long/path now', { kind: 'width', maxCells: 12 });
		expect(lines.map((l) => l.text)).toEqual(['see ', 'https://example.com/a/long/path ', 'now']);
	});
});

describe('layoutLiteralLines', () => {
	it('returns empty for empty input', () => {
		expect(layoutLiteralLines('')).toEqual([]);
	});

	it('preserves leading indentation, repeated internal spaces, trailing spaces, and long lines without wrapping', () => {
		const code = '  const   x = "a  b";  \n    const veryLongIdentifierNameThatExceedsNormalLineWidths = 1234567890;';
		const lines = layoutLiteralLines(code);
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatchObject({
			text: '  const   x = "a  b";  ',
			start: 0,
			inputStart: 0,
			inputEnd: '  const   x = "a  b";  '.length,
			isEmpty: false,
			tabExpanded: false,
			byteExact: true,
		});
		expect(lines[1]?.text).toBe('    const veryLongIdentifierNameThatExceedsNormalLineWidths = 1234567890;');
		expect(lines[1]?.start).toBe('  const   x = "a  b";  \n'.length);
	});

	it('maps each literal tab to four practice spaces without claiming byte-exact matching', () => {
		expect(CODE_TAB_SPACES).toBe('    ');
		expect(expandCodeTabs('\ta\t\tb')).toBe('    a        b');

		const code = 'fn():\n\tif x:\n\t\treturn 1';
		const lines = layoutLiteralLines(code);
		expect(lines.map((l) => l.text)).toEqual([
			'fn():',
			'    if x:',
			'        return 1',
		]);
		expect(lines.map((l) => ({ tabExpanded: l.tabExpanded, byteExact: l.byteExact }))).toEqual([
			{ tabExpanded: false, byteExact: true },
			{ tabExpanded: true, byteExact: false },
			{ tabExpanded: true, byteExact: false },
		]);
		expect(lines[1]?.start).toBe('fn():\n'.length);
		expect(lines[2]?.start).toBe('fn():\n    if x:\n'.length);
		expect(code.slice(lines[2]!.inputStart, lines[2]!.inputEnd)).toBe('\t\treturn 1');
	});

	it('preserves single and consecutive empty lines and handles CRLF line endings', () => {
		const code = 'a\r\n\r\n\r\nb';
		const lines = layoutLiteralLines(code);
		expect(lines.map((l) => ({ text: l.text, isEmpty: l.isEmpty }))).toEqual([
			{ text: 'a', isEmpty: false },
			{ text: '', isEmpty: true },
			{ text: '', isEmpty: true },
			{ text: 'b', isEmpty: false },
		]);
		expect(lines.map((l) => code.slice(l.inputStart, l.inputEnd))).toEqual(['a', '', '', 'b']);
		expect(lines[3]?.start).toBe('a\n\n\n'.length);
	});
});
