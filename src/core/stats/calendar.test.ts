import { describe, expect, it } from 'vitest';
import {
	addDays,
	dayNumber,
	daysInMonth,
	diffDays,
	fromDayNumber,
	isDayKey,
	monthOf,
	monthsBetween,
	rangeStart,
	startOfWeek,
	subtractMonths,
	weekdayIndex,
} from './calendar';

describe('day keys', () => {
	it('validates real dates only', () => {
		expect(isDayKey('2026-10-22')).toBe(true);
		expect(isDayKey('2024-02-29')).toBe(true);
		expect(isDayKey('2026-02-29')).toBe(false);
		expect(isDayKey('2026-13-01')).toBe(false);
		expect(isDayKey('26-10-22')).toBe(false);
	});
	it('round-trips through day numbers', () => {
		expect(fromDayNumber(dayNumber('2026-10-22'))).toBe('2026-10-22');
		expect(dayNumber('1970-01-01')).toBe(0);
	});
	it('rejects a malformed key', () => {
		expect(() => dayNumber('nope')).toThrow();
	});
});

describe('addDays / diffDays', () => {
	it('crosses month, year and leap-day boundaries', () => {
		expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
		expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
		expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
	});
	it('counts days between', () => {
		expect(diffDays('2026-11-01', '2026-10-31')).toBe(1);
		expect(diffDays('2026-10-22', '2026-10-15')).toBe(7);
		expect(diffDays('2026-10-15', '2026-10-22')).toBe(-7);
	});
	it('is unaffected by daylight saving changes', () => {
		expect(diffDays('2026-03-30', '2026-03-28')).toBe(2);
		expect(diffDays('2026-11-02', '2026-10-30')).toBe(3);
	});
});

describe('weeks', () => {
	// 2026-10-22 is a Thursday.
	it('numbers weekdays from the chosen first day', () => {
		expect(weekdayIndex('2026-10-22', 'monday')).toBe(3);
		expect(weekdayIndex('2026-10-22', 'sunday')).toBe(4);
		expect(weekdayIndex('2026-10-25', 'monday')).toBe(6); // Sunday is last in a Monday week
		expect(weekdayIndex('2026-10-25', 'sunday')).toBe(0);
	});
	it('finds the start of a week for both conventions', () => {
		expect(startOfWeek('2026-10-22', 'monday')).toBe('2026-10-19');
		expect(startOfWeek('2026-10-22', 'sunday')).toBe('2026-10-18');
		expect(startOfWeek('2026-10-19', 'monday')).toBe('2026-10-19');
		expect(startOfWeek('2026-01-01', 'monday')).toBe('2025-12-29');
	});
});

describe('months', () => {
	it('knows month lengths, including leap years', () => {
		expect(daysInMonth(2026, 2)).toBe(28);
		expect(daysInMonth(2024, 2)).toBe(29);
		expect(daysInMonth(2026, 10)).toBe(31);
	});
	it('subtracts months, clamping the day', () => {
		expect(subtractMonths('2026-03-31', 1)).toBe('2026-02-28');
		expect(subtractMonths('2024-03-31', 1)).toBe('2024-02-29');
		expect(subtractMonths('2026-01-15', 2)).toBe('2025-11-15');
		expect(subtractMonths('2026-10-22', 12)).toBe('2025-10-22');
	});
	it('starts a 12-month range the day after the same date a year ago', () => {
		expect(rangeStart('2026-10-22', 12)).toBe('2025-10-23');
		expect(rangeStart('2026-10-22', 3)).toBe('2026-07-23');
	});
	it('lists months inclusively across a year end', () => {
		expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
		expect(monthsBetween('2026-10', '2026-10')).toEqual(['2026-10']);
		expect(monthsBetween('2026-11', '2026-10')).toEqual([]);
	});
	it('extracts the month of a day key', () => {
		expect(monthOf('2026-10-22')).toBe('2026-10');
	});
});
