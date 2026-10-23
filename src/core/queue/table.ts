import type { QueueNote, Repeat } from './types';

export const COLUMN_IDS = [
	'note',
	'folder',
	'tags',
	'state',
	'order',
	'progress',
	'due',
	'repeat',
	'lastFinished',
	'timesFinished',
	'strength',
	'dueChunks',
] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];

export const COLUMN_LABELS: Record<ColumnId, string> = {
	note: 'Note',
	folder: 'Folder',
	tags: 'Tags',
	state: 'State',
	order: 'Order',
	progress: 'Progress',
	due: 'Due or returns',
	repeat: 'Repeat',
	lastFinished: 'Last finished',
	timesFinished: 'Times finished',
	strength: 'Strength',
	dueChunks: 'Due chunks',
};

/** Columns shown until the user changes them. */
export const DEFAULT_HIDDEN: ColumnId[] = ['folder', 'tags', 'timesFinished', 'dueChunks'];

export const STATE_FILTERS = ['waiting', 'scheduled', 'resting', 'done', 'overdue', 'marked'] as const;
export type StateFilter = (typeof STATE_FILTERS)[number];

export const STATE_FILTER_LABELS: Record<StateFilter, string> = {
	waiting: 'To do',
	scheduled: 'Scheduled',
	resting: 'Resting',
	done: 'Done',
	overdue: 'Overdue',
	marked: 'Marked done',
};

export interface SortKey {
	column: ColumnId;
	dir: 'asc' | 'desc';
}

/** The table's look: saved with the settings. */
export interface QueueView {
	mode: 'list' | 'table';
	sort: SortKey[];
	/** Show only these states; empty shows everything. A note is kept if it matches any of them. */
	states: StateFilter[];
	search: string;
	hidden: ColumnId[];
}

export const DEFAULT_QUEUE_VIEW: QueueView = { mode: 'list', sort: [], states: [], search: '', hidden: DEFAULT_HIDDEN };

/** What the table knows about a note beyond the queue itself. */
export interface QueueDetail {
	tags: string[];
	lastFinished: number | null;
	timesFinished: number;
	strength: number | null;
	dueChunks: number | null;
}

export interface TableRow {
	path: string;
	name: string;
	folder: string;
	tags: string[];
	state: QueueNote['state'];
	overdue: boolean;
	marked: boolean;
	order: number | null;
	typed: number;
	total: number;
	/** The day a scheduled note starts or a resting note returns. */
	dueDay: string | null;
	repeat: string;
	lastFinished: number | null;
	timesFinished: number;
	strength: number | null;
	dueChunks: number | null;
}

export function repeatLabel(repeat: Repeat): string {
	switch (repeat.kind) {
		case 'never':
			return '';
		case 'monthly':
			return 'monthly';
		case 'auto':
			return 'auto';
		case 'days':
			return repeat.days === 1 ? 'daily' : repeat.days === 7 ? 'weekly' : `${repeat.days} days`;
	}
}

const nameOf = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '');
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** One row per queued note. */
export function buildRows(notes: readonly QueueNote[], details: ReadonlyMap<string, QueueDetail>): TableRow[] {
	return notes.map((note) => {
		const d = details.get(note.path);
		return {
			path: note.path,
			name: nameOf(note.path),
			folder: folderOf(note.path),
			tags: d?.tags ?? [],
			state: note.state,
			overdue: note.overdue,
			marked: note.marked,
			order: note.spec.order,
			typed: note.typed,
			total: note.total,
			dueDay: note.dueDay,
			repeat: repeatLabel(note.spec.repeat),
			lastFinished: d?.lastFinished ?? null,
			timesFinished: d?.timesFinished ?? 0,
			strength: d?.strength ?? null,
			dueChunks: d?.dueChunks ?? null,
		};
	});
}

const STATE_RANK: Record<TableRow['state'], number> = { waiting: 0, scheduled: 1, resting: 2, done: 3 };

/** A sortable value for a column: a number, a string, or null when the row has nothing there. */
function valueOf(row: TableRow, column: ColumnId): number | string | null {
	switch (column) {
		case 'note':
			return row.name.toLowerCase();
		case 'folder':
			return row.folder === '' ? null : row.folder.toLowerCase();
		case 'tags':
			return row.tags.length === 0 ? null : row.tags.join(' ').toLowerCase();
		case 'state':
			return STATE_RANK[row.state] * 2 + (row.overdue ? 0 : 1);
		case 'order':
			return row.order;
		case 'progress':
			return row.total === 0 ? null : row.typed / row.total;
		case 'due':
			return row.dueDay;
		case 'repeat':
			return row.repeat === '' ? null : row.repeat;
		case 'lastFinished':
			return row.lastFinished;
		case 'timesFinished':
			return row.timesFinished;
		case 'strength':
			return row.strength;
		case 'dueChunks':
			return row.dueChunks;
	}
}

function compareValues(a: number | string, b: number | string): number {
	if (typeof a === 'number' && typeof b === 'number') return a - b;
	return String(a).localeCompare(String(b), undefined, { numeric: true });
}

/** Sort by each key in turn. Rows with nothing in a column go last, whichever way it sorts. Stable. */
export function sortRows(rows: readonly TableRow[], sort: readonly SortKey[]): TableRow[] {
	const indexed = rows.map((row, index) => ({ row, index }));
	indexed.sort((a, b) => {
		for (const key of sort) {
			const av = valueOf(a.row, key.column);
			const bv = valueOf(b.row, key.column);
			if (av === null && bv === null) continue;
			if (av === null) return 1;
			if (bv === null) return -1;
			const c = compareValues(av, bv);
			if (c !== 0) return key.dir === 'asc' ? c : -c;
		}
		return a.index - b.index;
	});
	return indexed.map((item) => item.row);
}

function matchesState(row: TableRow, filter: StateFilter): boolean {
	if (filter === 'overdue') return row.overdue;
	if (filter === 'marked') return row.marked;
	return row.state === filter;
}

/** Keep rows that match the search words (all of them, in the name, folder or tags) and any chosen state. */
export function filterRows(rows: readonly TableRow[], view: Pick<QueueView, 'states' | 'search'>): TableRow[] {
	const words = view.search.toLowerCase().split(/\s+/).filter((w) => w !== '');
	return rows.filter((row) => {
		if (view.states.length > 0 && !view.states.some((s) => matchesState(row, s))) return false;
		if (words.length === 0) return true;
		const haystack = `${row.name} ${row.folder} ${row.tags.join(' ')}`.toLowerCase();
		return words.every((w) => haystack.includes(w));
	});
}

/**
 * The next sort after a click on a column header. A plain click cycles that column through ascending,
 * descending and off, replacing other sorts. With `additive` (Shift) it changes only that column's place
 * in the list, so a second sort can be added.
 */
export function nextSort(sort: readonly SortKey[], column: ColumnId, additive: boolean): SortKey[] {
	const current = sort.find((k) => k.column === column);
	const next: SortKey | null = !current ? { column, dir: 'asc' } : current.dir === 'asc' ? { column, dir: 'desc' } : null;
	if (!additive) return next ? [next] : [];
	const rest = sort.filter((k) => k.column !== column);
	if (!next) return rest;
	return current ? sort.map((k) => (k.column === column ? next : k)) : [...rest, next];
}

const csvCell = (value: string): string => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export interface CsvFormat {
	day(ms: number): string;
}

/** The text of one cell, as the table shows it and the CSV holds it. */
export function cellText(row: TableRow, column: ColumnId, format: CsvFormat): string {
	switch (column) {
		case 'note':
			return row.name;
		case 'folder':
			return row.folder;
		case 'tags':
			return row.tags.map((t) => `#${t}`).join(' ');
		case 'state':
			return row.overdue ? 'Overdue' : row.state === 'done' && row.marked ? 'Marked done' : STATE_FILTER_LABELS[row.state === 'waiting' ? 'waiting' : row.state];
		case 'order':
			return row.order === null ? '' : String(row.order);
		case 'progress':
			return row.total === 0 ? '' : `${row.typed} of ${row.total}`;
		case 'due':
			return row.dueDay ?? '';
		case 'repeat':
			return row.repeat;
		case 'lastFinished':
			return row.lastFinished === null ? '' : format.day(row.lastFinished);
		case 'timesFinished':
			return String(row.timesFinished);
		case 'strength':
			return row.strength === null ? '' : `${Math.round(row.strength * 100)}%`;
		case 'dueChunks':
			return row.dueChunks === null ? '' : String(row.dueChunks);
	}
}

/** The rows as CSV text (with the note's path as a last column so it can be matched back). */
export function toCsv(rows: readonly TableRow[], columns: readonly ColumnId[], format: CsvFormat): string {
	const header = [...columns.map((c) => COLUMN_LABELS[c]), 'Path'];
	const lines = rows.map((row) => [...columns.map((c) => cellText(row, c, format)), row.path]);
	return [header, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\n');
}

const isColumn = (value: unknown): value is ColumnId => COLUMN_IDS.some((c) => c === value);
const isStateFilter = (value: unknown): value is StateFilter => STATE_FILTERS.some((s) => s === value);

/** Repair a saved view; anything unrecognised falls back to the default. */
export function normaliseView(value: unknown): QueueView {
	const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	const sort: SortKey[] = [];
	if (Array.isArray(v.sort)) {
		for (const item of v.sort) {
			const k = item as { column?: unknown; dir?: unknown } | null;
			if (k && isColumn(k.column) && (k.dir === 'asc' || k.dir === 'desc') && !sort.some((s) => s.column === k.column)) sort.push({ column: k.column, dir: k.dir });
		}
	}
	return {
		mode: v.mode === 'table' ? 'table' : 'list',
		sort,
		states: Array.isArray(v.states) ? [...new Set(v.states.filter(isStateFilter))] : [],
		search: typeof v.search === 'string' ? v.search.slice(0, 200) : '',
		hidden: Array.isArray(v.hidden) ? [...new Set(v.hidden.filter(isColumn))].filter((c) => c !== 'note') : DEFAULT_HIDDEN,
	};
}

/** The visible columns in their fixed order. The note column is always shown. */
export function visibleColumns(view: Pick<QueueView, 'hidden'>): ColumnId[] {
	return COLUMN_IDS.filter((c) => c === 'note' || !view.hidden.includes(c));
}
