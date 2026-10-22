/** Remove a leading YAML frontmatter block. Only a block at the very start of the note counts. */
export function stripFrontmatter(markdown: string): string {
	const normalised = markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown;
	const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(normalised);
	return match ? normalised.slice(match[0].length) : normalised;
}
