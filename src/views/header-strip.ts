export interface HeaderStats {
	currentStreak: number;
	longestStreak: number;
	forgivenDays: number;
	minutesThisWeek: number;
	practisedToday: boolean;
}

function plural(n: number, word: string): string {
	return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Streak (with longest) and minutes this week. "Due today" arrives with the scheduler. */
export function renderHeaderStrip(host: HTMLElement, stats: HeaderStats, minutesText: string): void {
	host.empty();
	const strip = host.createDiv({ cls: 'ttr-strip' });
	const tile = (value: string, label: string, note?: string): void => {
		const cell = strip.createDiv({ cls: 'ttr-cell' });
		cell.createDiv({ cls: 'ttr-cell-value', text: value });
		cell.createDiv({ cls: 'ttr-cell-label', text: label });
		if (note) cell.createDiv({ cls: 'ttr-cell-note', text: note });
	};
	const keepAlive = stats.currentStreak > 0 && !stats.practisedToday ? 'Practise today to keep it going' : undefined;
	const forgiven = stats.forgivenDays > 0 ? `${plural(stats.forgivenDays, 'missed day')} forgiven` : undefined;
	tile(plural(stats.currentStreak, 'day'), 'Current streak', keepAlive ?? forgiven);
	tile(plural(stats.longestStreak, 'day'), 'Longest streak');
	tile(minutesText, 'This week');
}
