import type { Level } from '../types';
import { GRADE_ORDER } from './types';
import type { Grade } from './types';
import type { ReviewEntry } from './replay';

/** The worst grade among a set of reviews. */
export function worstGrade(grades: readonly Grade[]): Grade | null {
	let worst: Grade | null = null;
	for (const g of grades) if (worst === null || GRADE_ORDER.indexOf(g) < GRADE_ORDER.indexOf(worst)) worst = g;
	return worst;
}

/** How each recent session of a note went at a level: the worst grade of its chunks, oldest first. */
export function noteSessionGrades(reviews: readonly ReviewEntry[], path: string, level: number): Grade[] {
	const bySession = new Map<string, Grade[]>();
	for (const r of reviews) {
		if (r.notePath !== path || r.level !== level) continue;
		const list = bySession.get(r.sessionId) ?? [];
		list.push(r.grade);
		bySession.set(r.sessionId, list);
	}
	const firstSeen = new Map<string, number>();
	for (const r of reviews) if (r.notePath === path && r.level === level && !firstSeen.has(r.sessionId)) firstSeen.set(r.sessionId, r.endedMs);
	return [...bySession.entries()]
		.sort((a, b) => (firstSeen.get(a[0]) ?? 0) - (firstSeen.get(b[0]) ?? 0))
		.map(([, grades]) => worstGrade(grades))
		.filter((g): g is Grade => g !== null);
}

export interface LevelSuggestion {
	level: Level;
	reason: string;
}

/** The highest level line-by-line mode offers. */
export const MAX_LINE_LEVEL: Level = 3;

/**
 * After two Good or Easy sessions in a row at a level, suggest the next level up; after an Again,
 * suggest one down. A suggestion only; the user decides.
 */
export function suggestLevel(current: Level, recent: readonly Grade[]): LevelSuggestion | null {
	const last = recent[recent.length - 1];
	if (last === undefined) return null;
	if (last === 'again' && current > 1) return { level: (current - 1) as Level, reason: 'That session was hard. Try the level below.' };
	const two = recent.slice(-2);
	if (two.length === 2 && two.every((g) => g === 'good' || g === 'easy') && current < MAX_LINE_LEVEL) {
		return { level: (current + 1) as Level, reason: 'Two good sessions in a row. Ready for the next level?' };
	}
	return null;
}
