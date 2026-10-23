import type { PoolFilter, PoolNote } from './types';

const clean = (folder: string): string => folder.replace(/^\/+|\/+$/g, '');

/** The folder a note sits in ("" at the vault root). */
export function folderOf(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash < 0 ? '' : path.slice(0, slash);
}

/** Is this note in the folder (or, with subfolders, under it)? The root folder holds everything. */
export function inFolder(path: string, folder: string, subfolders: boolean): boolean {
	const target = clean(folder);
	const dir = folderOf(path);
	if (target === '') return subfolders || dir === '';
	return dir === target || (subfolders && dir.startsWith(`${target}/`));
}

const normaliseTag = (tag: string): string => tag.replace(/^#/, '').trim().toLowerCase();

/** A tag matches itself and the tags nested under it (project matches project/alpha). */
export function hasTag(tags: readonly string[], wanted: string): boolean {
	const target = normaliseTag(wanted);
	return tags.some((tag) => {
		const t = normaliseTag(tag);
		return t === target || t.startsWith(`${target}/`);
	});
}

/** Does the filter allow this note, before length is considered? Exclude wins. */
export function matches(note: PoolNote, filter: PoolFilter): boolean {
	if (filter.onlyOptedIn && !note.optedIn) return false;
	if (filter.excludeFolders.some((f) => inFolder(note.path, f, filter.subfolders))) return false;
	if (filter.excludeTags.some((t) => hasTag(note.tags, t))) return false;
	if (filter.includeFolders.length > 0 && !filter.includeFolders.some((f) => inFolder(note.path, f, filter.subfolders))) return false;
	if (filter.includeTags.length > 0 && !filter.includeTags.some((t) => hasTag(note.tags, t))) return false;
	return true;
}

export interface Pool {
	notes: PoolNote[];
	/** Left out because they have fewer typeable words than the minimum. */
	tooShort: number;
	/** In the pool, but their text has not been read yet. */
	unscanned: number;
	chunks: number;
	words: number;
}

/** The notes that can be drawn, with their combined size as far as it is known. */
export function buildPool(notes: readonly PoolNote[], filter: PoolFilter, minWords: number): Pool {
	const pool: Pool = { notes: [], tooShort: 0, unscanned: 0, chunks: 0, words: 0 };
	for (const note of notes) {
		if (!matches(note, filter)) continue;
		if (note.words !== null && note.words < minWords) {
			pool.tooShort++;
			continue;
		}
		pool.notes.push(note);
		if (note.words === null) pool.unscanned++;
		else {
			pool.words += note.words;
			pool.chunks += note.chunks ?? 0;
		}
	}
	pool.notes.sort((a, b) => a.path.localeCompare(b.path));
	return pool;
}

/** A stable name for what the pool covers, so a shuffle bag starts over when the pool changes. */
export function poolKey(filter: PoolFilter): string {
	const list = (items: readonly string[], f: (s: string) => string): string[] => items.map(f).sort();
	return JSON.stringify([
		list(filter.includeFolders, clean),
		list(filter.excludeFolders, clean),
		filter.subfolders,
		list(filter.includeTags, normaliseTag),
		list(filter.excludeTags, normaliseTag),
		filter.onlyOptedIn,
	]);
}
