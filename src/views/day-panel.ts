import { describeSession, formatDayLong, noteName } from '../core/stats/format';
import type { SessionSummary } from '../core/types';

export interface DayPanelContext {
	/** Open a note by path; false if it no longer exists. */
	openNote(path: string): boolean;
	noteExists(path: string): boolean;
}

/** The sessions logged on one day. Non-qualifying sessions are listed too, and marked. */
export function renderDayPanel(
	host: HTMLElement,
	dayKey: string | null,
	sessions: readonly SessionSummary[],
	ctx: DayPanelContext,
): void {
	host.empty();
	const panel = host.createDiv({ cls: 'ttr-day-panel' });
	if (dayKey === null) {
		panel.createDiv({ cls: 'ttr-hint', text: 'Select a day to see its sessions.' });
		return;
	}
	panel.createEl('h4', { text: formatDayLong(dayKey) });
	if (sessions.length === 0) {
		panel.createDiv({ cls: 'ttr-hint', text: 'No sessions on this day.' });
		return;
	}
	const list = panel.createEl('ul', { cls: 'ttr-session-list' });
	for (const session of sessions) {
		const item = list.createEl('li', { cls: 'ttr-session' });
		const head = item.createDiv({ cls: 'ttr-session-head' });
		head.createSpan({ text: describeSession(session) });
		if (!session.qualifies) head.createSpan({ cls: 'ttr-badge', text: 'Does not count' });

		const notes = item.createDiv({ cls: 'ttr-session-notes' });
		const paths = [...new Set(session.chunks.map((chunk) => chunk.notePath))];
		for (const path of paths) {
			if (ctx.noteExists(path)) {
				const link = notes.createEl('button', { cls: 'ttr-link', text: noteName(path), attr: { 'aria-label': `Open ${noteName(path)}` } });
				link.addEventListener('click', () => ctx.openNote(path));
			} else {
				notes.createSpan({ cls: 'ttr-missing', text: `${noteName(path)} (missing)`, attr: { title: path } });
			}
		}
	}
}
