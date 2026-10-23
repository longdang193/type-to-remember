import type { QueueNote } from './types';

export interface QueueSummary {
	/** Notes waiting to be practised now (overdue ones included). */
	todo: number;
	/** Waiting notes whose fixed date has passed. */
	overdue: number;
	/** Notes waiting for a fixed date, or resting until their repeat comes round. */
	later: number;
	/** The earliest note that is not due yet, with its day (YYYY-MM-DD); null when none. */
	upcoming: { path: string; day: string } | null;
}

/** What the home page's queue card says. Pure: the notes already carry their states. */
export function summariseQueue(notes: readonly QueueNote[]): QueueSummary {
	let todo = 0;
	let overdue = 0;
	let later = 0;
	let upcoming: QueueSummary['upcoming'] = null;
	for (const note of notes) {
		if (note.state === 'waiting') {
			todo++;
			if (note.overdue) overdue++;
		} else if (note.state === 'scheduled' || note.state === 'resting') {
			later++;
			if (note.dueDay !== null && (upcoming === null || note.dueDay < upcoming.day)) upcoming = { path: note.path, day: note.dueDay };
		}
	}
	return { todo, overdue, later, upcoming };
}

/** "15 Nov" for a YYYY-MM-DD day, in English whatever the locale, so the card reads the same everywhere. */
export function shortDay(day: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
	if (!m) return day;
	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	const month = months[Number(m[2]) - 1];
	return month === undefined ? day : `${Number(m[3])} ${month}`;
}
