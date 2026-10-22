import { levelFor, levelThresholds, metricValue } from './aggregate';
import type { DayTotals, HeatmapMetric } from './aggregate';
import { addDays, diffDays, rangeStart, startOfWeek } from './calendar';
import type { WeekStart } from './calendar';

export interface HeatCell {
	dayKey: string;
	/** False for padding days before the range starts or after today. */
	inRange: boolean;
	value: number;
	level: 0 | 1 | 2 | 3 | 4;
	isToday: boolean;
}

export interface MonthLabel {
	/** Index of the week (column) the label sits above. */
	week: number;
	/** "2026-10". */
	month: string;
}

export interface Heatmap {
	/** Columns of 7 cells, first day of the week at the top. */
	weeks: HeatCell[][];
	monthLabels: MonthLabel[];
	thresholds: [number, number, number];
	from: string;
	to: string;
}

export interface HeatmapInput {
	todayKey: string;
	months: number;
	weekStart: WeekStart;
	totals: ReadonlyMap<string, DayTotals>;
	metric: HeatmapMetric;
}

/** A month label needs about three weeks of width; drop one that the next label would overlap. */
const MIN_LABEL_WEEKS = 3;

function spaceOutLabels(labels: MonthLabel[]): MonthLabel[] {
	return labels.filter((label, i) => {
		const next = labels[i + 1];
		return !next || next.week - label.week >= MIN_LABEL_WEEKS;
	});
}

/** The grid for the last `months` months ending today, aligned to whole weeks. */
export function buildHeatmap(input: HeatmapInput): Heatmap {
	const { todayKey, months, weekStart, totals, metric } = input;
	const from = rangeStart(todayKey, months);
	const gridStart = startOfWeek(from, weekStart);
	const gridEnd = addDays(startOfWeek(todayKey, weekStart), 6);

	const values: number[] = [];
	for (let key = from; key <= todayKey; key = addDays(key, 1)) values.push(metricValue(totals.get(key), metric));
	const thresholds = levelThresholds(values);

	const weekCount = Math.floor(diffDays(gridEnd, gridStart) / 7) + 1;
	const weeks: HeatCell[][] = [];
	const monthLabels: MonthLabel[] = [];
	let lastLabelled = '';
	for (let w = 0; w < weekCount; w++) {
		const column: HeatCell[] = [];
		for (let d = 0; d < 7; d++) {
			const key = addDays(gridStart, w * 7 + d);
			const inRange = key >= from && key <= todayKey;
			const value = inRange ? metricValue(totals.get(key), metric) : 0;
			column.push({ dayKey: key, inRange, value, level: levelFor(value, thresholds), isToday: key === todayKey });
		}
		weeks.push(column);
		// Label a month above the first week that contains one of its in-range days.
		const first = column.find((cell) => cell.inRange);
		if (first && first.dayKey.slice(0, 7) !== lastLabelled) {
			lastLabelled = first.dayKey.slice(0, 7);
			monthLabels.push({ week: w, month: lastLabelled });
		}
	}
	return { weeks, monthLabels: spaceOutLabels(monthLabels), thresholds, from, to: todayKey };
}
