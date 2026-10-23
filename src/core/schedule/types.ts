export type Grade = 'again' | 'hard' | 'good' | 'easy';

/** What the scheduler remembers about one chunk. Always derived by replaying sessions, never stored. */
export interface ChunkState {
	ease: number;
	/** Days until the next review, as set at the last review. */
	intervalDays: number;
	/** Local day (YYYY-MM-DD) the chunk is next due. */
	dueDay: string;
	/** Local day of the last counted review. */
	lastDay: string;
	lapses: number;
	/** Good or better reviews in a row. */
	streak: number;
	/** Successful reviews since the last lapse (drives the first steps of the ladder). */
	reps: number;
}

/** A chunk's state with where it lives. */
export interface ChunkRecord extends ChunkState {
	chunkId: string;
	notePath: string;
}

/** The scheduler can be swapped (SM-2 style now, something like FSRS later) without touching callers. */
export interface Scheduler {
	/** Apply a review on `day`. `state` is null for a chunk never reviewed. */
	review(state: ChunkState | null, grade: Grade, day: string): ChunkState;
	/** Chance of recalling the chunk on `day`, 0 to 1. */
	retrievability(state: ChunkState, day: string): number;
}

export const GRADE_ORDER: readonly Grade[] = ['again', 'hard', 'good', 'easy'];
