import { setIcon } from 'obsidian';
import { count } from '../core/stats/format';
import type { ScheduleService } from '../obsidian/schedule-service';

export interface DueServices {
	schedule: ScheduleService;
	/** Practise the most overdue chunks across all notes. */
	practiseDue(): void;
	/** Practise the due chunks of one note. */
	practiseNoteDue(path: string): void;
	noteExists(path: string): boolean;
}

const MAX_NOTES = 8;
const baseName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '');

/** The "due today" card and the list of notes with due or weak chunks, at the top of the Overview. */
export class DueSection {
	private token = 0;
	private readonly dispose: () => void;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: DueServices,
	) {
		this.dispose = services.schedule.onChange(() => void this.render());
	}

	destroy(): void {
		this.dispose();
	}

	async render(): Promise<void> {
		const token = ++this.token;
		const view = await this.services.schedule.view();
		if (token !== this.token) return;
		const host = this.host;
		host.empty();

		const card = host.createDiv({ cls: 'ttr-due-card' });
		const head = card.createDiv({ cls: 'ttr-due-head' });
		const text = head.createDiv();
		text.createDiv({ cls: 'ttr-due-count', text: String(view.due.length) });
		const notes = new Set(view.due.map((d) => d.notePath)).size;
		text.createDiv({
			cls: 'ttr-hint',
			text:
				view.due.length === 0
					? view.replay.chunks.size === 0
						? 'Nothing yet. Chunks you type come back here on their review day.'
						: 'Nothing is due today.'
					: `${count(view.due.length, 'chunk')} due in ${count(notes, 'note')}${view.weak.length > 0 ? ` · ${count(view.weak.length, 'weak chunk')}` : ''}`,
		});
		const go = head.createEl('button', { cls: 'mod-cta', text: 'Practise due notes' });
		go.disabled = view.due.length === 0;
		go.addEventListener('click', () => this.services.practiseDue());

		if (view.byNote.length === 0) return;
		card.createEl('h4', { text: 'Due and weak' });
		const list = card.createDiv({ cls: 'ttr-due-list' });
		for (const note of view.byNote.slice(0, MAX_NOTES)) {
			const row = list.createDiv({ cls: 'ttr-due-row tree-item-self' });
			const label = row.createDiv({ cls: 'tree-item-inner ttr-tree-label', text: baseName(note.path), attr: { title: note.path } });
			if (!this.services.noteExists(note.path)) label.addClass('ttr-missing');
			const parts: string[] = [];
			if (note.due > 0) parts.push(`${note.due} due`);
			if (note.weak > 0) parts.push(`${note.weak} weak`);
			row.createSpan({ cls: 'ttr-badge', text: parts.join(' · ') });
			if (note.overdueDays > 0) row.createSpan({ cls: 'ttr-tree-detail', text: `${count(note.overdueDays, 'day')} overdue` });
			const strength = view.strength.get(note.path);
			if (strength) row.createSpan({ cls: 'ttr-tree-detail', text: `strength ${Math.round(strength.strength * 100)}%` });
			if (note.due > 0) {
				const play = row.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Practise due chunks' } });
				setIcon(play, 'play');
				play.addEventListener('click', () => this.services.practiseNoteDue(note.path));
			}
		}
		if (view.byNote.length > MAX_NOTES) card.createDiv({ cls: 'ttr-hint', text: `And ${count(view.byNote.length - MAX_NOTES, 'more note')}.` });
	}
}
