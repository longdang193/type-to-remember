import { renamedPath } from '../picker/rename';

/** A rename the plugin saw: a file, or a whole folder (every note beneath it moved). */
export interface PathAlias {
	from: string;
	to: string;
	folder: boolean;
	/** When it happened, in epoch milliseconds. */
	at: number;
}

/** A note path as it was at `atMs`, mapped to where that note lives now. */
export type PathResolver = (path: string, atMs: number) => string;

export const identityResolver: PathResolver = (path) => path;

/**
 * Follow renames made after a moment in time. Only later renames apply, so a new note that reuses an
 * old name is not mistaken for the note that used to have it.
 */
export function buildAliasResolver(aliases: readonly PathAlias[]): PathResolver {
	const ordered = [...aliases].sort((a, b) => a.at - b.at);
	return (path, atMs) => {
		let current = path;
		for (const alias of ordered) {
			if (alias.at <= atMs) continue;
			if (alias.folder) {
				const next = renamedPath(current, alias.from, alias.to);
				if (next !== null) current = next;
			} else if (current === alias.from) {
				current = alias.to;
			}
		}
		return current;
	};
}

export function isPathAlias(value: unknown): value is PathAlias {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return typeof v.from === 'string' && typeof v.to === 'string' && typeof v.folder === 'boolean' && typeof v.at === 'number';
}
