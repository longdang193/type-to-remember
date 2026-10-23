import type { Chunk } from '../types';

/** One opted-in note in the picker index. Chunks load in the background, so they may be absent. */
export interface NoteRecord {
	path: string;
	/** File name without ".md". */
	name: string;
	/** Containing folder ("" for the vault root). */
	folder: string;
	optIn: 'property' | 'tag';
	chunks?: Chunk[];
	/** Total body words, once chunks are loaded. */
	words?: number;
}

export interface FolderNode {
	/** Vault-relative path ("" for the root). */
	path: string;
	name: string;
	folders: FolderNode[];
	notes: NoteRecord[];
}

export type CheckState = 'none' | 'some' | 'all';
export type PickerFilter = 'all' | 'new' | 'updated' | 'due' | 'weak';
export type RowKind = 'folder' | 'note' | 'heading';

/** One visible line of the tree. */
export interface TreeRow {
	/** Stable across rebuilds: "f:<path>", "n:<path>" or "h:<path>#<heading key>". */
	id: string;
	kind: RowKind;
	depth: number;
	label: string;
	/** Folder path, or the note path for notes and headings. */
	path: string;
	headingPath?: string[];
	expandable: boolean;
	expanded: boolean;
	check: CheckState;
	/** Checked but not changeable (covered by a selected note or heading, or nothing to select). */
	checkDisabled: boolean;
	/** Text badges (never colour alone). */
	badges: string[];
	detail: string;
	/** How well the note is known, 0 to 1, for a strength bar; null when it is not known. */
	strength: number | null;
}

export const HEADING_SEPARATOR = '\u0001';

export const folderRowId = (path: string): string => `f:${path}`;
export const noteRowId = (path: string): string => `n:${path}`;
export const headingRowId = (path: string, headingPath: readonly string[]): string =>
	`h:${path}#${headingPath.join(HEADING_SEPARATOR)}`;
