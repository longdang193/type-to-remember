import { ItemView } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import { renamedPath } from '../core/picker/rename';
import { buildRows, isTooShort, visibleNotesUnder } from '../core/picker/rows';
import type { RowInput } from '../core/picker/rows';
import { Selection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { practisedChunkIds } from '../core/picker/status';
import { buildFolderTree, findFolder, treeOrder } from '../core/picker/tree';
import type { FolderNode, PickerFilter, TreeRow } from '../core/picker/types';
import { startsWithPath } from '../core/picker/headings';
import { count, formatMinutes } from '../core/stats/format';
import type { NoteIndex, RenameEvent } from '../obsidian/note-index';
import type { AliasLog } from '../storage/alias-log';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import { VirtualTree } from './tree/virtual-tree';

export const PICKER_VIEW_TYPE = 'type-to-remember-picker';

/** Typing speed used only to estimate how long a selection will take. */
const ESTIMATE_WPM = 40;
const SEARCH_DEBOUNCE_MS = 150;

export interface PickerServices {
	index: NoteIndex;
	history: SessionHistory;
	aliases: AliasLog;
	settings: SettingsStore;
	/** Open a practice tab for this selection. */
	practise(spec: SelectionSpec): void;
}

const FILTERS: { value: PickerFilter; label: string }[] = [
	{ value: 'all', label: 'All' },
	{ value: 'new', label: 'New' },
	{ value: 'updated', label: 'Updated' },
];

/** Left-sidebar tree of opted-in notes and their headings, with search, filters and multi-select. */
export class PickerView extends ItemView {
	private readonly expanded = new Set<string>();
	private readonly selection = new Selection();
	private query = '';
	private filter: PickerFilter = 'all';
	private practised: Map<string, Set<string>> = new Map();
	private root: FolderNode = buildFolderTree([]);
	private structureDirty = true;
	private refreshTimer: number | null = null;
	private searchTimer: number | null = null;
	private lastInput: RowInput | null = null;

	private tree: VirtualTree | null = null;
	private hintEl: HTMLElement | null = null;
	private messageEl: HTMLElement | null = null;
	private treeHost: HTMLElement | null = null;
	private chipsEl: HTMLElement | null = null;
	private infoEl: HTMLElement | null = null;
	private practiseBtn: HTMLButtonElement | null = null;
	private clearBtn: HTMLButtonElement | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly services: PickerServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return PICKER_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Type to remember notes';
	}

	getIcon(): string {
		return 'keyboard';
	}

	onOpen(): Promise<void> {
		this.contentEl.addClass('ttr-picker');
		const search = this.contentEl.createDiv({ cls: 'ttr-picker-search' });
		const input = search.createEl('input', {
			cls: 'ttr-picker-input',
			attr: { type: 'search', placeholder: 'Search notes and headings', 'aria-label': 'Search notes and headings', spellcheck: 'false' },
		});
		input.addEventListener('input', () => {
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => {
				this.query = input.value;
				this.scheduleRefresh();
			}, SEARCH_DEBOUNCE_MS);
		});
		this.register(() => {
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		});

		this.chipsEl = this.contentEl.createDiv({ cls: 'ttr-picker-filters', attr: { role: 'group', 'aria-label': 'Filter notes' } });
		this.hintEl = this.contentEl.createDiv({ cls: 'ttr-hint ttr-picker-hint' });
		this.treeHost = this.contentEl.createDiv({ cls: 'ttr-picker-tree' });
		this.messageEl = this.contentEl.createDiv({ cls: 'ttr-message ttr-hidden' });
		this.tree = new VirtualTree(
			this.treeHost,
			{
				onToggleExpand: (row) => this.toggleExpand(row),
				onToggleCheck: (row) => this.toggleCheck(row),
				onActivate: (row) => this.activate(row),
				onVisible: (rows) => this.services.index.prioritise([...new Set(rows.filter((r) => r.kind !== 'folder').map((r) => r.path))]),
			},
			'Opted-in notes',
		);
		this.register(() => this.tree?.destroy());
		this.buildFooter();
		this.renderChips();

		const { index } = this.services;
		this.register(index.onStructure(() => this.onStructure()));
		this.register(index.onData(() => this.scheduleRefresh()));
		this.register(index.onRename((event) => this.onRename(event)));
		this.register(this.services.history.onChange(() => void this.loadPractised()));
		this.register(this.services.aliases.onChange(() => void this.loadPractised()));
		this.register(this.services.settings.subscribe(() => this.scheduleRefresh()));

		index.start();
		void this.loadPractised();
		this.scheduleRefresh();
		return Promise.resolve();
	}

	// ---- data --------------------------------------------------------------------------------

	private async loadPractised(): Promise<void> {
		const [sessions, resolve] = await Promise.all([this.services.history.loadAll(), this.services.aliases.resolver()]);
		this.practised = practisedChunkIds(sessions, resolve);
		this.scheduleRefresh();
	}

	private onStructure(): void {
		this.structureDirty = true;
		// Drop selections of notes that are gone (renames were remapped before this fires).
		for (const path of this.selection.paths()) if (!this.services.index.records.has(path)) this.selection.remove(path);
		this.scheduleRefresh();
	}

	private onRename(event: RenameEvent): void {
		this.selection.remap(event.from, event.to);
		const remapped = new Set<string>();
		for (const id of this.expanded) {
			const kind = id.slice(0, 2);
			const rest = id.slice(2);
			const hash = kind === 'h:' ? rest.indexOf('#') : -1;
			const path = hash >= 0 ? rest.slice(0, hash) : rest;
			const next = renamedPath(path, event.from, event.to);
			remapped.add(next === null ? id : `${kind}${next}${hash >= 0 ? rest.slice(hash) : ''}`);
		}
		this.expanded.clear();
		for (const id of remapped) this.expanded.add(id);
	}

	// ---- rendering ---------------------------------------------------------------------------

	private scheduleRefresh(): void {
		if (this.refreshTimer !== null) return;
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			this.refresh();
		}, 30);
	}

	private refresh(): void {
		const { index, settings } = this.services;
		if (this.structureDirty) {
			this.root = buildFolderTree(index.records.values());
			this.structureDirty = false;
		}
		const input: RowInput = {
			root: this.root,
			expanded: this.expanded,
			query: this.query,
			filter: this.filter,
			selection: this.selection,
			practised: this.practised,
			minNoteWords: settings.get().minNoteWords,
		};
		this.lastInput = input;
		const rows = buildRows(input);
		this.tree?.setRows(rows);

		const loading = index.loaded < index.total;
		this.hintEl?.setText(loading ? `Loading ${index.loaded} of ${count(index.total, 'note')}…` : '');
		this.showMessage(rows.length === 0 ? this.emptyMessage(index.total) : null);
		this.updateFooter();
	}

	private emptyMessage(total: number): { title: string; text: string } {
		if (total === 0) {
			return {
				title: 'No opted-in notes yet',
				text: 'Add the property type-to-remember: true to a note, tag it #remember, or use its three-dot menu and choose Add to type to remember. You can still practise any note directly from its menu.',
			};
		}
		return { title: 'No notes match', text: 'Try a different search or filter.' };
	}

	private showMessage(message: { title: string; text: string } | null): void {
		const el = this.messageEl;
		if (!el) return;
		el.empty();
		el.toggleClass('ttr-hidden', message === null);
		this.treeHost?.toggleClass('ttr-hidden', message !== null);
		if (!message) return;
		el.createEl('h4', { text: message.title });
		el.createEl('p', { text: message.text });
	}

	private renderChips(): void {
		const host = this.chipsEl;
		if (!host) return;
		host.empty();
		for (const { value, label } of FILTERS) {
			const button = host.createEl('button', {
				cls: this.filter === value ? 'ttr-chip is-active' : 'ttr-chip',
				text: label,
				attr: { 'aria-pressed': String(this.filter === value) },
			});
			button.addEventListener('click', () => {
				this.filter = value;
				this.renderChips();
				this.scheduleRefresh();
			});
		}
	}

	private buildFooter(): void {
		const footer = this.contentEl.createDiv({ cls: 'ttr-picker-footer' });
		this.infoEl = footer.createDiv({ cls: 'ttr-picker-info', attr: { 'aria-live': 'polite' } });
		const actions = footer.createDiv({ cls: 'ttr-actions' });
		this.practiseBtn = actions.createEl('button', { cls: 'mod-cta', text: 'Practise selected' });
		this.clearBtn = actions.createEl('button', { text: 'Clear' });
		this.practiseBtn.addEventListener('click', () => this.practiseSelected());
		this.clearBtn.addEventListener('click', () => {
			this.selection.clear();
			this.scheduleRefresh();
		});
	}

	/** Size of the selection as far as it is known: notes, chunks and an estimated time. */
	private updateFooter(): void {
		const { index } = this.services;
		let chunks = 0;
		let words = 0;
		let unknown = 0;
		const spec = this.selection.toSpec();
		for (const entry of spec.entries) {
			const record = index.records.get(entry.path);
			if (!record?.chunks) {
				unknown++;
				continue;
			}
			const picked = entry.headings
				? record.chunks.filter((c) => entry.headings?.some((h) => startsWithPath(c.headingPath, h)))
				: record.chunks;
			chunks += picked.length;
			words += picked.reduce((sum, c) => sum + c.wordCount, 0);
		}
		const n = spec.entries.length;
		if (this.infoEl) {
			this.infoEl.setText(
				n === 0
					? 'Tick notes or headings to practise several at once.'
					: `${count(n, 'note')} selected · ${count(chunks, 'chunk')}${unknown > 0 ? ' so far' : ''} · about ${formatMinutes(words / ESTIMATE_WPM)}`,
			);
		}
		if (this.practiseBtn) {
			this.practiseBtn.disabled = n === 0;
			this.practiseBtn.setText(n === 0 ? 'Practise selected' : `Practise ${count(n, 'note')}`);
		}
		if (this.clearBtn) this.clearBtn.disabled = n === 0;
	}

	// ---- actions -----------------------------------------------------------------------------

	private toggleExpand(row: TreeRow): void {
		if (this.expanded.has(row.id)) this.expanded.delete(row.id);
		else {
			this.expanded.add(row.id);
			if (row.kind === 'note') this.services.index.prioritise([row.path]);
		}
		this.scheduleRefresh();
	}

	private toggleCheck(row: TreeRow): void {
		if (row.kind === 'note') this.selection.toggleNote(row.path);
		else if (row.kind === 'heading' && row.headingPath) this.selection.toggleHeading(row.path, row.headingPath);
		else if (row.kind === 'folder' && this.lastInput) {
			const folder = findFolder(this.lastInput.root, row.path);
			if (folder) {
				// Only the notes the search and filter currently show, and never ones too short to practise.
				const notes = visibleNotesUnder(folder, this.lastInput).filter((n) => !isTooShort(n, this.lastInput?.minNoteWords ?? 0));
				const on = row.check !== 'all';
				for (const note of notes) this.selection.setNote(note.path, on);
			}
		}
		this.scheduleRefresh();
	}

	private activate(row: TreeRow): void {
		if (row.kind === 'folder') {
			this.toggleExpand(row);
		} else if (row.kind === 'note') {
			this.services.practise({ entries: [{ path: row.path }] });
		} else if (row.headingPath) {
			this.services.practise({ entries: [{ path: row.path, headings: [row.headingPath] }] });
		}
	}

	private practiseSelected(): void {
		if (this.selection.size === 0) return;
		this.services.practise(this.inTreeOrder(this.selection.toSpec()));
	}

	/** Notes are practised in the order the tree shows them, not the order they were ticked. */
	private inTreeOrder(spec: SelectionSpec): SelectionSpec {
		const rank = new Map(treeOrder(this.root).map((path, i) => [path, i]));
		const at = (path: string): number => rank.get(path) ?? Number.MAX_SAFE_INTEGER;
		return { entries: [...spec.entries].sort((a, b) => at(a.path) - at(b.path)) };
	}
}
