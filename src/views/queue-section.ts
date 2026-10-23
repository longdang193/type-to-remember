import { setIcon } from 'obsidian';
import type { QueueNote } from '../core/queue/types';
import { count } from '../core/stats/format';
import type { QueueService } from '../obsidian/queue-service';

export interface QueueServices {
	queue: QueueService;
	/** Practise a whole note. */
	practise(path: string): void;
	/** Open the note's file. */
	noteExists(path: string): boolean;
}

const STATE_LABEL: Record<QueueNote['state'], string> = { waiting: 'To do', scheduled: 'Scheduled', resting: 'Resting', done: 'Done' };

/** The "Queue" section of the home page: notes you put in the queue, in the order to practise them. */
export class QueueSection {
	private readonly disposers: (() => void)[] = [];
	private built = false;
	private body: HTMLElement | null = null;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: QueueServices,
	) {}

	show(): void {
		if (!this.built) {
			this.built = true;
			this.body = this.host.createDiv({ cls: 'ttr-queue' });
			this.disposers.push(this.services.queue.onChange(() => this.render()));
		}
		this.services.queue.schedule(0);
		this.render();
	}

	destroy(): void {
		for (const dispose of this.disposers) dispose();
		this.disposers.length = 0;
	}

	private render(): void {
		const body = this.body;
		if (!body) return;
		body.empty();
		const { queue } = this.services;
		const notes = queue.queue;
		if (notes.length === 0) {
			const box = body.createDiv({ cls: 'ttr-message' });
			box.createEl('h4', { text: 'Your queue is empty' });
			box.createEl('p', { text: 'Put queue: true in a note’s properties, or use the button in the note panel. Add queue_repeat: weekly to bring a finished note back.' });
			return;
		}

		const next = queue.next();
		const head = body.createDiv({ cls: 'ttr-queue-head' });
		head.createDiv({
			cls: 'ttr-hint',
			text: next ? `${count(notes.filter((n) => n.state === 'waiting').length, 'note')} to do. Next: ${baseName(next.path)}` : 'Nothing to do right now.',
		});
		const start = head.createEl('button', { cls: 'mod-cta', text: 'Practise next' });
		start.disabled = !next;
		start.addEventListener('click', () => next && this.services.practise(next.path));

		const list = body.createDiv({ cls: 'ttr-queue-list' });
		for (const note of notes) this.renderRow(list, note);
	}

	private renderRow(list: HTMLElement, note: QueueNote): void {
		const row = list.createDiv({ cls: `ttr-queue-row tree-item-self${note.state === 'waiting' ? '' : ' is-muted'}` });
		const label = row.createDiv({ cls: 'tree-item-inner ttr-tree-label', text: baseName(note.path), attr: { title: note.path } });
		if (!this.services.noteExists(note.path)) label.addClass('ttr-missing');
		row.createSpan({ cls: 'ttr-badge', text: note.overdue ? 'Overdue' : STATE_LABEL[note.state] });
		row.createSpan({ cls: 'ttr-tree-detail', text: detail(note) });

		const actions = row.createDiv({ cls: 'ttr-queue-actions' });
		const button = (icon: string, text: string, onClick: () => void): void => {
			const el = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': text } });
			setIcon(el, icon);
			el.addEventListener('click', onClick);
		};
		const file = this.services.queue;
		if (note.state === 'waiting') {
			button('play', 'Practise', () => this.services.practise(note.path));
			button('skip-forward', 'Skip for now', () => void file.skip(note.path));
		} else if (note.state === 'scheduled') {
			button('play', 'Practise early', () => this.services.practise(note.path));
		} else {
			button('rotate-ccw', 'Queue again', () => void file.queueAgain(note.path));
		}
	}
}

const baseName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '');

function detail(note: QueueNote): string {
	if (note.state === 'scheduled') return note.dueDay ? `from ${note.dueDay}` : '';
	if (note.state === 'resting') return note.dueDay ? `back ${note.dueDay}` : '';
	if (note.state === 'done') return note.marked ? 'marked done' : 'finished';
	return note.total > 0 ? `${note.typed} of ${count(note.total, 'chunk')}` : '';
}
