import { ItemView, MarkdownView, setIcon } from 'obsidian';
import type { TFile, WorkspaceLeaf } from 'obsidian';
import { headingTree, startsWithPath } from '../core/picker/headings';
import type { HeadingNode } from '../core/picker/headings';
import { Selection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { noteStatus, practisedChunkIds } from '../core/picker/status';
import { toExtractOptions } from '../core/settings';
import { count, formatMinutes } from '../core/stats/format';
import type { Chunk } from '../core/types';
import type { NoteChunks } from '../obsidian/note-chunks';
import type { QueueService } from '../obsidian/queue-service';
import { isNoteOptedIn } from '../obsidian/opt-in';
import type { AliasLog } from '../storage/alias-log';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';

export const NOTE_PANEL_VIEW_TYPE = 'type-to-remember-note-panel';

/** Typing speed used only to estimate how long a selection will take. */
const ESTIMATE_WPM = 40;
const RELOAD_DELAY_MS = 250;

export interface NotePanelServices {
	noteChunks: NoteChunks;
	history: SessionHistory;
	aliases: AliasLog;
	settings: SettingsStore;
	/** Open the practice tab for this selection. */
	practise(spec: SelectionSpec): void;
	/** Add the opt-in property to a note (an explicit user action). */
	optIn(file: TFile): Promise<void>;
	queue: QueueService;
}

/**
 * Right-sidebar panel for the note you are reading: its headings with checkboxes, a play button on
 * each, and the note's status. It keeps showing the last note when you switch to another kind of tab.
 */
export class NotePanelView extends ItemView {
	private file: TFile | null = null;
	private chunks: Chunk[] = [];
	private readonly selection = new Selection();
	private practised = new Map<string, Set<string>>();
	private optedIn = false;
	private token = 0;
	private reloadTimer: number | null = null;
	private body: HTMLElement | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly services: NotePanelServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return NOTE_PANEL_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Type to remember';
	}

	getIcon(): string {
		return 'keyboard';
	}

	onOpen(): Promise<void> {
		this.contentEl.addClass('ttr-panel', 'ttr-ui');
		this.body = this.contentEl.createDiv({ cls: 'ttr-panel-body' });

		const { workspace, metadataCache, vault } = this.app;
		this.registerEvent(workspace.on('file-open', (file) => this.follow(file)));
		this.registerEvent(
			workspace.on('active-leaf-change', (leaf) => {
				const view = leaf?.view;
				if (view instanceof MarkdownView && view.file) this.follow(view.file);
			}),
		);
		this.registerEvent(
			metadataCache.on('changed', (file) => {
				if (file.path === this.file?.path) this.scheduleReload();
			}),
		);
		this.registerEvent(vault.on('rename', (file) => file.path === this.file?.path && this.render()));
		this.register(this.services.queue.onChange(() => this.render()));
		this.register(this.services.history.onChange(() => void this.loadPractised()));
		this.register(this.services.aliases.onChange(() => void this.loadPractised()));
		this.register(this.services.settings.subscribe(() => this.scheduleReload()));
		this.register(() => {
			if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
		});

		this.follow(workspace.getActiveFile());
		void this.loadPractised();
		return Promise.resolve();
	}

	// ---- data --------------------------------------------------------------------------------

	/** Show this note, if it is a Markdown note. Other kinds of tab leave the panel as it is. */
	private follow(file: TFile | null): void {
		if (!file || file.extension !== 'md') {
			if (!this.file) this.render();
			return;
		}
		if (file.path === this.file?.path) return;
		this.file = file;
		this.selection.clear();
		this.chunks = [];
		this.scheduleReload(0);
	}

	private scheduleReload(delay = RELOAD_DELAY_MS): void {
		if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer);
		this.reloadTimer = window.setTimeout(() => {
			this.reloadTimer = null;
			void this.reload();
		}, delay);
	}

	private async reload(): Promise<void> {
		const file = this.file;
		if (!file) {
			this.render();
			return;
		}
		const token = ++this.token;
		const chunks = await this.services.noteChunks.chunksFor(file, toExtractOptions(this.services.settings.get()));
		if (token !== this.token) return;
		this.chunks = chunks;
		this.optedIn = isNoteOptedIn(this.app, file);
		this.render();
	}

	private async loadPractised(): Promise<void> {
		const [sessions, resolve] = await Promise.all([this.services.history.loadAll(), this.services.aliases.resolver()]);
		this.practised = practisedChunkIds(sessions, resolve);
		this.render();
	}

	// ---- rendering ---------------------------------------------------------------------------

	private render(): void {
		const body = this.body;
		if (!body) return;
		body.empty();
		const file = this.file;
		if (!file) {
			body.createDiv({ cls: 'ttr-message', text: 'Open a note to see its sections here.' });
			return;
		}

		const head = body.createDiv({ cls: 'ttr-panel-head' });
		head.createDiv({ cls: 'ttr-panel-title', text: file.basename });
		const info = noteStatus(this.chunks, this.practised.get(file.path));
		if (this.chunks.length > 0 && info) {
			head.createSpan({ cls: 'ttr-badge', text: info.status === 'new' ? 'new' : info.status === 'updated' ? 'updated' : 'practised' });
		}

		if (!this.optedIn) {
			const row = body.createDiv({ cls: 'ttr-panel-optin' });
			row.createSpan({ cls: 'ttr-hint', text: 'Not opted in. You can still practise it.' });
			const add = row.createEl('button', { text: 'Add to type to remember' });
			add.addEventListener('click', () => void this.services.optIn(file));
		}

		this.renderQueueRow(body, file);

		const words = this.chunks.reduce((sum, chunk) => sum + chunk.wordCount, 0);
		const minWords = this.services.settings.get().minNoteWords;
		if (this.chunks.length === 0 || words < minWords) {
			body.createDiv({
				cls: 'ttr-message',
				text: `Not enough text to practise: ${count(words, 'typeable word')}, and at least ${minWords} are needed. Turning on more content in a practice session's options can help.`,
			});
			return;
		}

		const list = body.createDiv({ cls: 'ttr-panel-list', attr: { role: 'group' } });
		this.renderWholeNote(list, words);
		this.renderHeadings(list, file, headingTree(this.chunks), 1);

		const footer = body.createDiv({ cls: 'ttr-panel-footer' });
		const spec = this.selection.toSpec();
		const picked = this.pickedSize(spec);
		footer.createDiv({
			cls: 'ttr-hint',
			text: spec.entries.length === 0 ? 'Tick sections to practise several at once.' : `${count(picked.chunks, 'chunk')} · about ${formatMinutes(picked.words / ESTIMATE_WPM)}`,
		});
		const practise = footer.createEl('button', { cls: 'mod-cta', text: 'Practise selected' });
		practise.disabled = spec.entries.length === 0;
		practise.addEventListener('click', () => this.services.practise(spec));
	}

	private renderQueueRow(body: HTMLElement, file: TFile): void {
		const { queue } = this.services;
		const note = queue.get(file.path);
		const row = body.createDiv({ cls: 'ttr-panel-optin' });
		if (!note) {
			row.createSpan({ cls: 'ttr-hint', text: 'Not in your queue.' });
			const add = row.createEl('button', { text: 'Add to queue' });
			add.addEventListener('click', () => void queue.add(file));
			return;
		}
		const text =
			note.state === 'waiting'
				? note.overdue ? 'In your queue. Overdue.' : 'In your queue.'
				: note.state === 'scheduled'
					? `Scheduled for ${note.dueDay ?? 'later'}.`
					: note.state === 'resting'
						? `Finished. Back ${note.dueDay ?? 'later'}.`
						: note.marked ? 'Marked done.' : 'Finished.';
		row.createSpan({ cls: 'ttr-hint', text });
		if (note.state === 'done' || note.state === 'resting') {
			const again = row.createEl('button', { text: 'Queue again' });
			again.addEventListener('click', () => void queue.queueAgain(file.path));
		}
		const remove = row.createEl('button', { text: 'Remove' });
		remove.addEventListener('click', () => void queue.remove(file));
	}

	private renderWholeNote(list: HTMLElement, words: number): void {
		const file = this.file;
		if (!file) return;
		this.renderRow(list, {
			depth: 0,
			label: 'Whole note',
			detail: `${count(this.chunks.length, 'chunk')} · ${count(words, 'word')}`,
			state: this.selection.noteState(file.path),
			locked: false,
			onToggle: () => {
				this.selection.toggleNote(file.path);
				this.render();
			},
			onPlay: () => this.services.practise({ entries: [{ path: file.path }] }),
		});
	}

	private renderHeadings(list: HTMLElement, file: TFile, nodes: readonly HeadingNode[], depth: number): void {
		for (const node of nodes) {
			const check = this.selection.headingState(file.path, node.path);
			const own = this.chunks.filter((chunk) => startsWithPath(chunk.headingPath, node.path));
			const ids = this.practised.get(file.path);
			const untouched = own.length > 0 && own.every((chunk) => !ids?.has(chunk.id));
			this.renderRow(list, {
				depth,
				label: node.label,
				detail: count(node.chunkCount, 'chunk'),
				badge: untouched && ids && ids.size > 0 ? 'new' : undefined,
				state: check.state,
				locked: check.locked,
				onToggle: () => {
					this.selection.toggleHeading(file.path, node.path);
					this.render();
				},
				onPlay: () => this.services.practise({ entries: [{ path: file.path, headings: [node.path] }] }),
			});
			this.renderHeadings(list, file, node.children, depth + 1);
		}
	}

	private renderRow(
		list: HTMLElement,
		row: {
			depth: number;
			label: string;
			detail: string;
			badge?: string;
			state: 'none' | 'some' | 'all';
			locked: boolean;
			onToggle(): void;
			onPlay(): void;
		},
	): void {
		const el = list.createDiv({ cls: 'ttr-panel-row tree-item-self is-clickable' });
		el.setCssProps({ '--ttr-depth': String(row.depth) });
		const id = `ttr-panel-l${list.childElementCount}`;
		const box = el.createEl('input', { cls: 'ttr-tree-check', attr: { type: 'checkbox', 'aria-labelledby': id } });
		box.checked = row.state === 'all';
		box.indeterminate = row.state === 'some';
		box.disabled = row.locked;
		box.addEventListener('click', (ev) => {
			ev.stopPropagation();
			row.onToggle();
		});
		const label = el.createDiv({ cls: 'tree-item-inner ttr-tree-label', text: row.label, attr: { id } });
		label.addEventListener('click', () => row.onToggle());
		if (row.badge) el.createSpan({ cls: 'ttr-badge', text: row.badge });
		el.createSpan({ cls: 'ttr-tree-detail', text: row.detail });
		const play = el.createEl('button', { cls: 'clickable-icon ttr-panel-play', attr: { 'aria-label': `Practise ${row.label}` } });
		setIcon(play, 'play');
		play.addEventListener('click', (ev) => {
			ev.stopPropagation();
			row.onPlay();
		});
	}

	/** Chunks and words in the current selection. */
	private pickedSize(spec: SelectionSpec): { chunks: number; words: number } {
		let chunks = 0;
		let words = 0;
		for (const entry of spec.entries) {
			const picked = entry.headings
				? this.chunks.filter((chunk) => entry.headings?.some((h) => startsWithPath(chunk.headingPath, h)))
				: this.chunks;
			chunks += picked.length;
			words += picked.reduce((sum, chunk) => sum + chunk.wordCount, 0);
		}
		return { chunks, words };
	}
}
