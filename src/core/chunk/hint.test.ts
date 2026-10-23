import { describe, expect, it } from 'vitest';
import { textCells } from './lines';
import { hintText } from './hint';

describe('hintText', () => {
	it('keeps the first letter of each word and hides the rest', () => {
		expect(hintText('The quick brown fox')).toBe('T__ q____ b____ f__');
	});
	it('keeps punctuation and digits visible where they start a word', () => {
		expect(hintText('Hello, world! (it\'s 2026.)')).toBe('H____, w____! (i_\'_ 2___.)');
	});
	it('keeps the width of the line, including wide characters', () => {
		for (const line of ['The quick brown fox', '日本語 テスト words', 'café olé 100%']) expect(textCells(hintText(line))).toBe(textCells(line));
	});
	it('handles empty lines and single letters', () => {
		expect(hintText('')).toBe('');
		expect(hintText('a I')).toBe('a I');
	});
});
