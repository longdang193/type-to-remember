import { describe, expect, it } from 'vitest';
import type { Chunk, SessionSummary } from '../types';
import { chunksUnder, headingKey, headingTree, startsWithPath } from './headings';
import { buildRows, isTooShort, visibleNotesUnder } from './rows';
import type { RowInput } from './rows';
import { isUnder, remapKeys, remapSet, removeKeys, renamedPath } from './rename';
import { matchesTokens, parseQuery } from './search';
import { Selection, resolveSelection } from './selection';
import { runSliced } from './slices';
import { noteStatus, practisedChunkIds } from './status';
import { buildFolderTree, descendantNotes, findFolder, makeRecord, naturalCompare, treeOrder } from './tree';
import type { NoteRecord } from './types';
import { folderRowId, headingRowId, noteRowId } from './types';

function chunk(note: string, hash: string, headingPath: string[], words = 40): Chunk {
	return { id: `${hash}:0`, notePath: note, headingPath, text: `${hash} text`, wordCount: words, keyTerms: [], contentHash: hash, index: 0 };
}

function note(path: string, chunks?: Chunk[]): NoteRecord {
	const record = makeRecord(path, 'property');
	if (chunks) {
		record.chunks = chunks;
		record.words = chunks.reduce((sum, c) => sum + c.wordCount, 0);
	}
	return record;
}

const NETWORKING = note('Tech/Networking.md', [
	chunk('Tech/Networking.md', 'n1', ['Networking', 'TCP']),
	chunk('Tech/Networking.md', 'n2', ['Networking', 'TCP']),
	chunk('Tech/Networking.md', 'n3', ['Networking', 'UDP']),
]);
const LINUX = note('Tech/Linux.md', [chunk('Tech/Linux.md', 'l1', ['Linux'])]);
const SPANISH = note('Languages/Spanish.md', [chunk('Languages/Spanish.md', 's1', []), chunk('Languages/Spanish.md', 's2', ['Verbs'])]);
const TINY = note('Languages/Tiny.md', [chunk('Languages/Tiny.md', 't1', [], 5)]);
const ROOT_NOTE = note('Inbox.md', [chunk('Inbox.md', 'i1', [])]);
const ALL = [NETWORKING, LINUX, SPANISH, TINY, ROOT_NOTE];

function input(over: Partial<RowInput> = {}): RowInput {
	return {
		root: buildFolderTree(ALL),
		expanded: new Set(),
		query: '',
		filter: 'all',
		selection: new Selection(),
		practised: new Map(),
		minNoteWords: 20,
		...over,
	};
}

describe('tree', () => {
	it('orders names naturally and ignores case', () => {
		expect(['note 10', 'Note 2', 'note 1'].sort(naturalCompare)).toEqual(['note 1', 'Note 2', 'note 10']);
	});
	it('makes a record from a path', () => {
		expect(makeRecord('A/B/Note.md', 'tag')).toMatchObject({ name: 'Note', folder: 'A/B', optIn: 'tag' });
		expect(makeRecord('Root.md', 'tag')).toMatchObject({ name: 'Root', folder: '' });
	});
	it('builds nested folders, folders before notes, sorted', () => {
		const root = buildFolderTree([note('b/Z.md'), note('a/x/Deep.md'), note('Top.md'), note('a/Alpha.md')]);
		expect(root.folders.map((f) => f.name)).toEqual(['a', 'b']);
		expect(root.notes.map((n) => n.name)).toEqual(['Top']);
		expect(findFolder(root, 'a/x')?.notes.map((n) => n.name)).toEqual(['Deep']);
		expect(root.folders[0]?.folders.map((f) => f.path)).toEqual(['a/x']);
	});
	it('lists descendants and the display order', () => {
		const root = buildFolderTree(ALL);
		expect(descendantNotes(findFolder(root, 'Tech') ?? root).map((n) => n.name)).toEqual(['Linux', 'Networking']);
		expect(treeOrder(root)).toEqual(['Languages/Spanish.md', 'Languages/Tiny.md', 'Tech/Linux.md', 'Tech/Networking.md', 'Inbox.md']);
		expect(findFolder(root, 'Nope/Deeper')).toBeNull();
	});
	it('copes with an empty vault', () => {
		const root = buildFolderTree([]);
		expect(root.folders).toEqual([]);
		expect(buildRows(input({ root }))).toEqual([]);
	});
});

describe('headings', () => {
	it('nests headings from chunk paths and counts everything beneath', () => {
		const tree = headingTree(NETWORKING.chunks ?? []);
		expect(tree).toHaveLength(1);
		expect(tree[0]).toMatchObject({ label: 'Networking', chunkCount: 3, words: 120 });
		expect(tree[0]?.children.map((c) => [c.label, c.chunkCount])).toEqual([['TCP', 2], ['UDP', 1]]);
	});
	it('ignores chunks before the first heading', () => {
		expect(headingTree(SPANISH.chunks ?? []).map((h) => h.label)).toEqual(['Verbs']);
	});
	it('finds chunks under a heading section', () => {
		expect(chunksUnder(NETWORKING.chunks ?? [], ['Networking', 'TCP'])).toHaveLength(2);
		expect(chunksUnder(NETWORKING.chunks ?? [], ['Networking'])).toHaveLength(3);
		expect(chunksUnder(NETWORKING.chunks ?? [], [])).toHaveLength(3);
		expect(startsWithPath(['A', 'B'], ['A'])).toBe(true);
		expect(startsWithPath(['A'], ['A', 'B'])).toBe(false);
	});
});

describe('noteStatus', () => {
	const chunks = [chunk('n', 'a', []), chunk('n', 'b', [])];
	it('is new when nothing was typed, even before chunks load', () => {
		expect(noteStatus(chunks, undefined)).toEqual({ status: 'new', newChunks: 2 });
		expect(noteStatus(undefined, new Set())).toEqual({ status: 'new', newChunks: 0 });
	});
	it('is unknown while chunks are missing and there is history', () => {
		expect(noteStatus(undefined, new Set(['a:0']))).toBeNull();
	});
	it('is practised when every chunk was typed', () => {
		expect(noteStatus(chunks, new Set(['a:0', 'b:0']))).toEqual({ status: 'practised', newChunks: 0 });
	});
	it('is practised, with new chunks, when text was only appended', () => {
		expect(noteStatus(chunks, new Set(['a:0']))).toEqual({ status: 'practised', newChunks: 1 });
	});
	it('is updated when a typed chunk changed and an untyped one exists', () => {
		expect(noteStatus(chunks, new Set(['a:0', 'old:0']))).toEqual({ status: 'updated', newChunks: 1 });
	});
	it('is practised again once the edited chunk has been typed', () => {
		expect(noteStatus(chunks, new Set(['a:0', 'b:0', 'old:0']))?.status).toBe('practised');
	});
	it('is practised, not updated, when text was only deleted', () => {
		expect(noteStatus([chunk('n', 'a', [])], new Set(['a:0', 'gone:0']))?.status).toBe('practised');
	});
});

describe('practisedChunkIds', () => {
	const session = (notePath: string, chunkId: string, qualifies = true): SessionSummary => ({
		sessionId: chunkId, startedAt: '2026-10-22T10:00:00+01:00', endedAt: '2026-10-22T10:05:00+01:00', dayKey: '2026-10-22', mode: 'line', level: 1,
		preset: 'none', activeSeconds: 300, chunks: [{ chunkId, notePath, contentHash: 'h', wordsTyped: 10, accuracy: 1, errors: 0, recallScore: null }],
		netWpm: 40, rawWpm: 40, wpmKind: 'live', accuracy: 1, qualifies, source: 'note',
	});
	it('collects chunk ids per note from qualifying sessions only', () => {
		const map = practisedChunkIds([session('A.md', 'x:0'), session('A.md', 'y:0'), session('B.md', 'z:0', false)]);
		expect([...(map.get('A.md') ?? [])]).toEqual(['x:0', 'y:0']);
		expect(map.has('B.md')).toBe(false);
	});
	it('follows renames', () => {
		const map = practisedChunkIds([session('Old.md', 'x:0')], (path) => (path === 'Old.md' ? 'New.md' : path));
		expect(map.has('New.md')).toBe(true);
		expect(map.has('Old.md')).toBe(false);
	});
});

describe('search', () => {
	it('splits a query into lower-case words and needs every one', () => {
		expect(parseQuery('  Tech  NET ')).toEqual(['tech', 'net']);
		expect(matchesTokens('Tech/Networking.md', ['tech', 'net'])).toBe(true);
		expect(matchesTokens('Tech/Linux.md', ['tech', 'net'])).toBe(false);
		expect(matchesTokens('anything', [])).toBe(true);
	});
});

describe('rename helpers', () => {
	it('renames a file and everything under a folder, nothing else', () => {
		expect(renamedPath('A/n.md', 'A/n.md', 'A/m.md')).toBe('A/m.md');
		expect(renamedPath('A/x/n.md', 'A', 'B')).toBe('B/x/n.md');
		expect(renamedPath('AB/n.md', 'A', 'B')).toBeNull();
		expect(renamedPath('A.md', 'A', 'B')).toBeNull();
		expect(isUnder('A/n.md', 'A')).toBe(true);
		expect(isUnder('AB/n.md', 'A')).toBe(false);
	});
	it('re-keys maps and sets for a folder rename', () => {
		const map = new Map([['A/1.md', 1], ['A/s/2.md', 2], ['C/3.md', 3]]);
		remapKeys(map, 'A', 'B');
		expect([...map.keys()].sort()).toEqual(['B/1.md', 'B/s/2.md', 'C/3.md']);
		const set = new Set(['n:A/1.md', 'f:A']);
		remapSet(set, 'n:A', 'n:B');
		expect([...set].sort()).toEqual(['f:A', 'n:B/1.md']);
	});
	it('survives swapping two names', () => {
		const map = new Map([['A', 'first'], ['B', 'second']]);
		remapKeys(map, 'A', 'B');
		expect(map.get('B')).toBe('first');
	});
	it('removes a file or a whole folder', () => {
		const map = new Map([['A/1.md', 1], ['A/s/2.md', 2], ['AB/3.md', 3]]);
		expect(removeKeys(map, 'A')).toBe(2);
		expect([...map.keys()]).toEqual(['AB/3.md']);
	});
});

describe('Selection', () => {
	it('toggles whole notes', () => {
		const s = new Selection();
		s.toggleNote('A.md');
		expect(s.noteState('A.md')).toBe('all');
		s.toggleNote('A.md');
		expect(s.noteState('A.md')).toBe('none');
		expect(s.size).toBe(0);
	});
	it('selects heading sections, and a parent covers its sub-headings', () => {
		const s = new Selection();
		s.toggleHeading('N.md', ['Net', 'TCP']);
		expect(s.noteState('N.md')).toBe('some');
		expect(s.headingState('N.md', ['Net', 'TCP'])).toEqual({ state: 'all', locked: false });
		expect(s.headingState('N.md', ['Net'])).toEqual({ state: 'some', locked: false });
		expect(s.headingState('N.md', ['Net', 'UDP']).state).toBe('none');
		s.toggleHeading('N.md', ['Net']);
		expect(s.headingState('N.md', ['Net', 'TCP'])).toEqual({ state: 'all', locked: true });
		s.toggleHeading('N.md', ['Net', 'TCP']); // locked: ignored
		expect(s.headingState('N.md', ['Net']).state).toBe('all');
		expect(s.toSpec().entries[0]?.headings).toEqual([['Net']]);
	});
	it('locks every heading under a fully selected note', () => {
		const s = new Selection();
		s.toggleNote('N.md');
		expect(s.headingState('N.md', ['Net'])).toEqual({ state: 'all', locked: true });
		s.toggleHeading('N.md', ['Net']);
		expect(s.noteState('N.md')).toBe('all');
	});
	it('round-trips through a spec', () => {
		const s = new Selection();
		s.toggleNote('A.md');
		s.toggleHeading('B.md', ['X', 'Y']);
		const copy = Selection.fromSpec(s.toSpec());
		expect(copy.noteState('A.md')).toBe('all');
		expect(copy.headingState('B.md', ['X', 'Y']).state).toBe('all');
		expect(copy.paths()).toEqual(['A.md', 'B.md']);
	});
	it('follows a rename and a deletion', () => {
		const s = new Selection();
		s.toggleNote('A/1.md');
		s.toggleNote('A/s/2.md');
		s.toggleNote('C.md');
		s.remap('A', 'B');
		expect(s.paths().sort()).toEqual(['B/1.md', 'B/s/2.md', 'C.md']);
		s.remove('B');
		expect(s.paths()).toEqual(['C.md']);
	});
});

describe('resolveSelection', () => {
	const byPath = new Map<string, Chunk[] | undefined>([
		[NETWORKING.path, NETWORKING.chunks],
		[LINUX.path, LINUX.chunks],
		[TINY.path, TINY.chunks],
		['Gone.md', undefined],
	]);
	const order = ['Tech/Linux.md', 'Tech/Networking.md'];
	it('takes the whole note, or only the chosen sections', () => {
		const whole = resolveSelection({ entries: [{ path: NETWORKING.path }] }, byPath, order, 20);
		expect(whole.chunks.map((c) => c.id)).toEqual(['n1:0', 'n2:0', 'n3:0']);
		const part = resolveSelection({ entries: [{ path: NETWORKING.path, headings: [['Networking', 'UDP']] }] }, byPath, order, 20);
		expect(part.chunks.map((c) => c.id)).toEqual(['n3:0']);
	});
	it('counts overlapping picks once and keeps the display order', () => {
		const r = resolveSelection(
			{ entries: [{ path: NETWORKING.path, headings: [['Networking', 'TCP'], ['Networking']] }, { path: LINUX.path }] },
			byPath, order, 20,
		);
		expect(r.chunks.map((c) => c.id)).toEqual(['l1:0', 'n1:0', 'n2:0', 'n3:0']);
	});
	it('skips missing, too-short and unmatched notes, and says why', () => {
		const r = resolveSelection(
			{ entries: [{ path: 'Gone.md' }, { path: TINY.path }, { path: LINUX.path, headings: [['Nope']] }, { path: NETWORKING.path }] },
			byPath, order, 20,
		);
		// Notes in the display order come first; ones the tree does not know follow.
		expect(r.skipped).toEqual([
			{ path: LINUX.path, reason: 'noMatch' },
			{ path: 'Gone.md', reason: 'missing' },
			{ path: TINY.path, reason: 'tooShort' },
		]);
		expect(r.chunks).toHaveLength(3);
	});
	it('is empty for an empty selection', () => {
		expect(resolveSelection({ entries: [] }, byPath, order, 20)).toEqual({ chunks: [], skipped: [] });
	});
});

describe('buildRows', () => {
	it('starts with collapsed top-level folders and root notes', () => {
		const rows = buildRows(input());
		expect(rows.map((r) => [r.kind, r.label, r.depth])).toEqual([
			['folder', 'Languages', 0], ['folder', 'Tech', 0], ['note', 'Inbox', 0],
		]);
		expect(rows[0]).toMatchObject({ detail: '2 notes', expanded: false });
	});
	it('opens folders, then notes into headings', () => {
		const expanded = new Set([folderRowId('Tech'), noteRowId(NETWORKING.path)]);
		const rows = buildRows(input({ expanded }));
		expect(rows.map((r) => r.label)).toEqual(['Languages', 'Tech', 'Linux', 'Networking', 'Networking', 'Inbox']);
		const heading = rows.find((r) => r.kind === 'heading');
		expect(heading).toMatchObject({ depth: 2, detail: '3 chunks', expandable: true, expanded: false });
	});
	it('shows sub-headings when a heading is expanded', () => {
		const expanded = new Set([folderRowId('Tech'), noteRowId(NETWORKING.path), headingRowId(NETWORKING.path, ['Networking'])]);
		const rows = buildRows(input({ expanded }));
		expect(rows.filter((r) => r.kind === 'heading').map((r) => [r.label, r.depth])).toEqual([['Networking', 2], ['TCP', 3], ['UDP', 3]]);
	});
	it('marks short notes and disables their check', () => {
		const rows = buildRows(input({ expanded: new Set([folderRowId('Languages')]) }));
		const tiny = rows.find((r) => r.label === 'Tiny');
		expect(tiny).toMatchObject({ badges: ['too short'], checkDisabled: true });
		expect(isTooShort(TINY, 20)).toBe(true);
		expect(isTooShort(note('X.md'), 20)).toBe(false);
	});
	it('badges new and updated notes, and counts new notes on folders', () => {
		const practised = new Map([[NETWORKING.path, new Set(['n1:0', 'n2:0', 'n3:0'])], [LINUX.path, new Set(['l1:0', 'old:0'])]]);
		const rows = buildRows(input({ expanded: new Set([folderRowId('Tech'), folderRowId('Languages')]), practised: practised }));
		const byLabel = (label: string) => rows.find((r) => r.label === label);
		expect(byLabel('Networking')?.badges).toEqual([]);
		expect(byLabel('Linux')?.badges).toEqual([]); // old id gone but nothing new untyped
		expect(byLabel('Spanish')?.badges).toEqual(['new']);
		expect(byLabel('Languages')?.badges).toEqual(['1 new']);
	});
	it('filters to new or updated notes and opens their folders', () => {
		const practised = new Map([[NETWORKING.path, new Set(['n1:0', 'x:0'])]]);
		const newRows = buildRows(input({ filter: 'new', practised }));
		expect(newRows.filter((r) => r.kind === 'note').map((r) => r.label)).toEqual(['Spanish', 'Tiny', 'Linux', 'Inbox']);
		const updated = buildRows(input({ filter: 'updated', practised }));
		expect(updated.map((r) => r.label)).toEqual(['Tech', 'Networking']);
	});
	it('searches names, paths and loaded headings, opening only what matches', () => {
		const byPath = buildRows(input({ query: 'lang' }));
		expect(byPath.map((r) => r.label)).toEqual(['Languages', 'Spanish', 'Tiny']);
		const byHeading = buildRows(input({ query: 'udp' }));
		expect(byHeading.map((r) => [r.kind, r.label])).toEqual([['folder', 'Tech'], ['note', 'Networking'], ['heading', 'Networking'], ['heading', 'UDP']]);
		expect(buildRows(input({ query: 'zzz' }))).toEqual([]);
	});
	it('computes tri-state checks up through folders', () => {
		const selection = new Selection();
		selection.toggleNote(LINUX.path);
		let rows = buildRows(input({ selection }));
		expect(rows.find((r) => r.label === 'Tech')?.check).toBe('some');
		selection.toggleNote(NETWORKING.path);
		rows = buildRows(input({ selection }));
		expect(rows.find((r) => r.label === 'Tech')?.check).toBe('all');
		expect(rows.find((r) => r.label === 'Languages')?.check).toBe('none');
	});
	it('does not count short notes when deciding a folder is fully selected', () => {
		const selection = new Selection();
		selection.toggleNote(SPANISH.path);
		const rows = buildRows(input({ selection }));
		expect(rows.find((r) => r.label === 'Languages')?.check).toBe('all');
	});
	it('locks headings under a selected note', () => {
		const selection = new Selection();
		selection.toggleNote(NETWORKING.path);
		const rows = buildRows(input({ selection, expanded: new Set([folderRowId('Tech'), noteRowId(NETWORKING.path)]) }));
		expect(rows.find((r) => r.kind === 'heading')).toMatchObject({ check: 'all', checkDisabled: true });
	});
	it('lists the notes a folder toggle should affect: only those the filter and search show', () => {
		const tech = findFolder(input().root, 'Tech');
		expect(visibleNotesUnder(tech ?? input().root, input()).map((n) => n.name)).toEqual(['Linux', 'Networking']);
		expect(visibleNotesUnder(tech ?? input().root, input({ query: 'net' })).map((n) => n.name)).toEqual(['Networking']);
	});
	it('shows notes whose chunks have not loaded yet, without status', () => {
		const loading = note('Tech/Loading.md');
		const rows = buildRows(input({ root: buildFolderTree([loading]), expanded: new Set([folderRowId('Tech')]) }));
		expect(rows.find((r) => r.label === 'Loading')).toMatchObject({ detail: '', expandable: true, badges: ['new'] });
	});
});

describe('runSliced', () => {
	it('drains the queue in slices, yielding between them', async () => {
		let time = 0;
		const log: string[] = [];
		const queue = [1, 2, 3, 4, 5, 6];
		await runSliced(queue, (batch) => { log.push(batch.join('')); time += 4; }, {
			budgetMs: 8, batchSize: 1, now: () => time, yieldNow: () => { log.push('|'); return Promise.resolve(); }, onSlice: () => log.push('s'),
		});
		expect(log.join(' ')).toBe('1 2 s | 3 4 s | 5 6 s | s');
	});
	it('lets work be added at the front while running', async () => {
		let time = 0;
		const seen: number[] = [];
		const queue = [1, 2, 3];
		await runSliced(queue, (batch) => { seen.push(...batch); if (batch[0] === 1) queue.unshift(99); time += 10; }, {
			budgetMs: 5, batchSize: 1, now: () => time, yieldNow: () => Promise.resolve(),
		});
		expect(seen).toEqual([1, 99, 2, 3]);
	});
	it('stops when asked', async () => {
		let stop = false;
		const seen: number[] = [];
		await runSliced([1, 2, 3], (batch) => { seen.push(...batch); stop = true; }, {
			budgetMs: 100, batchSize: 1, now: () => 0, yieldNow: () => Promise.resolve(), shouldStop: () => stop,
		});
		expect(seen).toEqual([1]);
	});
});

describe('headingKey', () => {
	it('is stable and distinguishes paths', () => {
		expect(headingKey(['A', 'B'])).not.toBe(headingKey(['AB']));
	});
});
