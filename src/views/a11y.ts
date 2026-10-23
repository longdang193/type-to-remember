let counter = 0;

/**
 * Name an element from text in the page. Obsidian turns every aria-label into a hover tooltip, so
 * labels that are not meant to pop up are given with aria-labelledby instead.
 */
export function labelBy(target: HTMLElement, label: HTMLElement): void {
	if (!label.id) label.id = `ttr-label-${++counter}`;
	target.setAttribute('aria-labelledby', label.id);
}

/** Add visually hidden text next to an element and use it as the element's name. */
export function labelWithHiddenText(target: HTMLElement, text: string): void {
	const host = target.parentElement;
	if (!host) return;
	labelBy(target, host.createSpan({ cls: 'ttr-sr-only', text }));
}
