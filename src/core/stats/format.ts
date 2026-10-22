import type { SessionSummary } from '../types';
import type { DayTotals, HeatmapMetric } from './aggregate';
import { weekdayIndex } from './calendar';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS_FROM_MONDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function monthName(month: string): string {
	return MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
}

/** "1 chunk", "2 chunks". */
export function count(n: number, singular: string): string {
	return `${n} ${singular}${n === 1 ? '' : 's'}`;
}

/** "Thu 22 Oct 2026". */
export function formatDayLong(dayKey: string): string {
	const weekday = WEEKDAYS_FROM_MONDAY[weekdayIndex(dayKey, 'monday')] ?? '';
	return `${weekday} ${Number(dayKey.slice(8, 10))} ${monthName(dayKey)} ${dayKey.slice(0, 4)}`;
}

/** "45 s", "12 min", "1 h 05 min". */
export function formatMinutes(minutes: number): string {
	if (minutes < 1) return `${Math.round(minutes * 60)} s`;
	const whole = Math.round(minutes);
	if (whole < 60) return `${whole} min`;
	return `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')} min`;
}

/** Accuracy as a percentage with one decimal, rounded down so one mistake never reads 100%. */
export function formatAccuracy(value: number): string {
	return `${Math.floor(value * 1000) / 10}%`;
}

/** "No limit", "60 s" or "50 words" from a stored preset id such as "none", "time-60", "words-50". */
export function presetText(preset: string): string {
	if (preset === 'none') return 'No limit';
	const match = /^(time|words)-(\d+)$/.exec(preset);
	if (!match) return preset;
	return match[1] === 'time' ? `${match[2]} s` : `${match[2]} words`;
}

/** "Net WPM", with the mode named only when there is more than one, because WPM is never mixed across modes. */
export function wpmText(wpmByMode: DayTotals['wpmByMode']): string {
	const entries = Object.entries(wpmByMode);
	if (entries.length === 0) return '';
	if (entries.length === 1) return `${Math.round(entries[0]?.[1] ?? 0)} wpm`;
	return entries.map(([mode, wpm]) => `${mode} ${Math.round(wpm)} wpm`).join(', ');
}

/** Note name without folders or extension. */
export function noteName(path: string): string {
	return (path.split('/').pop() ?? path).replace(/\.md$/i, '');
}

const METRIC_LABELS: Record<HeatmapMetric, string> = {
	minutes: 'Minutes',
	words: 'Words',
	chunks: 'Chunks',
	quality: 'Quality',
};

export function metricLabel(metric: HeatmapMetric): string {
	return METRIC_LABELS[metric];
}

/** Lines for a day's tooltip and its accessible label. Only qualifying sessions are counted. */
export function describeDay(dayKey: string, totals: DayTotals | undefined, metric: HeatmapMetric): string[] {
	const lines = [formatDayLong(dayKey)];
	if (!totals) {
		lines.push('No qualifying practice');
		return lines;
	}
	lines.push(`${formatMinutes(totals.minutes)} · ${count(totals.words, 'word')} · ${count(totals.chunks, 'chunk')}`);
	const wpm = wpmText(totals.wpmByMode);
	lines.push(`Accuracy ${formatAccuracy(totals.accuracy)}${wpm ? ` · ${wpm}` : ''}`);
	if (metric === 'quality') lines.push(`Quality ${totals.quality.toFixed(1)} min (minutes × accuracy)`);
	const names = totals.notes.map(noteName);
	if (names.length > 0) {
		const shown = names.slice(0, 3).join(', ');
		lines.push(`Notes: ${shown}${names.length > 3 ? ` (+${names.length - 3} more)` : ''}`);
	}
	return lines;
}

/** Wall-clock start time from a stored local ISO timestamp, "10:05". */
export function timeOfDay(isoLocal: string): string {
	return isoLocal.slice(11, 16);
}

/** One line describing a session for the day list. */
export function describeSession(session: SessionSummary): string {
	const parts = [
		timeOfDay(session.startedAt),
		formatMinutes(session.activeSeconds / 60),
		presetText(session.preset),
		`${Math.round(session.netWpm)} wpm`,
		formatAccuracy(session.accuracy),
	];
	return parts.join(' · ');
}
