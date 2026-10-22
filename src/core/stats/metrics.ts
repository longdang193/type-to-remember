/** Words per minute from a character count: one "word" is five characters. */
function wpm(chars: number, activeSeconds: number): number {
	if (activeSeconds <= 0 || chars <= 0) return 0;
	return chars / 5 / (activeSeconds / 60);
}

/** Raw WPM: every typed character (corrected mistakes included) divided by five, per minute. */
export function rawWpm(typedChars: number, activeSeconds: number): number {
	return wpm(typedChars, activeSeconds);
}

/** Net WPM: characters correct in the final text divided by five, per minute. */
export function netWpm(correctChars: number, activeSeconds: number): number {
	return wpm(correctChars, activeSeconds);
}

/** Correct keystrokes over all keystrokes, 0 to 1. Corrected mistakes still count against it. */
export function accuracy(correctKeystrokes: number, totalKeystrokes: number): number {
	return totalKeystrokes <= 0 ? 0 : correctKeystrokes / totalKeystrokes;
}
