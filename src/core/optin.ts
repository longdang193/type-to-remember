/** Frontmatter key that opts a note in. */
export const OPT_IN_PROPERTY = 'type-to-remember';
/** Tag (without the #) that opts a note in. */
export const OPT_IN_TAG = 'remember';

export interface OptInSource {
	/** Parsed frontmatter, if any. */
	frontmatter?: Record<string, unknown> | null;
	/** Every tag on the note, frontmatter and inline, as Obsidian reports them (with the leading #). */
	tags?: readonly string[] | null;
}

export type OptInReason = 'property' | 'tag';

function isTrueLike(value: unknown): boolean {
	if (value === true) return true;
	return typeof value === 'string' && ['true', 'yes'].includes(value.trim().toLowerCase());
}

/** Why a note is opted in, or null if it is not. The property wins when both are present. */
export function optInReason(source: OptInSource): OptInReason | null {
	if (isTrueLike(source.frontmatter?.[OPT_IN_PROPERTY])) return 'property';
	const wanted = `#${OPT_IN_TAG}`.toLowerCase();
	for (const tag of source.tags ?? []) {
		const lower = tag.toLowerCase();
		if (lower === wanted || lower.startsWith(`${wanted}/`)) return 'tag';
	}
	return null;
}

export function isOptedIn(source: OptInSource): boolean {
	return optInReason(source) !== null;
}
