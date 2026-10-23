import { cellWidth } from './lines';

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * The Hint level's prompt: the first letter or digit of each word is shown and the rest are
 * underscores; punctuation and spaces stay. Wide characters become a wide underscore, so the hint is
 * exactly as wide as the line it stands for.
 */
export function hintText(line: string): string {
	let out = '';
	let started = false;
	for (const ch of line) {
		if (ch === ' ') {
			started = false;
			out += ch;
		} else if (LETTER_OR_DIGIT.test(ch)) {
			if (started) out += cellWidth(ch) === 2 ? '＿' : '_';
			else {
				out += ch;
				started = true;
			}
		} else {
			out += ch;
		}
	}
	return out;
}
