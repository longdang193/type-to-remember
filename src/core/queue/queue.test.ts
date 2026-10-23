import { describe, expect, it } from 'vitest';
import { addMonths } from '../stats/calendar';
import type { SessionSummary } from '../types';
import { parseQueue, parseRepeat } from './parse';
import { nextDueDay } from './repeat';
import { computeQueue } from './state';
import type { QueueContext, QueuedInput } from './state';
import type { QueueEvent, QueueSpec } from './types';

const spec = (over: Partial<QueueSpec> = {}): QueueSpec => ({ order: null, repeat: { kind: 'never' }, ...over });
const DAY = 86_400_000;
const T0 = Date.parse('2026-10-01T10:00:00Z');
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function session(path: string, ids: string[], endedMs: number, qualifies = true): SessionSummary {
	return {
		endedAt: new Date(endedMs).toISOString(),
		qualifies,
		chunks: ids.map((chunkId) => ({ chunkId, notePath: path })),
	} as unknown as SessionSummary;
}

const ctx = (over: Partial<QueueContext> = {}): QueueContext => ({
	activity: 'typing',
	events: [],
	sessions: [],
	resolvePath: (p) => p,
	todayKey: dayOf(T0 + 2 * DAY),
	dayOf,
	dayStartMs: (day) => Date.parse(`${day}T00:00:00Z`),
	...over,
});
const ev = (kind: QueueEvent['kind'], path: string, at: number, activity = 'typing'): QueueEvent => ({ kind, path, at, activity });
const input = (path: string, ids: string[] | null, s = spec()): QueuedInput => ({ path, spec: s, chunkIds: ids });

describe('parseQueue', () => {
	it('reads true, a number, a name and a list', () => {
		expect(parseQueue(true, undefined, 'typing')).toEqual({ order: null, repeat: { kind: 'never' } });
		expect(parseQueue(2, 'weekly', 'typing')).toEqual({ order: 2, repeat: { kind: 'days', days: 7 } });
		expect(parseQueue('typing', undefined, 'typing')?.order).toBeNull();
		expect(parseQueue('Recall', undefined, 'typing')).toBeNull();
		expect(parseQueue(['recall', 'Typing'], undefined, 'typing')).not.toBeNull();
		expect(parseQueue(['recall'], undefined, 'typing')).toBeNull();
	});
	it('ignores false, missing and odd values', () => {
		for (const value of [false, undefined, null, {}, Number.NaN]) expect(parseQueue(value, undefined, 'typing')).toBeNull();
	});
});

describe('parseRepeat', () => {
	it('understands the words and numbers', () => {
		expect(parseRepeat('daily')).toEqual({ kind: 'days', days: 1 });
		expect(parseRepeat(' Weekly ')).toEqual({ kind: 'days', days: 7 });
		expect(parseRepeat('monthly')).toEqual({ kind: 'monthly' });
		expect(parseRepeat('auto')).toEqual({ kind: 'auto' });
		expect(parseRepeat(14)).toEqual({ kind: 'days', days: 14 });
		expect(parseRepeat('30')).toEqual({ kind: 'days', days: 30 });
	});
	it('falls back to never', () => {
		for (const value of [undefined, 'never', 'sometimes', 0, -3, 1.5, true]) expect(parseRepeat(value)).toEqual({ kind: 'never' });
	});
});

describe('nextDueDay', () => {
	it('adds days, crossing month and leap-year ends', () => {
		expect(nextDueDay({ kind: 'days', days: 7 }, '2026-12-28')).toBe('2027-01-04');
		expect(nextDueDay({ kind: 'days', days: 1 }, '2028-02-28')).toBe('2028-02-29');
	});
	it('adds a calendar month and clamps the day', () => {
		expect(nextDueDay({ kind: 'monthly' }, '2026-01-31')).toBe('2026-02-28');
		expect(nextDueDay({ kind: 'monthly' }, '2028-01-31')).toBe('2028-02-29');
		expect(nextDueDay({ kind: 'monthly' }, '2026-12-15')).toBe('2027-01-15');
		expect(addMonths('2026-03-31', 12)).toBe('2027-03-31');
	});
	it('does not repeat for never or auto', () => {
		expect(nextDueDay({ kind: 'never' }, '2026-10-01')).toBeNull();
		expect(nextDueDay({ kind: 'auto' }, '2026-10-01')).toBeNull();
	});
});

describe('computeQueue', () => {
	it('waits with nothing typed until the plugin has seen the note queued', () => {
		const [note] = computeQueue([input('a.md', ['1', '2'])], ctx());
		expect(note).toMatchObject({ state: 'waiting', cycleStart: null, typed: 0, complete: false });
	});
	it('counts only qualifying sessions after the note entered the queue', () => {
		const events = [ev('entered', 'a.md', T0)];
		const sessions = [session('a.md', ['1'], T0 - 1000), session('a.md', ['2'], T0 + 1000, false), session('a.md', ['1'], T0 + 2000)];
		const [note] = computeQueue([input('a.md', ['1', '2'])], ctx({ events, sessions }));
		expect(note).toMatchObject({ state: 'waiting', typed: 1, total: 2, complete: false });
	});
	it('is complete once every current chunk was typed', () => {
		const events = [ev('entered', 'a.md', T0)];
		const sessions = [session('a.md', ['1'], T0 + 1), session('a.md', ['2'], T0 + 2)];
		expect(computeQueue([input('a.md', ['1', '2'])], ctx({ events, sessions }))[0]?.complete).toBe(true);
	});
	it('needs the edited chunk typed again', () => {
		const events = [ev('entered', 'a.md', T0)];
		const sessions = [session('a.md', ['1', 'old'], T0 + 1)];
		expect(computeQueue([input('a.md', ['1', 'new'])], ctx({ events, sessions }))[0]?.complete).toBe(false);
	});
	it('is not complete while chunks are unknown or the note has none', () => {
		const events = [ev('entered', 'a.md', T0)];
		expect(computeQueue([input('a.md', null)], ctx({ events }))[0]?.complete).toBe(false);
		expect(computeQueue([input('a.md', [])], ctx({ events }))[0]?.complete).toBe(false);
	});
	it('is done after finishing with no repeat, until requeued', () => {
		const events = [ev('entered', 'a.md', T0), ev('finished', 'a.md', T0 + 5)];
		expect(computeQueue([input('a.md', ['1'])], ctx({ events }))[0]?.state).toBe('done');
		const again = [...events, ev('requeued', 'a.md', T0 + 10)];
		expect(computeQueue([input('a.md', ['1'])], ctx({ events: again }))[0]).toMatchObject({ state: 'waiting', typed: 0 });
	});
	it('rests until the due day and then starts a new round from that day', () => {
		const weekly = spec({ repeat: { kind: 'days', days: 7 } });
		const events = [ev('entered', 'a.md', T0), ev('finished', 'a.md', T0 + 5)];
		const early = computeQueue([input('a.md', ['1'], weekly)], ctx({ events, todayKey: '2026-10-07' }))[0];
		expect(early).toMatchObject({ state: 'resting', dueDay: '2026-10-08' });
		const sessions = [session('a.md', ['1'], Date.parse('2026-10-05T10:00:00Z'))];
		const later = computeQueue([input('a.md', ['1'], weekly)], ctx({ events, sessions, todayKey: '2026-10-08' }))[0];
		expect(later).toMatchObject({ state: 'waiting', typed: 0 });
		const typedAgain = [...sessions, session('a.md', ['1'], Date.parse('2026-10-08T09:00:00Z'))];
		expect(computeQueue([input('a.md', ['1'], weekly)], ctx({ events, sessions: typedAgain, todayKey: '2026-10-08' }))[0]?.complete).toBe(true);
	});
	it('orders numbered notes first, then by path, with skipped notes last', () => {
		const events = ['a.md', 'b.md', 'c.md', 'd.md'].map((p) => ev('entered', p, T0));
		const inputs = [input('d.md', ['1']), input('c.md', ['1'], spec({ order: 2 })), input('b.md', ['1'], spec({ order: 1 })), input('a.md', ['1'])];
		const order = (extra: QueueEvent[]): string[] => computeQueue(inputs, ctx({ events: [...events, ...extra] })).map((n) => n.path);
		expect(order([])).toEqual(['b.md', 'c.md', 'a.md', 'd.md']);
		expect(order([ev('skipped', 'b.md', T0 + 5)])).toEqual(['c.md', 'a.md', 'd.md', 'b.md']);
	});
	it('lists waiting notes before resting and done ones', () => {
		const weekly = spec({ repeat: { kind: 'days', days: 7 } });
		const events = [ev('entered', 'w.md', T0), ev('entered', 'r.md', T0), ev('finished', 'r.md', T0 + 5), ev('entered', 'd.md', T0), ev('finished', 'd.md', T0 + 5)];
		const out = computeQueue([input('d.md', ['1']), input('r.md', ['1'], weekly), input('w.md', ['1'])], ctx({ events }));
		expect(out.map((n) => n.state)).toEqual(['waiting', 'resting', 'done']);
	});
	it('keeps activities apart', () => {
		const events = [ev('entered', 'a.md', T0, 'recall'), ev('finished', 'a.md', T0 + 5, 'recall')];
		expect(computeQueue([input('a.md', ['1'])], ctx({ events }))[0]).toMatchObject({ state: 'waiting', cycleStart: null });
	});
	it('follows a renamed note through its old path', () => {
		const events = [ev('entered', 'old.md', T0)];
		const resolvePath = (p: string): string => (p === 'old.md' ? 'new.md' : p);
		const sessions = [session('old.md', ['1'], T0 + 1)];
		expect(computeQueue([input('new.md', ['1'])], ctx({ events, sessions, resolvePath }))[0]?.complete).toBe(true);
	});
	it('gives the same result when two devices logged the same finish', () => {
		const events = [ev('entered', 'a.md', T0), ev('finished', 'a.md', T0 + 5), ev('finished', 'a.md', T0 + 5)];
		expect(computeQueue([input('a.md', ['1'])], ctx({ events }))[0]?.state).toBe('done');
	});
});
