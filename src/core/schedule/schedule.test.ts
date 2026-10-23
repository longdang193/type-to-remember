import { describe, expect, it } from 'vitest';
import type { ChunkResult, Level, SessionSummary } from '../types';
import { dueByNote, dueChunks, earliestDue, isWeak, weakChunks } from './due';
import { gradeChunk } from './grade';
import { noteSessionGrades, suggestLevel, worstGrade } from './levels';
import { replaySessions } from './replay';
import { sm2 } from './sm2';
import { noteStrength } from './strength';
import type { ChunkRecord, ChunkState } from './types';

describe('gradeChunk', () => {
	const g = (accuracy: number, level: Level = 3, recallScore: number | null = null) => gradeChunk({ accuracy, recallScore, level });
	it('follows the table at its boundaries', () => {
		expect(g(0.799)).toBe('again');
		expect(g(0.8)).toBe('hard');
		expect(g(0.919)).toBe('hard');
		expect(g(0.92)).toBe('good');
		expect(g(0.98)).toBe('good');
		expect(g(0.981)).toBe('easy');
		expect(g(1)).toBe('easy');
	});
	it('caps levels 1 and 2 at good', () => {
		for (const level of [1, 2] as Level[]) {
			expect(g(1, level)).toBe('good');
			expect(g(0.99, level)).toBe('good');
			expect(g(0.85, level)).toBe('hard');
		}
	});
	it('gives again for a recall score below 0.5, whatever the accuracy', () => {
		expect(g(1, 3, 0.49)).toBe('again');
		expect(g(1, 3, 0.5)).toBe('easy');
		expect(g(0.95, 4, 0.2)).toBe('again');
	});
});

describe('sm2', () => {
	const day = (n: number): string => `2026-10-${String(n).padStart(2, '0')}`;
	it('climbs 1 day, 3 days, then interval times ease', () => {
		let s: ChunkState | null = null;
		s = sm2.review(s, 'good', day(1));
		expect([s.intervalDays, s.dueDay]).toEqual([1, day(2)]);
		s = sm2.review(s, 'good', day(2));
		expect([s.intervalDays, s.dueDay]).toEqual([3, day(5)]);
		s = sm2.review(s, 'good', day(5));
		expect(s.intervalDays).toBe(8);
		expect(s.streak).toBe(3);
	});
	it('goes back to a day on again, adds a lapse and lowers ease, never below 1.3', () => {
		let s = sm2.review(null, 'good', day(1));
		s = sm2.review(s, 'good', day(2));
		s = sm2.review(s, 'again', day(5));
		expect(s).toMatchObject({ intervalDays: 1, lapses: 1, streak: 0, reps: 0, ease: 2.3 });
		for (let i = 0; i < 10; i++) s = sm2.review(s, 'again', day(6));
		expect(s.ease).toBe(1.3);
	});
	it('does not count a first-time again as a lapse', () => {
		expect(sm2.review(null, 'again', day(1)).lapses).toBe(0);
	});
	it('grows slowly on hard and faster on easy', () => {
		let s = sm2.review(null, 'good', day(1));
		s = sm2.review(s, 'good', day(2));
		const hard = sm2.review(s, 'hard', day(5));
		const easy = sm2.review(s, 'easy', day(5));
		expect(hard.intervalDays).toBe(4);
		expect(hard.ease).toBeCloseTo(2.35);
		expect(easy.intervalDays).toBeGreaterThan(hard.intervalDays);
		expect(easy.ease).toBeCloseTo(2.65);
		expect(sm2.review(null, 'easy', day(1)).intervalDays).toBe(3);
	});
	it('always moves forward by at least a day', () => {
		let s = sm2.review(null, 'hard', day(1));
		expect(s.intervalDays).toBe(1);
		for (let i = 0; i < 5; i++) {
			const next = sm2.review(s, 'good', s.dueDay);
			expect(next.intervalDays).toBeGreaterThan(0);
			s = next;
		}
	});
	it('falls from 100% to 90% at the due date and keeps falling', () => {
		const s = sm2.review(sm2.review(null, 'good', day(1)), 'good', day(2));
		expect(sm2.retrievability(s, day(2))).toBe(1);
		expect(sm2.retrievability(s, day(5))).toBeCloseTo(0.9);
		expect(sm2.retrievability(s, day(8))).toBeLessThan(0.9);
		expect(sm2.retrievability(s, day(1))).toBe(1);
	});
});

function session(id: string, endedAt: string, dayKey: string, level: Level, chunks: Partial<ChunkResult>[]): SessionSummary {
	return {
		sessionId: id,
		endedAt,
		dayKey,
		level,
		chunks: chunks.map((c) => ({ chunkId: 'c1', notePath: 'a.md', contentHash: 'h', wordsTyped: 10, accuracy: 0.95, errors: 1, recallScore: null, ...c })),
	} as unknown as SessionSummary;
}
const identity = (p: string): string => p;

describe('replaySessions', () => {
	it('gives the same result whatever order the sessions arrive in', () => {
		const a = session('a', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{ accuracy: 0.95 }]);
		const b = session('b', '2026-10-02T10:00:00Z', '2026-10-02', 1, [{ accuracy: 0.95 }]);
		const c = session('c', '2026-10-05T10:00:00Z', '2026-10-05', 1, [{ accuracy: 0.7 }]);
		const forward = replaySessions([a, b, c], sm2, identity).chunks.get('c1');
		const shuffled = replaySessions([c, a, b], sm2, identity).chunks.get('c1');
		expect(shuffled).toEqual(forward);
		expect(forward).toMatchObject({ lapses: 1, intervalDays: 1, dueDay: '2026-10-06' });
	});
	it('ignores chunks that were not finished but counts sessions saved before the flag', () => {
		const s = session('a', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{ chunkId: 'done', completed: true }, { chunkId: 'part', completed: false }, { chunkId: 'old' }]);
		expect([...replaySessions([s], sm2, identity).chunks.keys()].sort()).toEqual(['done', 'old']);
	});
	it('counts a chunk once a day, except an again', () => {
		const first = session('a', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{}]);
		const again = session('b', '2026-10-01T11:00:00Z', '2026-10-01', 1, [{}]);
		const repeat = replaySessions([first, again], sm2, identity);
		expect(repeat.reviews).toHaveLength(1);
		const slip = session('c', '2026-10-01T12:00:00Z', '2026-10-01', 1, [{ accuracy: 0.5 }]);
		const withSlip = replaySessions([first, slip], sm2, identity);
		expect(withSlip.reviews).toHaveLength(2);
		expect(withSlip.chunks.get('c1')?.lapses).toBe(1);
	});
	it('uses the recall score and the level for the grade', () => {
		const hint = session('a', '2026-10-01T10:00:00Z', '2026-10-01', 3, [{ accuracy: 1, recallScore: 0.3 }]);
		expect(replaySessions([hint], sm2, identity).reviews[0]?.grade).toBe('again');
		const copy = session('b', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{ chunkId: 'x', accuracy: 1 }]);
		expect(replaySessions([copy], sm2, identity).reviews[0]?.grade).toBe('good');
	});
	it('follows renames to the note the chunk lives in now', () => {
		const s = session('a', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{ notePath: 'old.md' }]);
		const out = replaySessions([s], sm2, (p) => (p === 'old.md' ? 'new.md' : p));
		expect(out.chunks.get('c1')?.notePath).toBe('new.md');
	});
	it('is empty with no sessions', () => {
		expect(replaySessions([], sm2, identity).chunks.size).toBe(0);
	});
	it('replays fifty thousand chunk results quickly', () => {
		const sessions: SessionSummary[] = [];
		for (let i = 0; i < 2000; i++) {
			const day = `2026-${String(1 + (i % 9)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`;
			sessions.push(session(`s${i}`, `${day}T10:00:00Z`, day, 1, Array.from({ length: 25 }, (_, k) => ({ chunkId: `c${(i * 7 + k) % 4000}`, accuracy: 0.9 }))));
		}
		const start = performance.now();
		const out = replaySessions(sessions, sm2, identity);
		expect(performance.now() - start).toBeLessThan(500);
		expect(out.chunks.size).toBeGreaterThan(1000);
	});
});

describe('strength and due lists', () => {
	const record = (id: string, path: string, due: string, over: Partial<ChunkRecord> = {}): ChunkRecord => ({
		chunkId: id,
		notePath: path,
		ease: 2.5,
		intervalDays: 3,
		dueDay: due,
		lastDay: '2026-10-01',
		lapses: 0,
		streak: 1,
		reps: 1,
		...over,
	});
	const records = new Map<string, ChunkRecord>([
		['a1', record('a1', 'a.md', '2026-10-04')],
		['a2', record('a2', 'a.md', '2026-10-10')],
		['b1', record('b1', 'b.md', '2026-10-02', { ease: 1.5 })],
		['gone', record('gone', 'a.md', '2026-10-01')],
		['w1', record('w1', 'c.md', '2026-10-30', { lapses: 2 })],
	]);
	const current = new Map<string, Set<string>>([
		['a.md', new Set(['a1', 'a2', 'a3'])],
		['b.md', new Set(['b1'])],
		['c.md', new Set(['w1'])],
	]);

	it('computes strength with unseen chunks counting as zero', () => {
		const s = noteStrength(['a1', 'a2', 'a3'], records, sm2, '2026-10-01');
		expect(s).toMatchObject({ learned: 2, total: 3 });
		expect(s.strength).toBeCloseTo(2 / 3);
		expect(noteStrength([], records, sm2, '2026-10-01')).toEqual({ strength: 0, learned: 0, total: 0 });
	});
	it('lists due chunks most overdue first and ignores chunks the note no longer has', () => {
		const due = dueChunks(records, current, sm2, '2026-10-05');
		expect(due.map((d) => d.chunkId)).toEqual(['b1', 'a1']);
		expect(due[0]?.overdueDays).toBe(3);
		expect(dueChunks(records, current, sm2, '2026-10-01')).toEqual([]);
		expect(dueChunks(records, current, sm2, '2026-10-04').map((d) => d.chunkId)).toEqual(['b1', 'a1']);
	});
	it('lists weak chunks that are not already due', () => {
		expect(weakChunks(records, current, '2026-10-05').map((w) => w.chunkId)).toEqual(['w1']);
		expect(isWeak(record('x', 'a.md', 'd', { ease: 1.8 }))).toBe(true);
		expect(isWeak(record('x', 'a.md', 'd', { ease: 1.81, lapses: 1 }))).toBe(false);
	});
	it('groups by note, busiest first', () => {
		const out = dueByNote(dueChunks(records, current, sm2, '2026-10-05'), weakChunks(records, current, '2026-10-05'));
		expect(out.map((n) => [n.path, n.due, n.weak])).toEqual([
			['b.md', 1, 0],
			['a.md', 1, 0],
			['c.md', 0, 1],
		]);
	});
	it('finds the earliest due day of a note', () => {
		expect(earliestDue(['a1', 'a2'], records)).toBe('2026-10-04');
		expect(earliestDue(['nope'], records)).toBeNull();
	});
});

describe('level suggestions', () => {
	it('suggests going up after two good sessions and down after an again', () => {
		expect(suggestLevel(1, ['good', 'good'])?.level).toBe(2);
		expect(suggestLevel(2, ['hard', 'easy', 'good'])?.level).toBe(3);
		expect(suggestLevel(2, ['good', 'again'])?.level).toBe(1);
	});
	it('suggests nothing when it should not', () => {
		expect(suggestLevel(1, [])).toBeNull();
		expect(suggestLevel(1, ['good'])).toBeNull();
		expect(suggestLevel(1, ['good', 'hard'])).toBeNull();
		expect(suggestLevel(3, ['easy', 'easy'])).toBeNull();
		expect(suggestLevel(1, ['again'])).toBeNull();
	});
	it('takes the worst grade of a session and orders sessions by time', () => {
		expect(worstGrade(['good', 'hard', 'easy'])).toBe('hard');
		expect(worstGrade([])).toBeNull();
		const reviews = [
			{ chunkId: 'a', notePath: 'n.md', sessionId: 's2', endedMs: 2, day: 'd', grade: 'good', level: 1 },
			{ chunkId: 'b', notePath: 'n.md', sessionId: 's2', endedMs: 2, day: 'd', grade: 'hard', level: 1 },
			{ chunkId: 'a', notePath: 'n.md', sessionId: 's1', endedMs: 1, day: 'd', grade: 'easy', level: 1 },
			{ chunkId: 'a', notePath: 'n.md', sessionId: 's3', endedMs: 3, day: 'd', grade: 'again', level: 2 },
		] as const;
		expect(noteSessionGrades([...reviews], 'n.md', 1)).toEqual(['easy', 'hard']);
	});
});

describe('key drills', () => {
	it('never move a schedule', () => {
		const drill = { ...session('d', '2026-10-01T10:00:00Z', '2026-10-01', 1, [{ chunkId: 'drill-1:0', notePath: '' }]), source: 'drill' } as unknown as SessionSummary;
		const real = session('r', '2026-10-01T11:00:00Z', '2026-10-01', 1, [{ chunkId: 'c9', notePath: 'a.md' }]);
		const out = replaySessions([drill, real], sm2, identity);
		expect([...out.chunks.keys()]).toEqual(['c9']);
	});
});
