const MARGIN = 8;

/**
 * One shared tooltip, positioned with fixed coordinates so it is never clipped by a scrolling
 * container. It is a visual aid only; every cell also carries the same text as its aria-label.
 */
export class Tooltip {
	private readonly el: HTMLElement;

	constructor(parent: HTMLElement) {
		this.el = parent.createDiv({ cls: 'ttr-tip ttr-hidden', attr: { 'aria-hidden': 'true' } });
	}

	show(anchor: HTMLElement, lines: string[]): void {
		this.el.empty();
		lines.forEach((line, i) => this.el.createDiv({ cls: i === 0 ? 'ttr-tip-title' : 'ttr-tip-line', text: line }));
		this.el.removeClass('ttr-hidden');
		// A fixed element is positioned against the viewport unless an ancestor is transformed, in
		// which case it is positioned against that ancestor. Measure where (0, 0) really lands.
		this.el.setCssProps({ '--ttr-tip-x': '0px', '--ttr-tip-y': '0px' });
		const origin = this.el.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		const t = origin;
		const width = anchor.ownerDocument.defaultView?.innerWidth ?? 1000;
		const left = Math.min(Math.max(a.left + a.width / 2 - t.width / 2, MARGIN), Math.max(MARGIN, width - t.width - MARGIN));
		const above = a.top - t.height - MARGIN;
		const top = above >= MARGIN ? above : a.bottom + MARGIN;
		this.el.setCssProps({
			'--ttr-tip-x': `${Math.round(left - origin.left)}px`,
			'--ttr-tip-y': `${Math.round(top - origin.top)}px`,
		});
	}

	hide(): void {
		this.el.addClass('ttr-hidden');
	}

	destroy(): void {
		this.el.remove();
	}
}
