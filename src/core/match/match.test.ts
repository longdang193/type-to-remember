import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_OPTIONS } from '../defaults';
import type { MatchOptions } from '../types';
import { alignOptionalPunctuation, charsMatch, evaluateLine, normaliseText } from './match';

const opts = (over: Partial<MatchOptions> = {}): MatchOptions => ({ ...DEFAULT_MATCH_OPTIONS, ...over });

describe('charsMatch (table)', () => {
	const cases: [string, string, string, Partial<MatchOptions>, boolean][] = [
		['same letter', 'a', 'a', {}, true],
		['different letter', 'a', 'b', {}, false],
		['case ignored by default', 'A', 'a', {}, true],
		['case strict', 'A', 'a', { caseSensitive: true }, false],
		['smart apostrophe', '’', "'", {}, true],
		['smart double quote', '“', '"', {}, true],
		['en dash for hyphen', '–', '-', {}, true],
		['em dash for hyphen', '—', '-', {}, true],
		['non-breaking space', ' ', ' ', {}, true],
		['punctuation for punctuation (lenient)', ',', '.', {}, true],
		['punctuation for punctuation (strict)', ',', '.', { punctuationStrict: true }, false],
		['punctuation never stands in for a letter', ',', 'a', {}, false],
		['letter never stands in for punctuation', 'a', ',', {}, false],
		['space is not punctuation', ' ', ',', {}, false],
		['accented letters differ from plain', 'é', 'e', {}, false],
		['CJK matches itself', '日', '日', {}, true],
	];
	it.each(cases)('%s', (_name, expected, typed, over, result) => {
		expect(charsMatch(expected, typed, opts(over))).toBe(result);
	});
});

describe('evaluateLine', () => {
	it('marks correct, wrong and pending characters', () => {
		expect(evaluateLine('cat', 'cx', opts())).toEqual(['correct', 'wrong', 'pending']);
	});
	it('is all pending for no input', () => {
		expect(evaluateLine('cat', '', opts())).toEqual(['pending', 'pending', 'pending']);
	});
	it('works on code points, so an emoji is one character', () => {
		expect(evaluateLine('a🎉b', 'a🎉', opts())).toEqual(['correct', 'correct', 'pending']);
	});
	it('accepts a decomposed accent typed for a composed one (NFC)', () => {
		expect(evaluateLine('café', 'café', opts())).toEqual(['correct', 'correct', 'correct', 'correct']);
	});
	it('ignores case by default and honours strict case', () => {
		expect(evaluateLine('Hi', 'hi', opts())).toEqual(['correct', 'correct']);
		expect(evaluateLine('Hi', 'hi', opts({ caseSensitive: true }))).toEqual(['wrong', 'correct']);
	});
});

describe('optional punctuation alignment', () => {
	it('consumes omitted punctuation at the start, middle and end without moving later characters', () => {
		const aligned = alignOptionalPunctuation('“Hello,” world!', 'Hello world', opts());
		expect(aligned.typed).toBe('“Hello,” world!');
		expect(aligned.autoConsumedOffsets).toEqual([0, 6, 7, 14]);
		expect(evaluateLine('“Hello,” world!', 'Hello world', opts())[0]).toBe('pending');
	});
	it('accepts entered punctuation and skips extraneous punctuation before required letters', () => {
		expect(alignOptionalPunctuation('a,b', 'a!b', opts()).typed).toBe('a!b');
	});
	it('consumes punctuation-only ranges without requiring a keystroke', () => {
		expect(alignOptionalPunctuation('?!', '', opts())).toMatchObject({ typed: '?!', autoConsumedOffsets: [0, 1] });
	});
	it('keeps strict punctuation and Unicode code-point offsets', () => {
		expect(alignOptionalPunctuation('é—猫', 'é猫', opts()).autoConsumedOffsets).toEqual([1]);
		expect(alignOptionalPunctuation('a,b', 'ab', opts({ punctuationStrict: true })).typed).toBe('ab');
	});
});

describe('normaliseText', () => {
	it('folds quotes and dashes, collapses spaces and applies NFC', () => {
		expect(normaliseText('It’s  a “good”—day\n', { caseSensitive: false })).toBe('it\'s a "good"-day');
	});
	it('keeps case when strict', () => {
		expect(normaliseText('Hello', { caseSensitive: true })).toBe('Hello');
	});
});
