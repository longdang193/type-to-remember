import { addDays, diffDays } from '../stats/calendar';
import type { ChunkState, Grade, Scheduler } from './types';

const START_EASE = 2.5;
const MIN_EASE = 1.3;
const HARD_FACTOR = 1.2;
const EASY_BONUS = 1.3;

const clampEase = (ease: number): number => Math.max(MIN_EASE, Math.round(ease * 100) / 100);

/**
 * A simple SM-2 style scheduler. Successful reviews climb 1 day, 3 days, then interval times ease;
 * Hard grows slowly and lowers ease; Easy grows faster and raises it; Again goes back to a day.
 */
export const sm2: Scheduler = {
	review(state: ChunkState | null, grade: Grade, day: string): ChunkState {
		const prev = state ?? { ease: START_EASE, intervalDays: 0, dueDay: day, lastDay: day, lapses: 0, streak: 0, reps: 0 };
		let { ease, intervalDays, lapses, streak, reps } = prev;
		switch (grade) {
			case 'again':
				if (state) lapses += 1;
				ease = clampEase(ease - 0.2);
				intervalDays = 1;
				streak = 0;
				reps = 0;
				break;
			case 'hard':
				ease = clampEase(ease - 0.15);
				intervalDays = Math.max(1, Math.round(prev.intervalDays * HARD_FACTOR));
				streak = 0;
				reps += 1;
				break;
			case 'good':
				intervalDays = reps === 0 ? 1 : reps === 1 ? 3 : Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * ease));
				streak += 1;
				reps += 1;
				break;
			case 'easy':
				ease = clampEase(ease + 0.15);
				intervalDays = reps === 0 ? 3 : Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * ease * EASY_BONUS));
				streak += 1;
				reps += 1;
				break;
		}
		return { ease, intervalDays, dueDay: addDays(day, intervalDays), lastDay: day, lapses, streak, reps };
	},

	/** 90% right at the due date, falling (or rising to 100%) from there: 0.9 to the power of days over interval. */
	retrievability(state: ChunkState, day: string): number {
		const elapsed = diffDays(day, state.lastDay);
		if (elapsed <= 0) return 1;
		return Math.pow(0.9, elapsed / Math.max(1, state.intervalDays));
	},
};
