import { setIcon } from 'obsidian';
import type { QueueNote } from '../core/queue/types';
import { count } from '../core/stats/format';
import type { QueueService } from '../obsidian/queue-service';
import type { SettingsStore } from '../storage/settings-store';
import type { App } from 'obsidian';
import { labelBy } from './a11y';
import { QueueTable } from './queue-table';
import type { QueueView } from '../core/queue/table';

export interface QueueServices {
	queue: QueueService;
	/** Practise a whole note. */
	practise(path: string): void;
	noteExists(path: string): boolean;
	app: App;
	settings: SettingsStore;
	openNote(path: string): boolean;
}

const STATE_LABEL: Record<QueueNote['state'], string> = { waiting: 'To do', scheduled: 'Scheduled', resting: 'Resting', done: 'Done' };

/** The "Queue" section of the home page: notes you put in the queue, in the order to practise them. */
export class QueueSection {
	private readonly disposers: (() => void)[] = [];
	private built = false;
	private body: HTMLElement | null = null;
	private table: QueueTable | null = null;
	private tableHost: HTMLElement | null = null;
	/** The view settings as last drawn, so the table's own saves do not redraw it. */
	private shownView = '';
	private token = 0;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: QueueServices,
	) {}

	show(): void {
		if (!this.built) {
			this.built = true;
			this.body = this.host.createDiv({ cls: 'ttr-queue' });
			this.disposers.push(
				this.services.queue.onChange(() => this.render(false)),
				this.services.settings.subscribe((s) => {
					if (JSON.stringify(s.queueView) !== this.shownView) this.render(true);
				}),
			);
		}
		this.services.queue.schedule(0);
		this.render(true);
	}

	destroy(): void {
		for (const dispose of this.disposers) dispose();
		this.disposers.length = 0;
		this.table?.destroy();
	}

	private saveView(view: QueueView): void {
		this.shownView = JSON.stringify(view);
		this.services.settings.update({ queueView: view }).catch((error: unknown) => console.error('[type-to-remember] could not save the queue view', error));
	}

	/** `rebuild` draws everything again; otherwise a table already on screen just gets fresh rows. */
	private render(rebuild = true): void {
		const body = this.body;
		if (!body) return;
		const wanted = this.services.settings.get().queueView;
		if (!rebuild && wanted.mode === 'table' && this.table && this.tableHost?.isConnected && this.services.queue.queue.length > 0) {
			const table = this.table;
			const token = ++this.token;
			void this.services.queue.details().then((details) => {
				if (token === this.token) table.refresh(this.services.queue.queue, details);
			});
			return;
		}
		this.table?.destroy();
		this.table = null;
		this.tableHost = null;
		body.empty();
		const { queue } = this.services;
		const notes = queue.queue;
		const view = this.services.settings.get().queueView;
		this.shownView = JSON.stringify(view);
		const next = queue.next();
		if (notes.length > 0) this.renderBar(body, view, notes, next);
		if (notes.length > 0 && view.mode === 'table') {
			const host = body.createDiv({ cls: 'ttr-queue-table' });
			this.tableHost = host;
			const token = ++this.token;
			void queue.details().then((details) => {
				if (token !== this.token || !host.isConnected) return;
				this.table = new QueueTable(
					{ app: this.services.app, queue, practise: (path) => this.services.practise(path), openNote: (path) => this.services.openNote(path), saveView: (v) => this.saveView(v) },
					view,
				);
				this.table.render(host, queue.queue, details, view);
			});
			return;
		}
		if (notes.length === 0) {
			const box = body.createDiv({ cls: 'ttr-message' });
			box.createEl('h4', { text: 'Your queue is empty' });
			box.createEl('p', { text: 'Put queue: true in a note’s properties, or use the button in the note panel. Add queue_repeat: weekly to bring a finished note back.' });
			return;
		}

		const list = body.createDiv({ cls: 'ttr-queue-list' });
		for (const note of notes) this.renderRow(list, note);
	}

	/** The top bar: a one-line summary on the left; the List/Table switch and the main action on the right. */
	private renderBar(body: HTMLElement, view: QueueView, notes: readonly QueueNote[], next: QueueNote | null): void {
		const bar = body.createDiv({ cls: 'ttr-queue-bar' });
		const waiting = notes.filter((n) => n.state === 'waiting').length;
		const parts = [`${waiting} to do`];
		const later = notes.filter((n) => n.state === 'scheduled' || n.state === 'resting').length;
		if (later > 0) parts.push(`${later} later`);
		if (view.mode === 'list' && next) parts.push(`next: ${baseName(next.path)}`);
		bar.createDiv({ cls: 'ttr-queue-summary', text: parts.join(' \u00b7 ') });

		const right = bar.createDiv({ cls: 'ttr-queue-bar-right' });
		const switcher = right.createDiv({ cls: 'ttr-segmented', attr: { role: 'group' } });
		labelBy(switcher, switcher.createSpan({ cls: 'ttr-sr-only', text: 'View' }));
		for (const mode of ['list', 'table'] as const) {
			const on = view.mode === mode;
			const button = switcher.createEl('button', { cls: on ? 'ttr-seg is-active' : 'ttr-seg', text: mode === 'list' ? 'List' : 'Table', attr: { 'aria-pressed': String(on) } });
			button.addEventListener('click', () => {
				this.saveView({ ...view, mode });
				this.render(true);
			});
		}
		if (view.mode === 'list') {
			const start = right.createEl('button', { cls: 'mod-cta', text: 'Practise next' });
			start.disabled = !next;
			start.addEventListener('click', () => next && this.services.practise(next.path));
		}
	}

	private renderRow(list: HTMLElement, note: QueueNote): void {
		const row = list.createDiv({ cls: `ttr-queue-row tree-item-self${note.state === 'waiting' ? '' : ' is-muted'}` });
		const label = row.createDiv({ cls: 'tree-item-inner ttr-tree-label', text: baseName(note.path), attr: { title: note.path } });
		if (!this.services.noteExists(note.path)) label.addClass('ttr-missing');
		// A plain "to do" needs no badge; only the states worth noticing get one.
		if (note.state !== 'waiting' || note.overdue) row.createSpan({ cls: 'ttr-badge', text: note.overdue ? 'Overdue' : STATE_LABEL[note.state] });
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
