import type { SessionSummary } from '../types';
import type { KeyStat } from './types';

/** A key with enough strokes across sessions to say something about it. */
export const MIN_TOTAL_STROKES = 10;

export interface KeyRank extends KeyStat {
	/** errors / strokes, 0 to 1. */
	errorRate: number;
}

/**
 * Combine the weakest-keys lists of many sessions. Strokes and errors add up; the speed is averaged
 * with each session weighted by its strokes. Only keys that appeared in some session's list are known.
 */
export function combineKeys(sessions: readonly SessionSummary[]): KeyRank[] {
	const sums = new Map<string, { strokes: number; errors: number; msWeighted: number; timedStrokes: number }>();
	for (const session of sessions) {
		for (const k of session.weakKeys ?? []) {
			const s = sums.get(k.key) ?? { strokes: 0, errors: 0, msWeighted: 0, timedStrokes: 0 };
			s.strokes += k.strokes;
			s.errors += k.errors;
			if (k.avgMs > 0) {
				s.msWeighted += k.avgMs * k.strokes;
				s.timedStrokes += k.strokes;
			}
			sums.set(k.key, s);
		}
	}
	const out: KeyRank[] = [];
	for (const [key, s] of sums) {
		if (s.strokes < MIN_TOTAL_STROKES) continue;
		out.push({ key, strokes: s.strokes, errors: s.errors, avgMs: s.timedStrokes > 0 ? Math.round(s.msWeighted / s.timedStrokes) : 0, errorRate: s.errors / s.strokes });
	}
	return out.sort((a, b) => b.errorRate - a.errorRate || b.avgMs - a.avgMs || a.key.localeCompare(b.key));
}

/**
 * How weak each key is, 0 (fine) to 1 (the weakest), for a keyboard heat view: mostly how often it
 * was wrong, partly how slow it was, each measured against the worst key.
 */
export function keyHeat(ranks: readonly KeyRank[]): Map<string, number> {
	const maxError = Math.max(0, ...ranks.map((r) => r.errorRate));
	const maxMs = Math.max(0, ...ranks.map((r) => r.avgMs));
	const heat = new Map<string, number>();
	for (const r of ranks) {
		const e = maxError > 0 ? r.errorRate / maxError : 0;
		const s = maxMs > 0 ? r.avgMs / maxMs : 0;
		heat.set(r.key, Math.min(1, 0.7 * e + 0.3 * s));
	}
	return heat;
}

/** The keys worth drilling, with a weight each (heavier means weaker), weakest first. */
export function drillKeys(ranks: readonly KeyRank[], limit = 6): { key: string; weight: number }[] {
	const heat = keyHeat(ranks);
	return ranks
		.map((r) => ({ key: r.key, weight: heat.get(r.key) ?? 0 }))
		.filter((k) => k.weight > 0)
		.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key))
		.slice(0, limit);
}
