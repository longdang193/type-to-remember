import { Notice, setIcon } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { COLUMN_IDS, COLUMN_LABELS, STATE_FILTERS, STATE_FILTER_LABELS, buildRows, cellText, filterRows, nextSort, sortRows, toCsv, visibleColumns } from '../core/queue/table';
import type { ColumnId, QueueDetail, QueueView, StateFilter, TableRow } from '../core/queue/table';
import type { QueueNote } from '../core/queue/types';
import { count } from '../core/stats/format';
import type { QueueService } from '../obsidian/queue-service';
import { labelBy } from './a11y';

/** Rows drawn before "Show more". A queue this long is unusual, and plain rows keep the table simple. */
const ROW_LIMIT = 500;
const SEARCH_DELAY_MS = 250;

export interface QueueTableServices {
	app: App;
	queue: QueueService;
	practise(path: string): void;
	openNote(path: string): boolean;
	/** Save the table's look (sort, filters, columns). */
	saveView(view: QueueView): void;
}

const localDay = (ms: number): string => {
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const format = { day: localDay };

/** The Queue tab as a small database: sort, search, filter, choose columns, act on several notes, copy as CSV. */
export class QueueTable {
	private readonly selected = new Set<string>();
	private rows: TableRow[] = [];
	private view: QueueView;
	private limit = ROW_LIMIT;
	private searchTimer: number | null = null;
	private tableHost: HTMLElement | null = null;
	private bulkHost: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private closePopover: (() => void) | null = null;

	constructor(
		private readonly services: QueueTableServices,
		view: QueueView,
	) {
		this.view = view;
	}

	/** Stop, keeping a search typed a moment ago. */
	destroy(): void {
		this.closePopover?.();
		if (this.searchTimer !== null) {
			window.clearTimeout(this.searchTimer);
			this.searchTimer = null;
			this.services.saveView(this.view);
		}
	}

	/** The queue changed: update the rows, leaving the search, filters, sort and selection as they are. */
	refresh(notes: readonly QueueNote[], details: ReadonlyMap<string, QueueDetail>): void {
		this.rows = buildRows(notes, details);
		for (const path of [...this.selected]) if (!this.rows.some((r) => r.path === path)) this.selected.delete(path);
		this.renderTable();
	}

	/** Draw the controls and the table into `host`. */
	render(host: HTMLElement, notes: readonly QueueNote[], details: ReadonlyMap<string, QueueDetail>, view: QueueView): void {
		this.view = view;
		this.rows = buildRows(notes, details);
		for (const path of [...this.selected]) if (!this.rows.some((r) => r.path === path)) this.selected.delete(path);
		host.empty();
		this.renderControls(host);
		this.countEl = host.createDiv({ cls: 'ttr-hint ttr-table-count' });
		this.bulkHost = host.createDiv({ cls: 'ttr-table-bulk' });
		this.tableHost = host.createDiv({ cls: 'ttr-table-wrap' });
		this.renderTable();
	}

	private change(patch: Partial<QueueView>, redraw = true): void {
		this.view = { ...this.view, ...patch };
		this.services.saveView(this.view);
		if (redraw) this.renderTable();
	}

	// ---- controls ----------------------------------------------------------------------------

	private renderControls(host: HTMLElement): void {
		const bar = host.createDiv({ cls: 'ttr-table-controls' });
		const top = bar.createDiv({ cls: 'ttr-table-toolbar' });
		const search = top.createDiv({ cls: 'search-input-container ttr-table-search' });
		const input = search.createEl('input', { attr: { type: 'search', placeholder: 'Search name, folder or tag', spellcheck: 'false' } });
		input.value = this.view.search;
		input.addEventListener('input', () => {
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			this.view = { ...this.view, search: input.value };
			this.renderTable();
			this.searchTimer = window.setTimeout(() => this.services.saveView(this.view), SEARCH_DELAY_MS);
		});

		// Columns and CSV are icon buttons: a small toolbar instead of two wide buttons.
		const tools = top.createDiv({ cls: 'ttr-table-tools' });
		const columns = tools.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Columns' } });
		setIcon(columns, 'columns-3');
		const copy = tools.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Copy as CSV' } });
		setIcon(copy, 'copy');
		copy.addEventListener('click', () => void this.copyCsv());

		const panel = tools.createDiv({ cls: 'ttr-popover ttr-table-columns ttr-hidden' });
		// The columns panel closes when you click anywhere else or press Escape.
		const outside = (ev: Event): void => {
			if (ev.target instanceof Node && (panel.contains(ev.target) || columns.contains(ev.target))) return;
			close();
		};
		const onKey = (ev: KeyboardEvent): void => {
			if (ev.key === 'Escape') close();
		};
		const close = (): void => {
			panel.addClass('ttr-hidden');
			columns.setAttribute('aria-expanded', 'false');
			document.removeEventListener('mousedown', outside, true);
			document.removeEventListener('keydown', onKey, true);
			this.closePopover = null;
		};
		columns.setAttribute('aria-expanded', 'false');
		columns.addEventListener('click', () => {
			if (!panel.hasClass('ttr-hidden')) {
				close();
				return;
			}
			panel.removeClass('ttr-hidden');
			columns.setAttribute('aria-expanded', 'true');
			document.addEventListener('mousedown', outside, true);
			document.addEventListener('keydown', onKey, true);
			this.closePopover = close;
		});
		for (const id of COLUMN_IDS) {
			const label = panel.createEl('label', { cls: 'ttr-toggle' });
			const box = label.createEl('input', { attr: { type: 'checkbox' } });
			box.checked = id === 'note' || !this.view.hidden.includes(id);
			box.disabled = id === 'note';
			label.createSpan({ text: COLUMN_LABELS[id] });
			box.addEventListener('change', () => {
				const hidden = box.checked ? this.view.hidden.filter((c) => c !== id) : [...this.view.hidden, id];
				this.change({ hidden });
			});
		}

		const stateRow = bar.createDiv({ cls: 'ttr-table-filters' });
		const name = stateRow.createSpan({ cls: 'ttr-sr-only', text: 'Show' });
		const chips = stateRow.createDiv({ cls: 'ttr-chips', attr: { role: 'group' } });
		labelBy(chips, name);
		for (const state of STATE_FILTERS) {
			const on = this.view.states.includes(state);
			const chip = chips.createEl('button', { cls: on ? 'ttr-chip is-active' : 'ttr-chip', text: STATE_FILTER_LABELS[state], attr: { 'aria-pressed': String(on) } });
			chip.addEventListener('click', () => {
				const now = this.view.states.includes(state);
				const states: StateFilter[] = now ? this.view.states.filter((s) => s !== state) : [...this.view.states, state];
				this.change({ states }, false);
				chip.toggleClass('is-active', !now);
				chip.setAttribute('aria-pressed', String(!now));
				this.renderTable();
			});
		}
	}

	private async copyCsv(): Promise<void> {
		const rows = this.visibleRows();
		try {
			await navigator.clipboard.writeText(toCsv(rows, visibleColumns(this.view), format));
			new Notice(`Copied ${count(rows.length, 'note')} as CSV.`);
		} catch (error) {
			console.error('[type-to-remember] could not copy', error);
			new Notice('Could not copy to the clipboard.');
		}
	}

	// ---- the table ---------------------------------------------------------------------------

	private visibleRows(): TableRow[] {
		return sortRows(filterRows(this.rows, this.view), this.view.sort);
	}

	private renderTable(): void {
		const host = this.tableHost;
		if (!host) return;
		host.empty();
		const rows = this.visibleRows();
		// The summary above already says how many notes are queued; only say more when a filter hides some.
		this.countEl?.setText(rows.length === this.rows.length ? '' : `Showing ${rows.length} of ${count(this.rows.length, 'note')}`);
		this.renderBulk();
		if (rows.length === 0) {
			host.createDiv({ cls: 'ttr-message', text: this.rows.length === 0 ? 'Nothing is queued.' : 'No notes match. Change the search or the filters.' });
			return;
		}

		const columns = visibleColumns(this.view);
		const table = host.createEl('table', { cls: 'ttr-table' });
		const head = table.createEl('thead').createEl('tr');
		const allCell = head.createEl('th', { cls: 'ttr-table-check' });
		const all = allCell.createEl('input', { attr: { type: 'checkbox' } });
		const shown = rows.slice(0, this.limit);
		all.checked = shown.length > 0 && shown.every((r) => this.selected.has(r.path));
		// The hidden label goes inside the cell: a stray element directly in a row becomes an extra, invisible column.
		labelBy(all, allCell.createSpan({ cls: 'ttr-sr-only', text: 'Select all shown' }));
		all.addEventListener('change', () => {
			for (const r of shown) {
				if (all.checked) this.selected.add(r.path);
				else this.selected.delete(r.path);
			}
			this.renderTable();
		});
		for (const column of columns) this.renderHeader(head, column);
		head.createEl('th', { cls: 'ttr-table-actions' });

		const body = table.createEl('tbody');
		for (const row of shown) this.renderRow(body, row, columns);
		if (rows.length > shown.length) {
			const more = host.createEl('button', { text: `Show more (${rows.length - shown.length} left)` });
			more.addEventListener('click', () => {
				this.limit += ROW_LIMIT;
				this.renderTable();
			});
		}
	}

	private renderHeader(head: HTMLElement, column: ColumnId): void {
		const key = this.view.sort.find((k) => k.column === column);
		const th = head.createEl('th', { attr: { 'aria-sort': key ? (key.dir === 'asc' ? 'ascending' : 'descending') : 'none' } });
		const button = th.createEl('button', { cls: 'ttr-table-sort' });
		button.createSpan({ text: COLUMN_LABELS[column] });
		if (key) {
			setIcon(button.createSpan({ cls: 'ttr-table-arrow' }), key.dir === 'asc' ? 'arrow-up' : 'arrow-down');
			if (this.view.sort.length > 1) button.createSpan({ cls: 'ttr-table-rank', text: String(this.view.sort.indexOf(key) + 1) });
		}
		button.addEventListener('click', (ev) => {
			this.change({ sort: nextSort(this.view.sort, column, ev.shiftKey) }, false);
			this.renderTable();
		});
	}

	private renderRow(body: HTMLElement, row: TableRow, columns: readonly ColumnId[]): void {
		const tr = body.createEl('tr', { cls: this.selected.has(row.path) ? 'is-selected' : '' });
		const checkCell = tr.createEl('td', { cls: 'ttr-table-check' });
		const box = checkCell.createEl('input', { attr: { type: 'checkbox' } });
		box.checked = this.selected.has(row.path);
		labelBy(box, checkCell.createSpan({ cls: 'ttr-sr-only', text: `Select ${row.name}` }));
		box.addEventListener('change', () => {
			if (box.checked) this.selected.add(row.path);
			else this.selected.delete(row.path);
			tr.toggleClass('is-selected', box.checked);
			this.renderBulk();
		});
		for (const column of columns) {
			const td = tr.createEl('td', { cls: `ttr-col-${column}` });
			const text = cellText(row, column, format);
			if (column === 'note') {
				const link = td.createEl('button', { cls: 'ttr-link', text, attr: { title: row.path } });
				link.addEventListener('click', () => {
					if (!this.services.openNote(row.path)) new Notice('That note no longer exists.');
				});
			} else if (column === 'state') {
				td.createSpan({ cls: 'ttr-badge', text });
			} else if (text === '') {
				// An empty cell shows a quiet dash, so a blank reads as "nothing here" and not as missing content.
				td.createSpan({ cls: 'ttr-cell-empty', text: '\u2013', attr: { 'aria-hidden': 'true' } });
			} else {
				td.setText(text);
			}
		}
		const actions = tr.createEl('td', { cls: 'ttr-table-actions' });
		const play = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': 'Practise' } });
		setIcon(play, 'play');
		play.addEventListener('click', () => this.services.practise(row.path));
	}

	// ---- actions on several notes ------------------------------------------------------------

	private renderBulk(): void {
		const host = this.bulkHost;
		if (!host) return;
		host.empty();
		if (this.selected.size === 0) return;
		host.createSpan({ text: `${this.selected.size} selected` });
		const run = (label: string, action: (path: string, file: TFile | null) => Promise<void>): void => {
			const button = host.createEl('button', { text: label });
			button.addEventListener('click', () => void this.each(action));
		};
		run('Skip', (path) => this.services.queue.skip(path));
		run('Queue again', (path) => this.services.queue.queueAgain(path));
		run('Remove from queue', async (_path, file) => {
			if (file) await this.services.queue.remove(file);
		});
		host.createEl('button', { text: 'Clear selection' }).addEventListener('click', () => {
			this.selected.clear();
			this.renderTable();
		});
	}

	private async each(action: (path: string, file: TFile | null) => Promise<void>): Promise<void> {
		const paths = [...this.selected];
		try {
			for (const path of paths) await action(path, this.services.app.vault.getFileByPath(path));
		} catch (error) {
			console.error('[type-to-remember] queue action failed', error);
			new Notice('Could not change every selected note.');
		}
		this.selected.clear();
	}
}
