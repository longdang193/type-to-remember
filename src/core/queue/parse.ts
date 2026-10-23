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
export function parseQueue(queueValue: unknown, repeatValue: unknown, activity: string): QueueSpec | null {
	const repeat = parseRepeat(repeatValue);
	if (queueValue === true) return { order: null, repeat };
	if (typeof queueValue === 'number') return Number.isFinite(queueValue) ? { order: queueValue, repeat } : null;
	if (typeof queueValue === 'string') {
		if (same(queueValue, 'true')) return { order: null, repeat };
		return same(queueValue, activity) ? { order: null, repeat } : null;
	}
	if (Array.isArray(queueValue)) {
		return queueValue.some((item) => typeof item === 'string' && same(item, activity)) ? { order: null, repeat } : null;
	}
	return null;
}
