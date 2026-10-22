/** A token longer than this (a URL, say) gets its own display line. */
export const LONG_TOKEN_LENGTH = 24;
const MAX_LINE_WORDS = 8;

/** Spread n words over the fewest lines of at most 8 words, sizes differing by at most one. */
function evenSizes(count: number): number[] {
	const lines = Math.ceil(count / MAX_LINE_WORDS);
	const base = Math.floor(count / lines);
	const extra = count % lines;
	return Array.from({ length: lines }, (_, i) => (i < extra ? base + 1 : base));
}

/**
 * Break chunk text into display lines of 5 to 8 words (a run of fewer than 5 words, or the single
 * case of 9, can be shorter). Lines depend on word count only, never on pane width. A newline in the
 * text (a typed heading) is a hard break.
 */
export function splitIntoLines(text: string): string[] {
	const lines: string[] = [];
	for (const segment of text.split('\n')) {
		const tokens = segment.trim().split(/\s+/).filter((t) => t !== '');
		let run: string[] = [];
		const flushRun = (): void => {
			let at = 0;
			for (const size of evenSizes(run.length)) {
				lines.push(run.slice(at, at + size).join(' '));
				at += size;
			}
			run = [];
		};
		for (const token of tokens) {
			if (Array.from(token).length > LONG_TOKEN_LENGTH) {
				flushRun();
				lines.push(token);
			} else {
				run.push(token);
			}
		}
		flushRun();
	}
	return lines.filter((line) => line !== '');
}
