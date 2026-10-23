import { count } from '../stats/format';
import type { Chunk } from '../types';
import { headingTree } from './headings';
import type { HeadingNode } from './headings';
import { matchesTokens, parseQuery } from './search';
import type { Selection } from './selection';
import { noteStatus } from './status';
import type { NoteStatusInfo } from './status';
import type { CheckState, FolderNode, NoteRecord, PickerFilter, TreeRow } from './types';
import { folderRowId, headingRowId, noteRowId } from './types';

export interface RowInput {
	root: FolderNode;
	/** Row ids of expanded folders, notes and headings. */
	expanded: ReadonlySet<string>;
	query: string;
	filter: PickerFilter;
	selection: Selection;
	/** Chunk ids typed before, per note path. */
	practised: ReadonlyMap<string, ReadonlySet<string>>;
	minNoteWords: number;
	/** Spaced-repetition facts per note path, when available. */
	schedule?: {
		due: ReadonlyMap<string, number>;
		weak: ReadonlyMap<string, number>;
		strength: ReadonlyMap<string, number>;
	};
}

const headingCache = new WeakMap<readonly Chunk[], HeadingNode[]>();

/** A note's heading tree, remembered per chunk list so rebuilding rows stays cheap. */
function headingsOf(chunks: readonly Chunk[]): HeadingNode[] {
	let tree = headingCache.get(chunks);
	if (!tree) {
		tree = headingTree(chunks);
		headingCache.set(chunks, tree);
	}
	return tree;
}

/** A note is too short to practise once its chunks are known and hold too few words. */
export function isTooShort(note: NoteRecord, minNoteWords: number): boolean {
	return note.chunks !== undefined && (note.words ?? 0) < minNoteWords;
}

function statusOf(note: NoteRecord, input: RowInput): NoteStatusInfo | null {
	return noteStatus(note.chunks, input.practised.get(note.path));
}

function passesFilter(info: NoteStatusInfo | null, filter: PickerFilter, note: NoteRecord, input: RowInput): boolean {
	if (filter === 'all') return true;
	if (filter === 'due') return (input.schedule?.due.get(note.path) ?? 0) > 0;
	if (filter === 'weak') return (input.schedule?.weak.get(note.path) ?? 0) > 0;
	return info?.status === filter;
}

/** Keep a heading if it, or anything beneath it, matches. */
function filterHeadings(nodes: readonly HeadingNode[], tokens: readonly string[]): HeadingNode[] {
	const out: HeadingNode[] = [];
	for (const node of nodes) {
		const children = filterHeadings(node.children, tokens);
		if (matchesTokens(node.label, tokens) || children.length > 0) out.push({ ...node, children });
	}
	return out;
}

/** Notes (with their paths) that the current search and filter show under a folder. */
export function visibleNotesUnder(folder: FolderNode, input: RowInput): NoteRecord[] {
	const tokens = parseQuery(input.query);
	const out: NoteRecord[] = [];
	const walk = (node: FolderNode): void => {
		for (const sub of node.folders) walk(sub);
		for (const note of node.notes) {
			if (!passesFilter(statusOf(note, input), input.filter, note, input)) continue;
			if (tokens.length > 0 && !noteMatches(note, tokens)) continue;
			out.push(note);
		}
	};
	walk(folder);
	return out;
}

function noteMatches(note: NoteRecord, tokens: readonly string[]): boolean {
	if (matchesTokens(note.path, tokens)) return true;
	return note.chunks ? filterHeadings(headingsOf(note.chunks), tokens).length > 0 : false;
}

interface FolderTotals {
	notes: number;
	eligible: number;
	all: number;
	some: number;
	newNotes: number;
}

/**
 * The visible rows of the tree for the current expansion, search, filter and selection. With a
 * search or filter active every folder with a match opens, so results are never hidden.
 */
export function buildRows(input: RowInput): TreeRow[] {
	const tokens = parseQuery(input.query);
	const searching = tokens.length > 0;
	const forceOpen = searching || input.filter !== 'all';
	const rows: TreeRow[] = [];

	const noteRows = (note: NoteRecord, depth: number, emit: boolean): { totals: FolderTotals; shown: boolean } => {
		const info = statusOf(note, input);
		const totals: FolderTotals = { notes: 0, eligible: 0, all: 0, some: 0, newNotes: 0 };
		if (!passesFilter(info, input.filter, note, input)) return { totals, shown: false };
		const nameMatch = matchesTokens(note.path, tokens);
		const headings = note.chunks && (emit || searching) ? headingsOf(note.chunks) : [];
		const matchingHeadings = searching && !nameMatch ? filterHeadings(headings, tokens) : [];
		if (searching && !nameMatch && matchingHeadings.length === 0) return { totals, shown: false };

		const tooShort = isTooShort(note, input.minNoteWords);
		const state = input.selection.noteState(note.path);
		totals.notes = 1;
		if (!tooShort) {
			totals.eligible = 1;
			if (state === 'all') totals.all = 1;
			else if (state === 'some') totals.some = 1;
			if (info?.status === 'new') totals.newNotes = 1;
		}
		if (!emit) return { totals, shown: true };

		const id = noteRowId(note.path);
		const badges: string[] = [];
		const dueCount = input.schedule?.due.get(note.path) ?? 0;
		if (dueCount > 0) badges.push(`${dueCount} due`);
		if (tooShort) badges.push('too short');
		else if (info?.status === 'new') badges.push('new');
		else if (info?.status === 'updated') badges.push('updated');
		const showHeadings = headings.length > 0 && (input.expanded.has(id) || matchingHeadings.length > 0);
		rows.push({
			id,
			kind: 'note',
			depth,
			label: note.name,
			path: note.path,
			expandable: !note.chunks || headings.length > 0,
			expanded: showHeadings,
			check: state,
			checkDisabled: tooShort,
			badges,
			detail: note.chunks ? `${count(note.chunks.length, 'chunk')} · ${count(note.words ?? 0, 'word')}` : '',
			strength: input.schedule?.strength.get(note.path) ?? null,
		});
		if (showHeadings) {
			const shown = matchingHeadings.length > 0 ? matchingHeadings : headings;
			headingRows(note, shown, depth + 1);
		}
		return { totals, shown: true };
	};

	const headingRows = (note: NoteRecord, nodes: readonly HeadingNode[], depth: number): void => {
		for (const node of nodes) {
			const id = headingRowId(note.path, node.path);
			const check = input.selection.headingState(note.path, node.path);
			const open = node.children.length > 0 && (forceOpen || input.expanded.has(id));
			rows.push({
				id,
				kind: 'heading',
				depth,
				label: node.label,
				path: note.path,
				headingPath: node.path,
				expandable: node.children.length > 0,
				expanded: open,
				check: check.state,
				checkDisabled: check.locked,
				badges: [],
				strength: null,
				detail: count(node.chunkCount, 'chunk'),
			});
			if (open) headingRows(note, node.children, depth + 1);
		}
	};

	const folderRows = (folder: FolderNode, depth: number, emit: boolean): { totals: FolderTotals; shown: boolean } => {
		const totals: FolderTotals = { notes: 0, eligible: 0, all: 0, some: 0, newNotes: 0 };
		const id = folderRowId(folder.path);
		const open = forceOpen || input.expanded.has(id);
		const index = rows.length;
		if (emit) rows.push(undefined as unknown as TreeRow); // filled in once the children are known
		const addTotals = (t: FolderTotals): void => {
			totals.notes += t.notes;
			totals.eligible += t.eligible;
			totals.all += t.all;
			totals.some += t.some;
			totals.newNotes += t.newNotes;
		};
		for (const sub of folder.folders) addTotals(folderRows(sub, depth + 1, emit && open).totals);
		for (const note of folder.notes) addTotals(noteRows(note, depth + 1, emit && open).totals);

		const shown = totals.notes > 0 || (!forceOpen && folder.folders.length + folder.notes.length === 0);
		if (emit) {
			if (!shown) {
				rows.splice(index, 1);
			} else {
				let check: CheckState = 'none';
				if (totals.eligible > 0 && totals.all === totals.eligible) check = 'all';
				else if (totals.all + totals.some > 0) check = 'some';
				rows[index] = {
					id,
					kind: 'folder',
					depth,
					label: folder.name,
					path: folder.path,
					expandable: true,
					expanded: open,
					check,
					checkDisabled: totals.eligible === 0,
					badges: totals.newNotes > 0 ? [`${totals.newNotes} new`] : [],
					strength: null,
					detail: count(totals.notes, 'note'),
				};
			}
		}
		return { totals, shown };
	};

	// The root is not a row: its folders and notes are the top level.
	for (const sub of input.root.folders) folderRows(sub, 0, true);
	for (const note of input.root.notes) noteRows(note, 0, true);
	return rows;
}
