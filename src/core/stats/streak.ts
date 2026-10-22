import { addDays, diffDays } from './calendar';

export interface StreakResult {
	/** Days practised in the streak. Forgiven days do not count. */
	length: number;
	/** Missed days the freeze forgave. */
	forgiven: string[];
}

/** A forgiven day must be at least this many days after the previous forgiven one: one per rolling week. */
const FREEZE_SPACING_DAYS = 7;

/**
 * Walk back from `startKey` counting practised days. A single missed day is forgiven when the freeze
 * is on, the day before it was practised, and no other day was forgiven within the last week. Two
 * missed days in a row always end the streak.
 */
function walkBack(practised: ReadonlySet<string>, startKey: string, freeze: boolean): StreakResult {
	let length = 0;
	const forgiven: string[] = [];
	let key = startKey;
	for (;;) {
		if (practised.has(key)) {
			length += 1;
			key = addDays(key, -1);
			continue;
		}
		const earlier = addDays(key, -1);
		const lastForgiven = forgiven[forgiven.length - 1];
		const spacedOut = lastForgiven === undefined || diffDays(lastForgiven, key) >= FREEZE_SPACING_DAYS;
		if (freeze && practised.has(earlier) && spacedOut) {
			forgiven.push(key);
			key = earlier;
			continue;
		}
		return { length, forgiven };
	}
}

/**
 * The streak that is alive today. If today has not been practised yet the streak is not broken: it
 * is counted back from yesterday, so it only ends once a whole day has passed.
 */
export function currentStreak(practised: ReadonlySet<string>, todayKey: string, freeze: boolean): StreakResult {
	if (practised.has(todayKey)) return walkBack(practised, todayKey, freeze);
	return walkBack(practised, addDays(todayKey, -1), freeze);
}

/** The longest streak in the whole history, using the same rules. */
export function longestStreak(practised: ReadonlySet<string>, freeze: boolean): number {
	let best = 0;
	for (const day of practised) {
		const { length } = walkBack(practised, day, freeze);
		if (length > best) best = length;
	}
	return best;
}
