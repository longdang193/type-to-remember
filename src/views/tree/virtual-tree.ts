import { setIcon } from 'obsidian';
import type { TreeRow } from '../../core/picker/types';

export interface TreeHandlers {
	onToggleExpand(row: TreeRow): void;
	onToggleCheck(row: TreeRow): void;
	/** Click or Enter on a row: practise a note or heading; open or close a folder. */
	onActivate(row: TreeRow): void;
	/** The rows on screen (and a little beyond), so their data can be loaded first. */
	onVisible?(rows: readonly TreeRow[]): void;
}

const ROW_HEIGHT = 26;
const OVERSCAN = 6;
const ICONS = { folder: 'folder', note: 'file-text', heading: 'hash' } as const;

/**
 * A virtualised tree: only the rows in view exist in the DOM, however long the list is. Rows are
 * positioned by index through CSS custom properties. One row is the tab stop; arrow keys move it.
 */
export class VirtualTree {
	private rows: TreeRow[] = [];
	private focusId: string | null = null;
	private pending = false;
	private readonly scroller: HTMLElement;
	private readonly spacer: HTMLElement;
	private readonly observer: ResizeObserver;

	constructor(
		host: HTMLElement,
		private readonly handlers: TreeHandlers,
		label: string,
	) {
		this.scroller = host.createDiv({
			cls: 'ttr-tree',
			attr: { role: 'tree', 'aria-multiselectable': 'true', 'aria-label': label },
		});
		this.spacer = this.scroller.createDiv({ cls: 'ttr-tree-spacer' });
		this.scroller.addEventListener('scroll', () => this.schedule());
		this.scroller.addEventListener('click', (ev) => this.onClick(ev));
		this.scroller.addEventListener('keydown', (ev) => this.onKeydown(ev));
		this.observer = new ResizeObserver(() => this.schedule());
		this.observer.observe(this.scroller);
	}

	destroy(): void {
		this.observer.disconnect();
	}

	/** Replace the rows. The focused row stays focused if it still exists. */
	setRows(rows: TreeRow[]): void {
		this.rows = rows;
		this.spacer.setCssProps({ '--ttr-tree-rows': String(rows.length) });
		if (this.focusId === null || !rows.some((r) => r.id === this.focusId)) this.focusId = rows[0]?.id ?? null;
		this.render();
	}

	get rowCount(): number {
		return this.rows.length;
	}

	private schedule(): void {
		if (this.pending) return;
		this.pending = true;
		window.requestAnimationFrame(() => {
			this.pending = false;
			this.render();
		});
	}

	private render(): void {
		const hadFocus = this.scroller.contains(this.scroller.ownerDocument.activeElement);
		const top = this.scroller.scrollTop;
		const height = this.scroller.clientHeight || 400;
		const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN);
		const last = Math.min(this.rows.length - 1, Math.ceil((top + height) / ROW_HEIGHT) + OVERSCAN);

		this.spacer.empty();
		const visible: TreeRow[] = [];
		const focusInWindow = this.rows.slice(first, last + 1).some((r) => r.id === this.focusId);
		for (let i = first; i <= last; i++) {
			const row = this.rows[i];
			if (!row) continue;
			visible.push(row);
			this.renderRow(row, i, focusInWindow ? row.id === this.focusId : i === first);
		}
		if (hadFocus) this.focusElement()?.focus({ preventScroll: true });
		this.handlers.onVisible?.(visible);
	}

	private renderRow(row: TreeRow, index: number, tabStop: boolean): void {
		const el = this.spacer.createDiv({
			cls: `ttr-tree-row ttr-tree-${row.kind}`,
			attr: {
				role: 'treeitem',
				'aria-level': String(row.depth + 1),
				'aria-posinset': String(index + 1),
				'aria-setsize': String(this.rows.length),
				'aria-checked': row.check === 'all' ? 'true' : row.check === 'some' ? 'mixed' : 'false',
				'data-id': row.id,
				tabindex: tabStop ? '0' : '-1',
			},
		});
		if (row.expandable) el.setAttribute('aria-expanded', String(row.expanded));
		if (row.id === this.focusId) el.addClass('is-focused');
		el.setCssProps({ '--ttr-row-index': String(index), '--ttr-depth': String(row.depth) });

		const twisty = el.createSpan({ cls: 'ttr-tree-twisty', attr: { 'aria-hidden': 'true' } });
		if (row.expandable) {
			twisty.addClass('is-expandable');
			setIcon(twisty, row.expanded ? 'chevron-down' : 'chevron-right');
		}
		const box = el.createEl('input', { cls: 'ttr-tree-check', attr: { type: 'checkbox', tabindex: '-1', 'aria-label': `Select ${row.label}` } });
		box.checked = row.check === 'all';
		box.indeterminate = row.check === 'some';
		box.disabled = row.checkDisabled;
		setIcon(el.createSpan({ cls: 'ttr-tree-icon', attr: { 'aria-hidden': 'true' } }), ICONS[row.kind]);
		el.createSpan({
			cls: 'ttr-tree-label',
			text: row.label,
			attr: { title: row.detail ? `${row.path}\n${row.detail}` : row.path },
		});
		for (const badge of row.badges) el.createSpan({ cls: 'ttr-badge', text: badge });
		if (row.detail) el.createSpan({ cls: 'ttr-tree-detail', text: row.detail });
	}

	private rowOf(target: EventTarget | null): TreeRow | null {
		if (!(target instanceof HTMLElement)) return null;
		const id = target.closest<HTMLElement>('.ttr-tree-row')?.dataset.id;
		return this.rows.find((r) => r.id === id) ?? null;
	}

	private onClick(ev: MouseEvent): void {
		const row = this.rowOf(ev.target);
		if (!row || !(ev.target instanceof HTMLElement)) return;
		this.setFocus(row.id, false);
		if (ev.target.closest('.ttr-tree-check')) {
			ev.preventDefault();
			if (!row.checkDisabled) this.handlers.onToggleCheck(row);
		} else if (ev.target.closest('.ttr-tree-twisty')) {
			if (row.expandable) this.handlers.onToggleExpand(row);
		} else {
			this.handlers.onActivate(row);
		}
	}

	private onKeydown(ev: KeyboardEvent): void {
		if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing) return;
		const index = this.rows.findIndex((r) => r.id === this.focusId);
		const row = this.rows[index];
		if (!row) return;
		let handled = true;
		switch (ev.key) {
			case 'ArrowDown':
				this.moveTo(index + 1);
				break;
			case 'ArrowUp':
				this.moveTo(index - 1);
				break;
			case 'Home':
				this.moveTo(0);
				break;
			case 'End':
				this.moveTo(this.rows.length - 1);
				break;
			case 'ArrowRight':
				if (row.expandable && !row.expanded) this.handlers.onToggleExpand(row);
				else if (this.rows[index + 1] && (this.rows[index + 1]?.depth ?? 0) > row.depth) this.moveTo(index + 1);
				break;
			case 'ArrowLeft':
				if (row.expandable && row.expanded) this.handlers.onToggleExpand(row);
				else this.moveTo(this.parentIndex(index));
				break;
			case 'Enter':
				this.handlers.onActivate(row);
				break;
			case ' ':
				if (!row.checkDisabled) this.handlers.onToggleCheck(row);
				break;
			default:
				handled = false;
		}
		if (handled) {
			ev.preventDefault();
			ev.stopPropagation();
		}
	}

	private parentIndex(index: number): number {
		const depth = this.rows[index]?.depth ?? 0;
		for (let i = index - 1; i >= 0; i--) if ((this.rows[i]?.depth ?? 0) < depth) return i;
		return index;
	}

	private moveTo(index: number): void {
		const row = this.rows[Math.max(0, Math.min(this.rows.length - 1, index))];
		if (row) this.setFocus(row.id, true);
	}

	private setFocus(id: string, scrollTo: boolean): void {
		this.focusId = id;
		const index = this.rows.findIndex((r) => r.id === id);
		if (scrollTo && index >= 0) {
			const top = index * ROW_HEIGHT;
			const view = this.scroller.clientHeight;
			if (top < this.scroller.scrollTop) this.scroller.scrollTop = top;
			else if (top + ROW_HEIGHT > this.scroller.scrollTop + view) this.scroller.scrollTop = top + ROW_HEIGHT - view;
		}
		this.render();
		this.focusElement()?.focus({ preventScroll: true });
	}

	private focusElement(): HTMLElement | null {
		return this.spacer.querySelector<HTMLElement>('.ttr-tree-row.is-focused');
	}
}
