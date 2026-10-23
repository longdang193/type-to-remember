/**
 * Day-key arithmetic on "YYYY-MM-DD" strings. Everything goes through UTC day numbers, so results
 * never depend on the machine's timezone or daylight saving.
 */

export type WeekStart = 'monday' | 'sunday';

const MS_PER_DAY = 86_400_000;
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function isDayKey(value: string): boolean {
	const match = DAY_KEY.exec(value);
	if (!match) return false;
	const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(Date.UTC(y, m - 1, d));
	return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Days since 1970-01-01 for a day key. */
export function dayNumber(key: string): number {
	const match = DAY_KEY.exec(key);
	if (!match) throw new Error(`Not a day key: ${key}`);
	return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / MS_PER_DAY);
}

export function fromDayNumber(n: number): string {
	const date = new Date(n * MS_PER_DAY);
	return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(key: string, days: number): string {
	return fromDayNumber(dayNumber(key) + days);
}

/** a minus b, in days. */
export function diffDays(a: string, b: string): number {
	return dayNumber(a) - dayNumber(b);
}

/** Position of a day in its week, 0 being the first day of the week. */
export function weekdayIndex(key: string, weekStart: WeekStart): number {
	const sundayBased = new Date(dayNumber(key) * MS_PER_DAY).getUTCDay(); // 0 = Sunday
	return weekStart === 'sunday' ? sundayBased : (sundayBased + 6) % 7;
}

export function startOfWeek(key: string, weekStart: WeekStart): string {
	return addDays(key, -weekdayIndex(key, weekStart));
}

/** "2026-10" from "2026-10-22". */
export function monthOf(key: string): string {
	return key.slice(0, 7);
}

export function daysInMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Move a day key back by whole months, clamping the day (31 March minus one month is 28 or 29 February). */
export function subtractMonths(key: string, months: number): string {
	const match = DAY_KEY.exec(key);
	if (!match) throw new Error(`Not a day key: ${key}`);
	const total = Number(match[1]) * 12 + (Number(match[2]) - 1) - months;
	const year = Math.floor(total / 12);
	const month = (total % 12) + 1;
	const day = Math.min(Number(match[3]), daysInMonth(year, month));
	return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** First day of the heatmap range: the day after the same date `months` months ago, so 12 months is a full year. */
export function rangeStart(todayKey: string, months: number): string {
	return addDays(subtractMonths(todayKey, months), 1);
}

/** "2026-10" style months from one to another, inclusive. */
export function monthsBetween(fromMonth: string, toMonth: string): string[] {
	const out: string[] = [];
	let [y, m] = [Number(fromMonth.slice(0, 4)), Number(fromMonth.slice(5, 7))];
	const [endY, endM] = [Number(toMonth.slice(0, 4)), Number(toMonth.slice(5, 7))];
	while (y < endY || (y === endY && m <= endM)) {
		out.push(`${pad(y, 4)}-${pad(m)}`);
		m += 1;
		if (m > 12) {
			m = 1;
			y += 1;
		}
	}
	return out;
}

/** Move a day key forward by whole months, clamping the day (31 January plus one month is 28 or 29 February). */
export function addMonths(key: string, months: number): string {
	return subtractMonths(key, -months);
}
