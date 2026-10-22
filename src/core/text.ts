/** Number of whitespace-separated words. */
export function countWords(text: string): number {
	const trimmed = text.trim();
	return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

/** Collapse any run of whitespace (including newlines) to one space and trim. */
export function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}
