import type { Level } from '../types';
import type { Grade } from './types';

export interface GradeInput {
	/** 0 to 1, correct keystrokes over all keystrokes for the chunk. */
	accuracy: number;
	/** Null at levels 1 and 2, where the prompt is visible. */
	recallScore: number | null;
	level: Level;
}

/**
 * Accuracy below 80% (or a recall score below 0.5) is Again; 80% up to 92% Hard; 92% to 98% Good;
 * above 98% Easy. Levels 1 and 2 show the prompt, so they cap at Good: copying proves less than recalling.
 */
export function gradeChunk(input: GradeInput): Grade {
	if (input.recallScore !== null && input.recallScore < 0.5) return 'again';
	if (input.accuracy < 0.8) return 'again';
	if (input.accuracy < 0.92) return 'hard';
	if (input.accuracy <= 0.98) return 'good';
	return input.level >= 3 ? 'easy' : 'good';
}
