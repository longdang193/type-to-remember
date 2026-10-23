/** Lower-case words of a search box; every word must be found. */
export function parseQuery(query: string): string[] {
	return query
		.toLowerCase()
		.split(/\s+/)
		.filter((token) => token !== '');
}

export function matchesTokens(text: string, tokens: readonly string[]): boolean {
	if (tokens.length === 0) return true;
	const haystack = text.toLowerCase();
	return tokens.every((token) => haystack.includes(token));
}
