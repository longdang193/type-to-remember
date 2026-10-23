import { shortDay, summariseQueue } from '../core/queue/summary';
import type { QueueService } from '../obsidian/queue-service';

export interface QueueCardServices {
	queue: QueueService;
	/** Practise the first note waiting in the queue. */
	practiseNext(): void;
	/** Show the Queue tab. */
	openQueue(): void;
}

const baseName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '');

/** The "Queue" card on the Overview, beside "Due today": what is waiting, what is overdue and what comes next. */
export class QueueCard {
	private readonly dispose: () => void;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: QueueCardServices,
	) {
		this.dispose = services.queue.onChange(() => this.render());
	}

	destroy(): void {
		this.dispose();
	}

	/** Ask for fresh queue data; the card redraws when it arrives. */
	refresh(): void {
		this.services.queue.schedule(0);
		this.render();
	}

	render(): void {
		const host = this.host;
		host.empty();
		const notes = this.services.queue.queue;
		// No queue, no card: the Overview stays as it was for people who do not use it.
		if (notes.length === 0) return;
		const summary = summariseQueue(notes);

		const card = host.createDiv({ cls: 'ttr-due-card ttr-queue-card' });
		const head = card.createDiv({ cls: 'ttr-due-head' });
		const text = head.createDiv();
		text.createDiv({ cls: 'ttr-hint ttr-card-label', text: 'Queue' });
		text.createDiv({ cls: 'ttr-due-count', text: String(summary.todo) });
		text.createDiv({ cls: 'ttr-hint', text: summary.todo === 0 ? 'Nothing waiting' : summary.todo === 1 ? 'note to do' : 'notes to do' });
		if (summary.overdue > 0) text.createDiv({ cls: 'ttr-queue-overdue', text: `${summary.overdue} overdue` });

		const actions = head.createDiv({ cls: 'ttr-topbar-right' });
		const view = actions.createEl('button', { text: 'Open queue' });
		view.addEventListener('click', () => this.services.openQueue());
		const next = this.services.queue.next();
		const go = actions.createEl('button', { cls: 'mod-cta', text: 'Practise next' });
		go.disabled = next === null;
		go.addEventListener('click', () => this.services.practiseNext());

		if (next) card.createDiv({ cls: 'ttr-hint', text: `Next: ${baseName(next.path)}` });
		if (summary.upcoming) card.createDiv({ cls: 'ttr-hint', text: `Coming up: ${baseName(summary.upcoming.path)} on ${shortDay(summary.upcoming.day)}` });
	}
}
