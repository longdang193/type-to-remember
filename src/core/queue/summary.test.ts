import { describe, expect, it } from 'vitest';
import { shortDay, summariseQueue } from './summary';
import type { QueueNote, QueueState } from './types';

function note(path: string, state: QueueState, extra: Partial<QueueNote> = {}): QueueNote {
	return {
		path,
		spec: { order: null, repeat: { kind: 'never' }, due: null, done: false },
		state,
		dueDay: null,
		overdue: false,
		marked: false,
		cycleStart: null,
		typed: 0,
		total: 1,
		complete: false,
		...extra,
	};
}

describe('summariseQueue', () => {
	it('is all zero for an empty queue', () => {
		expect(summariseQueue([])).toEqual({ todo: 0, overdue: 0, later: 0, upcoming: null });
	});
	it('counts to do, overdue and later, and ignores done notes', () => {
		const s = summariseQueue([
			note('a.md', 'waiting'),
			note('b.md', 'waiting', { overdue: true, spec: { order: null, repeat: { kind: 'never' }, due: '2026-10-01', done: false } }),
			note('c.md', 'scheduled', { dueDay: '2026-11-15' }),
			note('d.md', 'done'),
		]);
		expect(s).toEqual({ todo: 2, overdue: 1, later: 1, upcoming: { path: 'c.md', day: '2026-11-15' } });
	});
	it('picks the earliest day among scheduled and resting notes', () => {
		const s = summariseQueue([note('c.md', 'scheduled', { dueDay: '2026-12-01' }), note('r.md', 'resting', { dueDay: '2026-11-02' })]);
		expect(s.upcoming).toEqual({ path: 'r.md', day: '2026-11-02' });
	});
});

describe('shortDay', () => {
	it('formats a day without a leading zero', () => {
		expect(shortDay('2026-11-05')).toBe('5 Nov');
		expect(shortDay('2026-12-15')).toBe('15 Dec');
	});
	it('returns anything else unchanged', () => {
		expect(shortDay('soon')).toBe('soon');
		expect(shortDay('2026-13-01')).toBe('2026-13-01');
	});
});
