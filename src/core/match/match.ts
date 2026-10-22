import { collapseWhitespace } from '../text';
import type { MatchOptions } from '../types';

export type CharState = 'correct' | 'wrong' | 'pending';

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
	const got = Array.from(typed.normalize('NFC'));
	return want.map((ch, i) => {
		const t = got[i];
		if (t === undefined) return 'pending';
		return charsMatch(ch, t, options) ? 'correct' : 'wrong';
	});
}

/** Normalise whole strings for comparison and hashing: NFC, folded quotes and dashes, single spaces. */
export function normaliseText(text: string, options: Pick<MatchOptions, 'caseSensitive'>): string {
	const folded = Array.from(text.normalize('NFC'), (ch) => normaliseChar(ch, options)).join('');
	return collapseWhitespace(folded);
}
