import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../types';
import { dailyTotals, levelFor, levelThresholds, metricValue, minutesBetween, sessionsOnDay } from './aggregate';

function session(over: Partial<SessionSummary> & { id: string }): SessionSummary {
	const { id, ...rest } = over;
	return {
		sessionId: id,
		startedAt: '2026-10-22T10:00:00+01:00',
		endedAt: '2026-10-22T10:01:00+01:00',
		dayKey: '2026-10-22',
		mode: 'line',
		level: 1,
		preset: 'none',
		activeSeconds: 60,
		chunks: [{ chunkId: 'a:0', notePath: 'A.md', contentHash: 'a', wordsTyped: 20, accuracy: 0.9, errors: 2, recallScore: null }],
		netWpm: 40,
		rawWpm: 42,
		wpmKind: 'live',
		accuracy: 0.9,
		qualifies: true,
		source: 'note',
		...rest,
	};
}

describe('dailyTotals', () => {
	it('is empty for no sessions', () => {
		expect(dailyTotals([]).size).toBe(0);
	});

	it('counts only qualifying sessions', () => {
		const totals = dailyTotals([session({ id: 'a' }), session({ id: 'b', qualifies: false, activeSeconds: 600 })]);
		expect(totals.get('2026-10-22')?.sessions).toBe(1);
		expect(totals.get('2026-10-22')?.minutes).toBe(1);
	});

	it('adds several sessions on one day', () => {
		const day = dailyTotals([
			session({ id: 'a', activeSeconds: 60 }),
			session({ id: 'b', activeSeconds: 120, chunks: [
				{ chunkId: 'b:0', notePath: 'B.md', contentHash: 'b', wordsTyped: 30, accuracy: 1, errors: 0, recallScore: null },
				{ chunkId: 'a:0', notePath: 'A.md', contentHash: 'a', wordsTyped: 10, accuracy: 1, errors: 0, recallScore: null },
			] }),
		]).get('2026-10-22');
		expect(day?.sessions).toBe(2);
		expect(day?.minutes).toBe(3);
		expect(day?.words).toBe(60);
		expect(day?.chunks).toBe(3);
		expect(day?.notes).toEqual(['A.md', 'B.md']);
	});

	it('keeps separate days separate, including either side of a month and year end', () => {
		const totals = dailyTotals([
			session({ id: 'a', dayKey: '2026-10-31' }),
			session({ id: 'b', dayKey: '2026-11-01' }),
			session({ id: 'c', dayKey: '2026-12-31' }),
			session({ id: 'd', dayKey: '2027-01-01' }),
		]);
		expect([...totals.keys()].sort()).toEqual(['2026-10-31', '2026-11-01', '2026-12-31', '2027-01-01']);
	});

	it('uses the stored dayKey, so the day-start rule applied at write time is respected', () => {
		// 03:00 local on the 22nd belongs to the 21st when the day starts at 04:00.
		const totals = dailyTotals([session({ id: 'a', startedAt: '2026-10-22T03:00:00+01:00', dayKey: '2026-10-21' })]);
		expect(totals.has('2026-10-21')).toBe(true);
		expect(totals.has('2026-10-22')).toBe(false);
	});

	it('weights accuracy by time', () => {
		const day = dailyTotals([
			session({ id: 'a', activeSeconds: 30, accuracy: 1 }),
			session({ id: 'b', activeSeconds: 90, accuracy: 0.8 }),
		]).get('2026-10-22');
		expect(day?.accuracy).toBeCloseTo((30 * 1 + 90 * 0.8) / 120);
	});

	it('computes quality-weighted minutes as minutes times accuracy', () => {
		const day = dailyTotals([session({ id: 'a', activeSeconds: 120, accuracy: 0.5 })]).get('2026-10-22');
		expect(day?.quality).toBeCloseTo(1);
	});

	it('keeps WPM per mode and never mixes them', () => {
		const day = dailyTotals([
			session({ id: 'a', mode: 'line', activeSeconds: 60, netWpm: 40 }),
			session({ id: 'b', mode: 'line', activeSeconds: 180, netWpm: 60 }),
			session({ id: 'c', mode: 'chat', activeSeconds: 60, netWpm: 10 }),
		]).get('2026-10-22');
		expect(day?.wpmByMode.line).toBeCloseTo((40 * 60 + 60 * 180) / 240);
		expect(day?.wpmByMode.chat).toBeCloseTo(10);
		expect(day?.wpmByMode.inline).toBeUndefined();
	});
});

describe('metricValue', () => {
	it('reads each metric and gives 0 for a missing day', () => {
		const day = dailyTotals([session({ id: 'a', activeSeconds: 120 })]).get('2026-10-22');
		expect(metricValue(day, 'minutes')).toBe(2);
		expect(metricValue(day, 'words')).toBe(20);
		expect(metricValue(day, 'chunks')).toBe(1);
		expect(metricValue(day, 'quality')).toBeCloseTo(1.8);
		expect(metricValue(undefined, 'minutes')).toBe(0);
	});
});

describe('sessionsOnDay / minutesBetween', () => {
	const all = [
		session({ id: 'late', startedAt: '2026-10-22T18:00:00+01:00' }),
		session({ id: 'early', startedAt: '2026-10-22T08:00:00+01:00', qualifies: false }),
		session({ id: 'other', dayKey: '2026-10-23' }),
	];
	it('lists every session on a day (qualifying or not) in time order', () => {
		expect(sessionsOnDay(all, '2026-10-22').map((s) => s.sessionId)).toEqual(['early', 'late']);
	});
	it('sums minutes over an inclusive range', () => {
		const totals = dailyTotals(all);
		expect(minutesBetween(totals, '2026-10-22', '2026-10-23')).toBe(2);
		expect(minutesBetween(totals, '2026-10-23', '2026-10-23')).toBe(1);
		expect(minutesBetween(totals, '2026-10-24', '2026-10-30')).toBe(0);
	});
});

describe('levels', () => {
	it('puts quartile boundaries between levels 1 to 4', () => {
		const values = [1, 2, 3, 4, 5, 6, 7, 8];
		const t = levelThresholds(values);
		expect(t).toEqual([2, 4, 6]);
		expect(values.map((v) => levelFor(v, t))).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
	});
	it('gives level 0 for no activity', () => {
		expect(levelFor(0, [2, 4, 6])).toBe(0);
		expect(levelFor(-1, [2, 4, 6])).toBe(0);
	});
	it('copes with an all-zero range and a single value', () => {
		expect(levelThresholds([0, 0, 0])).toEqual([0, 0, 0]);
		expect(levelFor(0, [0, 0, 0])).toBe(0);
		const one = levelThresholds([0, 5, 0]);
		expect(one).toEqual([5, 5, 5]);
		expect(levelFor(5, one)).toBe(1);
	});
	it('ignores zero days when setting thresholds', () => {
		expect(levelThresholds([0, 0, 0, 0, 10, 20, 30, 40])).toEqual([10, 20, 30]);
	});
});

describe('dailyTotals with renames', () => {
	it('lists a renamed note under its current path', () => {
		const old = session({ id: 'a', endedAt: '2026-10-22T10:01:00+01:00' });
		const at = Date.parse('2026-11-01T00:00:00Z');
		const totals = dailyTotals([old], (path, atMs) => (path === 'A.md' && atMs < at ? 'Renamed/A.md' : path));
		expect(totals.get('2026-10-22')?.notes).toEqual(['Renamed/A.md']);
	});
});
