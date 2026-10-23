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

/** Fallback until the real row height has been measured. */
const DEFAULT_PITCH = 27;
/** Space between two rows, as in Obsidian's file explorer. */
const ROW_GAP = 2;
const OVERSCAN = 6;
const ICONS = { folder: 'folder', note: 'file-text', heading: 'hash' } as const;

let instances = 0;

/**
 * A virtualised tree: only the rows in view exist in the DOM, however long the list is. Rows use
 * Obsidian's own explorer classes, so they take the explorer's size, colours and hover from the
 * theme, and the row height is measured from a real explorer-style row. Rows are positioned by
 * index through CSS custom properties. One row is the tab stop; arrow keys move it.
 */
export class VirtualTree {
	private rows: TreeRow[] = [];
	private focusId: string | null = null;
	private pending = false;
	private pitch = DEFAULT_PITCH;
	private readonly scroller: HTMLElement;
	private readonly spacer: HTMLElement;
	private readonly probe: HTMLElement;
	private readonly observer: ResizeObserver;
	private readonly idPrefix: string;

	constructor(
		host: HTMLElement,
		private readonly handlers: TreeHandlers,
		label: string,
	) {
		this.idPrefix = `ttr-tree-${++instances}`;
		// The name comes from hidden text, not aria-label, because Obsidian shows every aria-label as a hover tooltip.
		host.createSpan({ cls: 'ttr-sr-only', text: label, attr: { id: `${this.idPrefix}-name` } });
		this.scroller = host.createDiv({
			cls: 'ttr-tree',
			attr: { role: 'tree', 'aria-multiselectable': 'true', 'aria-labelledby': `${this.idPrefix}-name` },
		});
		this.probe = this.scroller.createDiv({ cls: 'ttr-tree-probe tree-item-self', attr: { 'aria-hidden': 'true' } });
		this.probe.createDiv({ cls: 'tree-item-inner', text: 'Ag' });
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

	/** Row height plus the gap, taken from a hidden explorer-style row so it follows the theme and font size. */
	private measurePitch(): void {
		const height = this.probe.getBoundingClientRect().height;
		if (height > 0) this.pitch = Math.round((height + ROW_GAP) * 100) / 100;
	}

	private render(): void {
		this.measurePitch();
		this.spacer.setCssProps({ '--ttr-tree-rows': String(this.rows.length), '--ttr-row-pitch': `${this.pitch}px` });
		const hadFocus = this.scroller.contains(this.scroller.ownerDocument.activeElement);
		const top = this.scroller.scrollTop;
		const height = this.scroller.clientHeight || 400;
		const first = Math.max(0, Math.floor(top / this.pitch) - OVERSCAN);
		const last = Math.min(this.rows.length - 1, Math.ceil((top + height) / this.pitch) + OVERSCAN);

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
		const labelId = `${this.idPrefix}-l${index}`;
		const el = this.spacer.createDiv({
			cls: `ttr-tree-row tree-item-self is-clickable ttr-tree-${row.kind}`,
			attr: {
				role: 'treeitem',
				'aria-level': String(row.depth + 1),
				'aria-posinset': String(index + 1),
				'aria-setsize': String(this.rows.length),
				'aria-checked': row.check === 'all' ? 'true' : row.check === 'some' ? 'mixed' : 'false',
				'aria-labelledby': labelId,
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
		const box = el.createEl('input', { cls: 'ttr-tree-check', attr: { type: 'checkbox', tabindex: '-1', 'aria-labelledby': labelId } });
		box.checked = row.check === 'all';
		box.indeterminate = row.check === 'some';
		box.disabled = row.checkDisabled;
		setIcon(el.createSpan({ cls: 'ttr-tree-icon', attr: { 'aria-hidden': 'true' } }), ICONS[row.kind]);
		el.createDiv({
			cls: 'tree-item-inner ttr-tree-label',
			text: row.label,
			attr: { id: labelId, title: row.detail ? `${row.path}\n${row.detail}` : row.path },
		});
		if (row.strength !== null) {
			const bar = el.createSpan({ cls: 'ttr-strength', attr: { title: `Strength ${Math.round(row.strength * 100)}%` } });
			bar.setCssProps({ '--ttr-strength': String(row.strength) });
			bar.createSpan({ cls: 'ttr-strength-fill' });
		}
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
			const top = index * this.pitch;
			const view = this.scroller.clientHeight;
			if (top < this.scroller.scrollTop) this.scroller.scrollTop = top;
			else if (top + this.pitch > this.scroller.scrollTop + view) this.scroller.scrollTop = top + this.pitch - view;
		}
		this.render();
		this.focusElement()?.focus({ preventScroll: true });
	}

	private focusElement(): HTMLElement | null {
		return this.spacer.querySelector<HTMLElement>('.ttr-tree-row.is-focused');
	}
}
