import { isDayKey } from '../stats/calendar';
import type { QueueSpec, Repeat } from './types';

const NEVER: Repeat = { kind: 'never' };
const NAMED_DAYS: Record<string, number> = { daily: 1, weekly: 7, fortnightly: 14 };

/** `queue_repeat`: never, daily, weekly, monthly, auto, or a number of days. Anything else means never. */
export function parseRepeat(value: unknown): Repeat {
	if (typeof value === 'number') return Number.isInteger(value) && value >= 1 ? { kind: 'days', days: value } : NEVER;
	if (typeof value !== 'string') return NEVER;
	const text = value.trim().toLowerCase();
	if (text === 'monthly') return { kind: 'monthly' };
	if (text === 'auto') return { kind: 'auto' };
	const named = NAMED_DAYS[text];
	if (named !== undefined) return { kind: 'days', days: named };
	if (/^\d+$/.test(text)) return parseRepeat(Number(text));
	return NEVER;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.toLowerCase();

/**
 * `queue` is true, a number (the order), the name of an activity, or a list of activity names.
 * Returns null when the note is not queued for this activity.
 */
export function parseQueue(queueValue: unknown, repeatValue: unknown, activity: string, extras: QueueExtras = {}): QueueSpec | null {
	const base = { repeat: parseRepeat(repeatValue), due: parseDue(extras.due), done: parseFlag(extras.done) };
	if (queueValue === true) return { order: null, ...base };
	if (typeof queueValue === 'number') return Number.isFinite(queueValue) ? { order: queueValue, ...base } : null;
	if (typeof queueValue === 'string') {
		if (same(queueValue, 'true')) return { order: null, ...base };
		return same(queueValue, activity) ? { order: null, ...base } : null;
	}
	if (Array.isArray(queueValue)) {
		return queueValue.some((item) => typeof item === 'string' && same(item, activity)) ? { order: null, ...base } : null;
	}
	return null;
}

/** Other properties read together with `queue`. */
export interface QueueExtras {
	/** `queue_due`: a day such as 2026-11-15. */
	due?: unknown;
	/** `queue_<activity>_done`. */
	done?: unknown;
}

/** A day written as YYYY-MM-DD (a longer date-time keeps its day); anything else is no date. */
export function parseDue(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const day = value.trim().slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(day) && isDayKey(day) ? day : null;
}

function parseFlag(value: unknown): boolean {
	return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}
