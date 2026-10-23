import { addDays, addMonths } from '../stats/calendar';
import type { Repeat } from './types';

/** The day a finished note comes back, or null when it does not repeat. */
export function nextDueDay(repeat: Repeat, finishedDay: string): string | null {
	switch (repeat.kind) {
		case 'days':
			return addDays(finishedDay, repeat.days);
		case 'monthly':
			return addMonths(finishedDay, 1);
		case 'never':
		case 'auto':
			return null;
	}
}
