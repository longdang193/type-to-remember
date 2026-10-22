import { describe, expect, it } from 'vitest';
import { addDays } from './calendar';
import { currentStreak, longestStreak } from './streak';

const TODAY = '2026-10-22';
/** Day keys counted back from today: days(0, 1, 2) is today, yesterday, the day before. */
const days = (...back: number[]): Set<string> => new Set(back.map((n) => addDays(TODAY, -n)));

describe('currentStreak', () => {
	it('is 0 with no practice', () => {
		expect(currentStreak(new Set(), TODAY, false)).toEqual({ length: 0, forgiven: [] });
	});

	it('counts consecutive days ending today', () => {
		expect(currentStreak(days(0, 1, 2, 3), TODAY, false).length).toBe(4);
	});

	it('is not broken when today has not been practised yet', () => {
		expect(currentStreak(days(1, 2, 3), TODAY, false).length).toBe(3);
	});

	it('is broken once a whole day has passed with no practice', () => {
		expect(currentStreak(days(2, 3, 4), TODAY, false).length).toBe(0);
	});

	it('stops at a gap when the freeze is off', () => {
		expect(currentStreak(days(0, 1, 3, 4, 5), TODAY, false).length).toBe(2);
	});

	it('forgives a single missed day when the freeze is on', () => {
		const result = currentStreak(days(0, 1, 3, 4, 5), TODAY, true);
		expect(result.length).toBe(5);
		expect(result.forgiven).toEqual([addDays(TODAY, -2)]);
	});

	it('never forgives two missed days in a row', () => {
		expect(currentStreak(days(0, 1, 4, 5), TODAY, true).length).toBe(2);
	});

	it('forgives only one missed day per rolling week', () => {
		// Missed 2 and 5 days back: only 3 days apart, so the second is not forgiven.
		const result = currentStreak(days(0, 1, 3, 4, 6, 7), TODAY, true);
		expect(result.length).toBe(4);
		expect(result.forgiven).toHaveLength(1);
	});

	it('allows another forgiven day once a week has passed', () => {
		// Missed 2 and 9 days back: seven days apart.
		const result = currentStreak(days(0, 1, 3, 4, 5, 6, 7, 8, 10), TODAY, true);
		expect(result.forgiven).toHaveLength(2);
		expect(result.length).toBe(9);
	});

	it('forgives yesterday while today is still pending', () => {
		const result = currentStreak(days(2, 3), TODAY, true);
		expect(result.length).toBe(2);
		expect(result.forgiven).toEqual([addDays(TODAY, -1)]);
	});

	it('does not invent a streak from nothing', () => {
		expect(currentStreak(days(5), TODAY, true).length).toBe(0);
	});

	it('runs across month and year ends', () => {
		const practised = new Set(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
		expect(currentStreak(practised, '2027-01-02', false).length).toBe(4);
		const months = new Set(['2026-10-30', '2026-10-31', '2026-11-01']);
		expect(currentStreak(months, '2026-11-01', false).length).toBe(3);
	});
});

describe('longestStreak', () => {
	it('is 0 for no practice', () => {
		expect(longestStreak(new Set(), false)).toBe(0);
	});
	it('finds the longest run in history', () => {
		const practised = new Set(['2026-01-01', '2026-01-02', '2026-02-10', '2026-02-11', '2026-02-12', '2026-02-13', '2026-03-01']);
		expect(longestStreak(practised, false)).toBe(4);
	});
	it('can be longer than the current streak', () => {
		expect(longestStreak(days(0, 5, 6, 7, 8, 9), false)).toBe(5);
		expect(currentStreak(days(0, 5, 6, 7, 8, 9), TODAY, false).length).toBe(1);
	});
	it('bridges a single missed day when the freeze is on', () => {
		const practised = new Set(['2026-05-01', '2026-05-02', '2026-05-04', '2026-05-05']);
		expect(longestStreak(practised, false)).toBe(2);
		expect(longestStreak(practised, true)).toBe(4);
	});
});
