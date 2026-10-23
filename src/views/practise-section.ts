import { startsWithPath } from '../core/picker/headings';
import { renamedPath } from '../core/picker/rename';
import { buildRows, isTooShort, visibleNotesUnder } from '../core/picker/rows';
import type { RowInput } from '../core/picker/rows';
import { Selection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { practisedChunkIds } from '../core/picker/status';
import { buildFolderTree, findFolder, treeOrder } from '../core/picker/tree';
import type { FolderNode, PickerFilter, TreeRow } from '../core/picker/types';
import { count, formatMinutes } from '../core/stats/format';
import type { NoteIndex, RenameEvent } from '../obsidian/note-index';
import type { AliasLog } from '../storage/alias-log';
import type { SessionHistory } from '../storage/session-history';
import type { ScheduleService } from '../obsidian/schedule-service';
import type { SettingsStore } from '../storage/settings-store';
import { VirtualTree } from './tree/virtual-tree';

/** Typing speed used only to estimate how long a selection will take. */
const ESTIMATE_WPM = 40;
const SEARCH_DEBOUNCE_MS = 150;

export interface PractiseServices {
	index: NoteIndex;
	history: SessionHistory;
	aliases: AliasLog;
	settings: SettingsStore;
	schedule: ScheduleService;
	/** Open the practice tab for this selection. */
	practise(spec: SelectionSpec): void;
}

const FILTERS: { value: PickerFilter; label: string }[] = [
	{ value: 'all', label: 'All' },
	{ value: 'new', label: 'New' },
	{ value: 'updated', label: 'Updated' },
	{ value: 'due', label: 'Due' },
	{ value: 'weak', label: 'Weak' },
];

/**
 * The "Practise" section of the home page: a tree of opted-in notes and their headings, with search,
 * All/New/Updated filters and multi-select, and a summary with a Start button beside it.
 */
export class PractiseSection {
	private readonly expanded = new Set<string>();
	private readonly selection = new Selection();
	private readonly disposers: (() => void)[] = [];
	private query = '';
	private filter: PickerFilter = 'all';
	private practised: Map<string, Set<string>> = new Map();
	private scheduleInfo: RowInput['schedule'] = undefined;
	private root: FolderNode = buildFolderTree([]);
	private structureDirty = true;
	private refreshTimer: number | null = null;
	private searchTimer: number | null = null;
	private lastInput: RowInput | null = null;
	private built = false;

	private tree: VirtualTree | null = null;
	private hintEl: HTMLElement | null = null;
	private messageEl: HTMLElement | null = null;
	private treeHost: HTMLElement | null = null;
	private chipsEl: HTMLElement | null = null;
	private notesStat: HTMLElement | null = null;
	private chunksStat: HTMLElement | null = null;
	private timeStat: HTMLElement | null = null;
	private practiseBtn: HTMLButtonElement | null = null;
	private clearBtn: HTMLButtonElement | null = null;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: PractiseServices,
	) {}

	/** Build the section the first time it is shown; refresh it every time. */
	show(): void {
		if (!this.built) this.build();
		this.services.index.start();
		void this.loadPractised();
		void this.loadSchedule();
		this.scheduleRefresh();
	}

	destroy(): void {
		for (const dispose of this.disposers) dispose();
		this.disposers.length = 0;
		if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		this.tree?.destroy();
	}

	// ---- building ----------------------------------------------------------------------------

	private build(): void {
		this.built = true;
		const wrap = this.host.createDiv({ cls: 'ttr-practise' });
		const browse = wrap.createDiv({ cls: 'ttr-practise-browse' });

		const search = browse.createDiv({ cls: 'search-input-container ttr-practise-search' });
		const input = search.createEl('input', { attr: { type: 'search', placeholder: 'Search notes and headings', spellcheck: 'false' } });
		input.addEventListener('input', () => {
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => {
				this.query = input.value;
				this.scheduleRefresh();
			}, SEARCH_DEBOUNCE_MS);
		});

		browse.createSpan({ cls: 'ttr-sr-only', text: 'Filter notes', attr: { id: 'ttr-practise-filter-name' } });
		this.chipsEl = browse.createDiv({ cls: 'ttr-practise-filters', attr: { role: 'group', 'aria-labelledby': 'ttr-practise-filter-name' } });
		this.hintEl = browse.createDiv({ cls: 'ttr-hint ttr-practise-hint' });
		this.treeHost = browse.createDiv({ cls: 'ttr-practise-tree' });
		this.messageEl = browse.createDiv({ cls: 'ttr-message ttr-hidden' });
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

		const side = wrap.createDiv({ cls: 'ttr-practise-side' });
		side.createEl('h4', { text: 'Your selection' });
		side.createDiv({ cls: 'ttr-hint', text: 'Tick notes or headings, or click one to practise it straight away.' });
		const stats = side.createDiv({ cls: 'ttr-practise-stats' });
		const stat = (label: string): HTMLElement => {
			const cell = stats.createDiv({ cls: 'ttr-cell' });
			const value = cell.createDiv({ cls: 'ttr-cell-value', text: '0' });
			cell.createDiv({ cls: 'ttr-cell-label', text: label });
			return value;
		};
		this.notesStat = stat('Notes');
		this.chunksStat = stat('Chunks');
		this.timeStat = stat('About');
		const actions = side.createDiv({ cls: 'ttr-actions' });
		this.practiseBtn = actions.createEl('button', { cls: 'mod-cta', text: 'Practise selected' });
		this.clearBtn = actions.createEl('button', { text: 'Clear' });
		this.practiseBtn.addEventListener('click', () => this.practiseSelected());
		this.clearBtn.addEventListener('click', () => {
			this.selection.clear();
			this.scheduleRefresh();
		});
		this.renderChips();

		const { index } = this.services;
		this.disposers.push(
			index.onStructure(() => this.onStructure()),
			index.onData(() => this.scheduleRefresh()),
			index.onRename((event) => this.onRename(event)),
			this.services.history.onChange(() => void this.loadPractised()),
			this.services.schedule.onChange(() => void this.loadSchedule()),
			this.services.aliases.onChange(() => void this.loadPractised()),
			this.services.settings.subscribe(() => this.scheduleRefresh()),
		);
	}

	// ---- data --------------------------------------------------------------------------------

	private async loadPractised(): Promise<void> {
		const [sessions, resolve] = await Promise.all([this.services.history.loadAll(), this.services.aliases.resolver()]);
		this.practised = practisedChunkIds(sessions, resolve);
		this.scheduleRefresh();
	}

	private async loadSchedule(): Promise<void> {
		const view = await this.services.schedule.view();
		const due = new Map<string, number>();
		const weak = new Map<string, number>();
		for (const note of view.byNote) {
			if (note.due > 0) due.set(note.path, note.due);
			if (note.weak > 0) weak.set(note.path, note.weak);
		}
		const strength = new Map<string, number>();
		for (const [path, s] of view.strength) strength.set(path, s.strength);
		this.scheduleInfo = { due, weak, strength };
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
		if (this.refreshTimer !== null || !this.built) return;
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
			schedule: this.scheduleInfo,
		};
		this.lastInput = input;
		const rows = buildRows(input);
		this.tree?.setRows(rows);

		const loading = index.loaded < index.total;
		this.hintEl?.setText(loading ? `Loading ${index.loaded} of ${count(index.total, 'note')}…` : '');
		this.showMessage(rows.length === 0 ? this.emptyMessage(index.total) : null);
		this.updateSummary();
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

	/** Size of the selection as far as it is known: notes, chunks and an estimated time. */
	private updateSummary(): void {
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
		this.notesStat?.setText(String(n));
		this.chunksStat?.setText(unknown > 0 ? `${chunks}+` : String(chunks));
		this.timeStat?.setText(formatMinutes(words / ESTIMATE_WPM));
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
