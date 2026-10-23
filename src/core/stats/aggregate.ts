import type { Mode, SessionSummary } from '../types';
import { identityResolver } from './aliases';
import type { PathResolver } from './aliases';

export type HeatmapMetric = 'minutes' | 'words' | 'chunks' | 'quality';
export const HEATMAP_METRICS: readonly HeatmapMetric[] = ['minutes', 'words', 'chunks', 'quality'];

export interface DayTotals {
	dayKey: string;
	sessions: number;
	minutes: number;
	words: number;
	/** Chunks reviewed: one per chunk result. */
	chunks: number;
	/** Minutes weighted by each session's accuracy. */
	quality: number;
	/** Time-weighted accuracy, 0 to 1. */
	accuracy: number;
	/** Time-weighted net WPM, kept per mode: WPM is never mixed across modes. */
	wpmByMode: Partial<Record<Mode, number>>;
	/** Unique note paths practised, in first-seen order. */
	notes: string[];
}

interface Accumulator extends Omit<DayTotals, 'accuracy' | 'wpmByMode'> {
	seconds: number;
	accuracySeconds: number;
	wpmSeconds: Partial<Record<Mode, { wpm: number; seconds: number }>>;
}

/**
 * Daily totals from the sessions that qualify. A session lands on its stored dayKey, which already
 * applied the day-start setting when it was written. Non-qualifying sessions are left out.
 */
export function dailyTotals(
	sessions: readonly SessionSummary[],
	resolvePath: PathResolver = identityResolver,
): Map<string, DayTotals> {
	const days = new Map<string, Accumulator>();
	for (const session of sessions) {
		if (!session.qualifies) continue;
		let day = days.get(session.dayKey);
		if (!day) {
			day = {
				dayKey: session.dayKey,
				sessions: 0,
				minutes: 0,
				words: 0,
				chunks: 0,
				quality: 0,
				notes: [],
				seconds: 0,
				accuracySeconds: 0,
				wpmSeconds: {},
			};
			days.set(session.dayKey, day);
		}
		const minutes = session.activeSeconds / 60;
		day.sessions += 1;
		day.minutes += minutes;
		day.words += session.chunks.reduce((sum, chunk) => sum + chunk.wordsTyped, 0);
		day.chunks += session.chunks.length;
		day.quality += minutes * session.accuracy;
		day.seconds += session.activeSeconds;
		day.accuracySeconds += session.accuracy * session.activeSeconds;
		const mode = day.wpmSeconds[session.mode] ?? { wpm: 0, seconds: 0 };
		mode.wpm += session.netWpm * session.activeSeconds;
		mode.seconds += session.activeSeconds;
		day.wpmSeconds[session.mode] = mode;
		const at = Date.parse(session.endedAt);
		for (const chunk of session.chunks) {
			// Key drill chunks belong to no note.
			if (chunk.notePath === '') continue;
			const path = resolvePath(chunk.notePath, Number.isNaN(at) ? 0 : at);
			if (!day.notes.includes(path)) day.notes.push(path);
		}
	}

	const out = new Map<string, DayTotals>();
	for (const [key, day] of days) {
		const wpmByMode: Partial<Record<Mode, number>> = {};
		for (const [mode, value] of Object.entries(day.wpmSeconds) as [Mode, { wpm: number; seconds: number }][]) {
			if (value.seconds > 0) wpmByMode[mode] = value.wpm / value.seconds;
		}
		out.set(key, {
			dayKey: key,
			sessions: day.sessions,
			minutes: day.minutes,
			words: day.words,
			chunks: day.chunks,
			quality: day.quality,
			accuracy: day.seconds > 0 ? day.accuracySeconds / day.seconds : 0,
			wpmByMode,
			notes: day.notes,
		});
	}
	return out;
}

export function metricValue(totals: DayTotals | undefined, metric: HeatmapMetric): number {
	return totals ? totals[metric] : 0;
}

/** Every session on a day, qualifying or not, newest last, for the drill-down list. */
export function sessionsOnDay(sessions: readonly SessionSummary[], dayKey: string): SessionSummary[] {
	return sessions.filter((s) => s.dayKey === dayKey).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** Total minutes over an inclusive range of day keys (keys compare correctly as strings). */
export function minutesBetween(totals: ReadonlyMap<string, DayTotals>, fromKey: string, toKey: string): number {
	let minutes = 0;
	for (const [key, day] of totals) {
		if (key >= fromKey && key <= toKey) minutes += day.minutes;
	}
	return minutes;
}

/** Nearest-rank percentile of a sorted array. */
function percentile(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) return 0;
	const rank = Math.max(1, Math.ceil(p * sorted.length));
	return sorted[Math.min(sorted.length, rank) - 1] ?? 0;
}

/** Upper bounds of levels 1 to 3 (level 4 is anything above), from the quartiles of the non-zero values. */
export function levelThresholds(values: readonly number[]): [number, number, number] {
	const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
	return [percentile(sorted, 0.25), percentile(sorted, 0.5), percentile(sorted, 0.75)];
}

/** 0 for no activity, then 1 to 4. */
export function levelFor(value: number, thresholds: readonly [number, number, number]): 0 | 1 | 2 | 3 | 4 {
	if (value <= 0) return 0;
	if (value <= thresholds[0]) return 1;
	if (value <= thresholds[1]) return 2;
	if (value <= thresholds[2]) return 3;
	return 4;
}
