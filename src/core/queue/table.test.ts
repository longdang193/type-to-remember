import { describe, expect, it } from 'vitest';
import { DEFAULT_HIDDEN, buildRows, cellText, filterRows, nextSort, normaliseView, repeatLabel, sortRows, toCsv, visibleColumns } from './table';
import type { QueueDetail, SortKey, TableRow } from './table';
import type { QueueNote } from './types';

const note = (path: string, over: Partial<QueueNote> & { order?: number | null } = {}): QueueNote => {
	const { order = null, ...rest } = over;
	return {
		path,
		spec: { order, repeat: { kind: 'never' }, due: null, done: false },
		state: 'waiting',
		dueDay: null,
		overdue: false,
		marked: false,
		cycleStart: 0,
		typed: 0,
		total: 4,
		complete: false,
		...rest,
	};
};
const details = new Map<string, QueueDetail>([
	['work/alpha.md', { tags: ['study', 'work/x'], lastFinished: Date.parse('2026-10-01T10:00:00Z'), timesFinished: 3, strength: 0.8, dueChunks: 0 }],
	['work/beta.md', { tags: [], lastFinished: null, timesFinished: 0, strength: null, dueChunks: null }],
]);
const rows = (): TableRow[] =>
	buildRows(
		[
			note('work/beta.md', { order: 2, typed: 1 }),
			note('work/alpha.md', { order: 1, typed: 4, state: 'done' }),
			note('zeta.md', { state: 'scheduled', dueDay: '2026-11-01' }),
			note('Gamma.md', { overdue: true, order: null }),
		],
		details,
	);
const names = (list: readonly TableRow[]): string[] => list.map((r) => r.name);
const format = { day: (ms: number): string => new Date(ms).toISOString().slice(0, 10) };

describe('buildRows', () => {
	it('splits the path and carries the details', () => {
		const alpha = rows().find((r) => r.name === 'alpha');
		expect(alpha).toMatchObject({ folder: 'work', tags: ['study', 'work/x'], timesFinished: 3, strength: 0.8, order: 1, repeat: '' });
		expect(rows().find((r) => r.name === 'zeta')).toMatchObject({ folder: '', tags: [], lastFinished: null });
	});
	it('names repeats', () => {
		expect(repeatLabel({ kind: 'days', days: 1 })).toBe('daily');
		expect(repeatLabel({ kind: 'days', days: 7 })).toBe('weekly');
		expect(repeatLabel({ kind: 'days', days: 10 })).toBe('10 days');
		expect(repeatLabel({ kind: 'monthly' })).toBe('monthly');
		expect(repeatLabel({ kind: 'auto' })).toBe('auto');
		expect(repeatLabel({ kind: 'never' })).toBe('');
	});
});

describe('sortRows', () => {
	it('keeps the order given when there is no sort', () => {
		expect(names(sortRows(rows(), []))).toEqual(['beta', 'alpha', 'zeta', 'Gamma']);
	});
	it('sorts text without regard to case, either way', () => {
		expect(names(sortRows(rows(), [{ column: 'note', dir: 'asc' }]))).toEqual(['alpha', 'beta', 'Gamma', 'zeta']);
		expect(names(sortRows(rows(), [{ column: 'note', dir: 'desc' }]))).toEqual(['zeta', 'Gamma', 'beta', 'alpha']);
	});
	it('puts empty values last whichever way it sorts', () => {
		expect(names(sortRows(rows(), [{ column: 'order', dir: 'asc' }]))).toEqual(['alpha', 'beta', 'zeta', 'Gamma']);
		expect(names(sortRows(rows(), [{ column: 'order', dir: 'desc' }]))).toEqual(['beta', 'alpha', 'zeta', 'Gamma']);
		expect(names(sortRows(rows(), [{ column: 'lastFinished', dir: 'desc' }]))[0]).toBe('alpha');
	});
	it('sorts by progress as a fraction and state by its meaning', () => {
		expect(names(sortRows(rows(), [{ column: 'progress', dir: 'desc' }]))).toEqual(['alpha', 'beta', 'zeta', 'Gamma']);
		expect(names(sortRows(rows(), [{ column: 'state', dir: 'asc' }]))).toEqual(['Gamma', 'beta', 'zeta', 'alpha']);
	});
	it('breaks ties with the next key and then keeps the original order', () => {
		const sort: SortKey[] = [{ column: 'folder', dir: 'asc' }, { column: 'note', dir: 'desc' }];
		expect(names(sortRows(rows(), sort))).toEqual(['beta', 'alpha', 'zeta', 'Gamma']);
		const same = buildRows([note('a.md'), note('b.md'), note('c.md')], new Map());
		expect(names(sortRows(same, [{ column: 'order', dir: 'asc' }]))).toEqual(['a', 'b', 'c']);
	});
	it('compares numbers inside text naturally', () => {
		const list = buildRows([note('Note 10.md'), note('Note 2.md')], new Map());
		expect(names(sortRows(list, [{ column: 'note', dir: 'asc' }]))).toEqual(['Note 2', 'Note 10']);
	});
});

describe('filterRows', () => {
	it('searches name, folder and tags, every word', () => {
		expect(names(filterRows(rows(), { states: [], search: 'work' }))).toEqual(['beta', 'alpha']);
		expect(names(filterRows(rows(), { states: [], search: 'WORK study' }))).toEqual(['alpha']);
		expect(filterRows(rows(), { states: [], search: 'nothing here' })).toEqual([]);
		expect(filterRows(rows(), { states: [], search: '   ' })).toHaveLength(4);
	});
	it('filters by any chosen state, including overdue', () => {
		expect(names(filterRows(rows(), { states: ['done'], search: '' }))).toEqual(['alpha']);
		expect(names(filterRows(rows(), { states: ['scheduled', 'overdue'], search: '' }))).toEqual(['zeta', 'Gamma']);
		expect(names(filterRows(rows(), { states: ['waiting'], search: '' }))).toEqual(['beta', 'Gamma']);
	});
	it('combines a state with a search', () => {
		expect(names(filterRows(rows(), { states: ['waiting'], search: 'beta' }))).toEqual(['beta']);
	});
});

describe('nextSort', () => {
	it('cycles one column through ascending, descending and off', () => {
		let s: SortKey[] = [];
		s = nextSort(s, 'note', false);
		expect(s).toEqual([{ column: 'note', dir: 'asc' }]);
		s = nextSort(s, 'note', false);
		expect(s).toEqual([{ column: 'note', dir: 'desc' }]);
		expect(nextSort(s, 'note', false)).toEqual([]);
	});
	it('replaces other sorts on a plain click', () => {
		expect(nextSort([{ column: 'note', dir: 'asc' }], 'order', false)).toEqual([{ column: 'order', dir: 'asc' }]);
	});
	it('adds, flips and removes a second sort with shift', () => {
		let s: SortKey[] = [{ column: 'folder', dir: 'asc' }];
		s = nextSort(s, 'note', true);
		expect(s).toEqual([{ column: 'folder', dir: 'asc' }, { column: 'note', dir: 'asc' }]);
		s = nextSort(s, 'folder', true);
		expect(s).toEqual([{ column: 'folder', dir: 'desc' }, { column: 'note', dir: 'asc' }]);
		s = nextSort(s, 'folder', true);
		expect(s).toEqual([{ column: 'note', dir: 'asc' }]);
	});
});

describe('csv and cells', () => {
	it('writes a header, the visible columns and the path', () => {
		const csv = toCsv(sortRows(rows(), [{ column: 'note', dir: 'asc' }]).slice(0, 2), ['note', 'state', 'progress', 'strength', 'lastFinished'], format);
		expect(csv.split('\n')).toEqual([
			'Note,State,Progress,Strength,Last finished,Path',
			'alpha,Done,4 of 4,80%,2026-10-01,work/alpha.md',
			'beta,To do,1 of 4,,,work/beta.md',
		]);
	});
	it('quotes commas, quotes and new lines', () => {
		const r = buildRows([note('We said, "hi".md')], new Map());
		expect(toCsv(r, ['note'], format)).toBe('Note,Path\n"We said, ""hi""","We said, ""hi"".md"');
	});
	it('shows a marked finish and an overdue note as such', () => {
		const list = buildRows([note('a.md', { state: 'done', marked: true }), note('b.md', { overdue: true })], new Map());
		expect([cellText(list[0] as TableRow, 'state', format), cellText(list[1] as TableRow, 'state', format)]).toEqual(['Marked done', 'Overdue']);
	});
});

describe('normaliseView and visibleColumns', () => {
	it('repairs bad saved data', () => {
		expect(normaliseView(null)).toEqual({ mode: 'list', sort: [], states: [], search: '', hidden: DEFAULT_HIDDEN });
		const v = normaliseView({ mode: 'table', sort: [{ column: 'note', dir: 'up' }, { column: 'order', dir: 'desc' }, { column: 'order', dir: 'asc' }, { column: 'nope', dir: 'asc' }], states: ['done', 'done', 'x'], search: 5, hidden: ['note', 'folder', 'zzz'] });
		expect(v).toEqual({ mode: 'table', sort: [{ column: 'order', dir: 'desc' }], states: ['done'], search: '', hidden: ['folder'] });
	});
	it('always shows the note column, in the fixed order', () => {
		expect(visibleColumns({ hidden: ['note', 'state', 'folder'] })).toEqual(['note', 'tags', 'order', 'progress', 'due', 'repeat', 'lastFinished', 'timesFinished', 'strength', 'dueChunks']);
	});
});
