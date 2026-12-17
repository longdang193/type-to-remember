import { collapseWhitespace } from '../text';
import type { MatchOptions } from '../types';

export type CharState = 'correct' | 'wrong' | 'pending';

export interface PunctuationAlignment {
	/** Source-aligned prefix, including punctuation consumed without input. */
	typed: string;
	/** UTF-16 offsets relative to the supplied expected string. */
	autoConsumedOffsets: number[];
	/** Input code points paired with source characters. */
	matchedInput: string[];
	/** Raw input code-point offsets consumed as structural separators. */
	syntheticInputOffsets: number[];
}

const FOLDED: Record<string, string> = {
	'‘': "'",
	'’': "'",
	'‚': "'",
	'‛': "'",
	'“': '"',
	'”': '"',
	'„': '"',
	'‐': '-',
	'‑': '-',
	'‒': '-',
	'–': '-',
	'—': '-',
	'−': '-',
	' ': ' ',
};

const PUNCTUATION = /^\p{P}$/u;

/** Align raw prose input to source text while making source punctuation optional. */
export function alignOptionalPunctuation(expected: string, input: string, options: MatchOptions, syntheticOffsets: readonly number[] = []): PunctuationAlignment {
	const want = Array.from(expected.normalize('NFC'));
	const got = Array.from(input.normalize('NFC'));
	const typed: string[] = [];
	const autoConsumedOffsets: number[] = [];
	const matchedInput: string[] = [];
	const syntheticInputOffsets: number[] = [];
	let inputIndex = 0;
	let utf16Offset = 0;
	for (let sourceIndex = 0; sourceIndex < want.length; sourceIndex++) {
		const source = want[sourceIndex] ?? '';
		if (syntheticOffsets.includes(utf16Offset)) {
			typed.push(source);
			matchedInput.push('');
			if (/^\s$/u.test(source) && /^\s$/u.test(got[inputIndex] ?? '')) {
				syntheticInputOffsets.push(inputIndex);
				inputIndex++;
			}
			utf16Offset += source.length;
			continue;
		}
		const sourceIsPunctuation = PUNCTUATION.test(source);
		while (!options.punctuationStrict && inputIndex < got.length && PUNCTUATION.test(got[inputIndex] ?? '') && !sourceIsPunctuation && !/^\s$/u.test(source)) inputIndex++;
		const actual = got[inputIndex];
		if (!options.punctuationStrict && sourceIsPunctuation && (actual === undefined || !PUNCTUATION.test(actual))) {
			typed.push(source);
			autoConsumedOffsets.push(utf16Offset);
			matchedInput.push('');
		} else if (actual !== undefined) {
			typed.push(actual);
			matchedInput.push(actual);
			inputIndex++;
		} else break;
		utf16Offset += source.length;
	}
	while (inputIndex < got.length) {
		const extra = got[inputIndex++] ?? '';
		if (PUNCTUATION.test(extra)) continue;
		typed.push(extra);
		matchedInput.push(extra);
	}
	return { typed: typed.join(''), autoConsumedOffsets, matchedInput, syntheticInputOffsets };
}

/** Smart quotes, dashes and non-breaking spaces fold to their plain forms; case folds unless strict. */
export function normaliseChar(ch: string, options: Pick<MatchOptions, 'caseSensitive'>): string {
	const folded = FOLDED[ch] ?? ch;
	return options.caseSensitive ? folded : folded.toLowerCase();
}

/**
 * Whether a typed character satisfies an expected one. With punctuation not strict, any punctuation
 * mark stands in for any other (so "," for "." passes) but never for a letter or digit.
 */
export function charsMatch(expected: string, typed: string, options: MatchOptions): boolean {
	const e = normaliseChar(expected, options);
	const t = normaliseChar(typed, options);
	if (e === t) return true;
	return !options.punctuationStrict && PUNCTUATION.test(e) && PUNCTUATION.test(t);
}

/** Per-character state of one line: one entry per expected character (code point). */
export function evaluateLine(expected: string, typed: string, options: MatchOptions): CharState[] {
	const want = Array.from(expected);
	const aligned = options.punctuationStrict ? { typed, autoConsumedOffsets: [], matchedInput: [] } : alignOptionalPunctuation(expected, typed, options);
	const got = Array.from(aligned.typed.normalize('NFC'));
	const auto = new Set(aligned.autoConsumedOffsets);
	let utf16Offset = 0;
	return want.map((ch, i) => {
		const t = got[i];
		const state = auto.has(utf16Offset) || t === undefined ? 'pending' : charsMatch(ch, t, options) ? 'correct' : 'wrong';
		utf16Offset += ch.length;
		return state;
	});
}

/** Normalise whole strings for comparison and hashing: NFC, folded quotes and dashes, single spaces. */
export function normaliseText(text: string, options: Pick<MatchOptions, 'caseSensitive'>): string {
	const folded = Array.from(text.normalize('NFC'), (ch) => normaliseChar(ch, options)).join('');
	return collapseWhitespace(folded);
}
