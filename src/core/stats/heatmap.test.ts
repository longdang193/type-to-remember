import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../types';
import { dailyTotals } from './aggregate';
import { addDays, diffDays, weekdayIndex } from './calendar';
import { buildHeatmap } from './heatmap';

function session(id: string, dayKey: string, activeSeconds = 60): SessionSummary {
	return {
		sessionId: id,
		startedAt: `${dayKey}T10:00:00+01:00`,
		endedAt: `${dayKey}T10:01:00+01:00`,
		dayKey,
		mode: 'line',
		level: 1,
		preset: 'none',
		activeSeconds,
		chunks: [{ chunkId: 'a:0', notePath: 'A.md', contentHash: 'a', wordsTyped: 10, accuracy: 1, errors: 0, recallScore: null }],
		netWpm: 40,
		rawWpm: 40,
		wpmKind: 'live',
		accuracy: 1,
		qualifies: true,
		source: 'note',
	};
}

const TODAY = '2026-10-22'; // a Thursday

describe('buildHeatmap grid', () => {
	it('is made of whole weeks of 7 cells, first weekday at the top', () => {
		const map = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
		for (const week of map.weeks) {
			expect(week).toHaveLength(7);
			expect(weekdayIndex(week[0]?.dayKey ?? '', 'monday')).toBe(0);
		}
		const sunday = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'sunday', totals: new Map(), metric: 'minutes' });
		expect(weekdayIndex(sunday.weeks[0]?.[0]?.dayKey ?? '', 'sunday')).toBe(0);
	});

	it('covers exactly from the range start to today, padding the rest', () => {
		for (const months of [3, 6, 12]) {
			const map = buildHeatmap({ todayKey: TODAY, months, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
			const inRange = map.weeks.flat().filter((c) => c.inRange).map((c) => c.dayKey);
			expect(inRange[0]).toBe(map.from);
			expect(inRange[inRange.length - 1]).toBe(TODAY);
			expect(inRange).toHaveLength(diffDays(TODAY, map.from) + 1);
			// consecutive days, no gaps
			inRange.forEach((key, i) => expect(key).toBe(addDays(map.from, i)));
		}
	});

	it('marks today, and treats days after today as out of range', () => {
		const map = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
		const cells = map.weeks.flat();
		expect(cells.filter((c) => c.isToday)).toHaveLength(1);
		expect(cells.filter((c) => c.dayKey > TODAY).every((c) => !c.inRange)).toBe(true);
	});

	it('labels each month once, above the first week that contains it', () => {
		const map = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
		// July starts on the 23rd, so its label would be crowded by August's and is dropped.
		expect(map.monthLabels.map((l) => l.month)).toEqual(['2026-08', '2026-09', '2026-10']);
	});
});

describe('buildHeatmap month labels', () => {
	it('never places two labels closer than three weeks, so none overlap', () => {
		for (const today of ['2026-10-22', '2026-10-05', '2027-01-03', '2026-03-31', '2024-03-01']) {
			for (const months of [3, 6, 12]) {
				const { monthLabels } = buildHeatmap({ todayKey: today, months, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
				monthLabels.forEach((label, i) => {
					const next = monthLabels[i + 1];
					if (next) expect(next.week - label.week).toBeGreaterThanOrEqual(3);
				});
			}
		}
	});

	it('drops a partial first month that the next month label would crowd', () => {
		// 12 months ending 2026-10-22 starts on 2025-10-23, so October 2025 is only a week and a bit wide.
		const { monthLabels } = buildHeatmap({ todayKey: '2026-10-22', months: 12, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
		expect(monthLabels[0]?.month).toBe('2025-11');
		expect(monthLabels[monthLabels.length - 1]?.month).toBe('2026-10');
	});
});

describe('buildHeatmap values', () => {
	it('puts each qualifying day on its own cell, matching the logged data across month and year boundaries', () => {
		const today = '2027-01-03';
		const logged = [
			['a', '2026-10-31', 60],
			['b', '2026-11-01', 120],
			['c', '2026-12-31', 180],
			['d', '2027-01-01', 240],
			['e', '2027-01-03', 300],
		] as const;
		const totals = dailyTotals(logged.map(([id, day, secs]) => session(id, day, secs)));
		const map = buildHeatmap({ todayKey: today, months: 6, weekStart: 'monday', totals, metric: 'minutes' });
		const byDay = new Map(map.weeks.flat().map((c) => [c.dayKey, c]));
		for (const [, day, secs] of logged) expect(byDay.get(day)?.value).toBe(secs / 60);
		const withValue = map.weeks.flat().filter((c) => c.value > 0).map((c) => c.dayKey);
		expect(withValue.sort()).toEqual(logged.map(([, day]) => day).sort());
	});

	it('ignores days outside the range', () => {
		const totals = dailyTotals([session('old', '2020-01-01'), session('now', TODAY)]);
		const map = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals, metric: 'minutes' });
		expect(map.weeks.flat().filter((c) => c.value > 0).map((c) => c.dayKey)).toEqual([TODAY]);
	});

	it('switches value with the metric', () => {
		const totals = dailyTotals([session('a', TODAY, 120)]);
		const cell = (metric: 'minutes' | 'words' | 'chunks' | 'quality') =>
			buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals, metric }).weeks.flat().find((c) => c.isToday);
		expect(cell('minutes')?.value).toBe(2);
		expect(cell('words')?.value).toBe(10);
		expect(cell('chunks')?.value).toBe(1);
		expect(cell('quality')?.value).toBe(2);
	});

	it('gives higher levels to busier days and level 0 to empty ones', () => {
		const totals = dailyTotals([
			session('a', '2026-10-19', 60),
			session('b', '2026-10-20', 120),
			session('c', '2026-10-21', 180),
			session('d', '2026-10-22', 600),
		]);
		const map = buildHeatmap({ todayKey: TODAY, months: 3, weekStart: 'monday', totals, metric: 'minutes' });
		const level = (key: string): number => map.weeks.flat().find((c) => c.dayKey === key)?.level ?? -1;
		expect(level('2026-10-18')).toBe(0);
		expect(level('2026-10-19')).toBe(1);
		expect(level('2026-10-22')).toBe(4);
		expect(level('2026-10-21')).toBeGreaterThan(level('2026-10-19'));
	});

	it('is all level 0 with no data', () => {
		const map = buildHeatmap({ todayKey: TODAY, months: 12, weekStart: 'monday', totals: new Map(), metric: 'minutes' });
		expect(map.weeks.flat().every((c) => c.level === 0)).toBe(true);
	});
});
