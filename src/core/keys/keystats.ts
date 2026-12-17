import type { KeyStat, KeyTally } from './types';

/** A gap longer than this is a pause, not typing speed. */
export const MAX_GAP_MS = 3000;
/** A key needs at least this many strokes in a session before it can be called weak. */
export const MIN_STROKES = 3;
const MAX_ERROR_KEYS = 6;
/** A key counts as slow when it is this much slower than the middle key of the session. */
const SLOW_FACTOR = 1.25;

interface Tally {
	strokes: number;
	errors: number;
	timed: number;
	totalMs: number;
}

export interface KeyRecorder {
	/** One keystroke: the character that was needed, whether it was right, and when (ms). */
	record(expected: string, correct: boolean, atMs: number): void;
	/** The weakest keys of the session: the most often wrong, then the slowest. Never more than `limit`. */
	toWeakKeys(limit?: number): KeyStat[];
	/** Exact aggregate state for checkpointing. The previous key timestamp is intentionally omitted. */
	snapshot(): KeyTally[];
}

/** The key a character stands for: lower case, and never white space. */
export function keyOf(ch: string): string | null {
	if (ch === '' || /\s/.test(ch)) return null;
	return ch.toLowerCase();
}

/**
 * Collects per-key counts and timings during a session, in memory. Only a small summary of the
 * weakest keys is kept in the session; the keystrokes themselves are never stored.
 */
export function createKeyRecorder(initial: readonly KeyTally[] = []): KeyRecorder {
	const tallies = new Map<string, Tally>();
	for (const item of initial) {
		if (item.key !== '' && item.strokes >= 0 && item.errors >= 0 && item.timedStrokes >= 0 && item.totalMilliseconds >= 0) {
			tallies.set(item.key, {
				strokes: item.strokes,
				errors: item.errors,
				timed: item.timedStrokes,
				totalMs: item.totalMilliseconds,
			});
		}
	}
	let previous: number | null = null;

	return {
		record(expected, correct, atMs): void {
			const gap = previous === null ? null : atMs - previous;
			previous = atMs;
			const key = keyOf(expected);
			if (key === null) return;
			const tally = tallies.get(key) ?? { strokes: 0, errors: 0, timed: 0, totalMs: 0 };
			tally.strokes += 1;
			if (!correct) tally.errors += 1;
			if (gap !== null && gap >= 0 && gap <= MAX_GAP_MS) {
				tally.timed += 1;
				tally.totalMs += gap;
			}
			tallies.set(key, tally);
		},

		toWeakKeys(limit = 10): KeyStat[] {
			const stats: KeyStat[] = [];
			for (const [key, t] of tallies) {
				if (t.strokes < MIN_STROKES) continue;
				stats.push({ key, strokes: t.strokes, errors: t.errors, avgMs: t.timed > 0 ? Math.round(t.totalMs / t.timed) : 0 });
			}
			const byErrors = stats
				.filter((s) => s.errors > 0)
				.sort((a, b) => b.errors / b.strokes - a.errors / a.strokes || b.errors - a.errors || a.key.localeCompare(b.key))
				.slice(0, Math.min(MAX_ERROR_KEYS, limit));
			const chosen = new Set(byErrors.map((s) => s.key));
			const timed = stats.filter((s) => s.avgMs > 0).map((s) => s.avgMs).sort((a, b) => a - b);
			const median = timed.length > 0 ? (timed[Math.floor((timed.length - 1) / 2)] ?? 0) : 0;
			const bySpeed = stats
				.filter((s) => !chosen.has(s.key) && s.avgMs > median * SLOW_FACTOR)
				.sort((a, b) => b.avgMs - a.avgMs || a.key.localeCompare(b.key))
				.slice(0, Math.max(0, limit - byErrors.length));
			return [...byErrors, ...bySpeed];
		},

		snapshot(): KeyTally[] {
			return [...tallies.entries()].map(([key, tally]) => ({
				key,
				strokes: tally.strokes,
				errors: tally.errors,
				timedStrokes: tally.timed,
				totalMilliseconds: tally.totalMs,
			}));
		},
	};
}
