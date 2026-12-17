import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../core/settings';
import { SessionBar } from './session-bar';

vi.mock('obsidian', () => ({
	setIcon: () => {},
}));

interface FakeCreateOptions {
	cls?: string;
	text?: string;
	attr?: Record<string, string>;
}

class FakeBarElement {
	readonly tagName: string;
	readonly children: FakeBarElement[] = [];
	parentElement: FakeBarElement | null = null;
	id = '';
	textContent = '';
	disabled = false;
	private readonly attrs = new Map<string, string>();
	private readonly listeners = new Map<string, Array<() => void>>();

	constructor(tag: string) {
		this.tagName = tag.toUpperCase();
	}

	empty(): void {
		for (const child of this.children) child.parentElement = null;
		this.children.length = 0;
		this.textContent = '';
	}

	setAttribute(name: string, value: string): void {
		this.attrs.set(name, value);
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	createEl(tag: string, options?: FakeCreateOptions): FakeBarElement {
		return this.createChild(tag, options);
	}

	createDiv(options?: FakeCreateOptions): FakeBarElement {
		return this.createChild('div', options);
	}

	createSpan(options?: FakeCreateOptions): FakeBarElement {
		return this.createChild('span', options);
	}

	private createChild(tag: string, options?: FakeCreateOptions): FakeBarElement {
		const el = new FakeBarElement(tag);
		el.parentElement = this;
		if (options?.text !== undefined) el.textContent = options.text;
		if (options?.attr) {
			for (const [key, val] of Object.entries(options.attr)) el.setAttribute(key, val);
		}
		this.children.push(el);
		return el;
	}

	addEventListener(type: string, listener: () => void): void {
		const list = this.listeners.get(type) ?? [];
		list.push(listener);
		this.listeners.set(type, list);
	}

	click(): void {
		if (this.disabled) return;
		for (const listener of this.listeners.get('click') ?? []) listener();
	}

	allElements(): FakeBarElement[] {
		const out: FakeBarElement[] = [];
		const walk = (node: FakeBarElement): void => {
			for (const child of node.children) {
				out.push(child);
				walk(child);
			}
		};
		walk(this);
		return out;
	}
}

function findButtonByText(host: FakeBarElement, text: string): FakeBarElement | undefined {
	return host.allElements().find((el) => el.tagName === 'BUTTON' && el.textContent === text);
}

function findButtonByAriaLabel(host: FakeBarElement, label: string): FakeBarElement | undefined {
	return host.allElements().find((el) => el.tagName === 'BUTTON' && el.getAttribute('aria-label') === label);
}

function chipLabels(host: FakeBarElement): string[] {
	return host
		.allElements()
		.filter((el) => el.tagName === 'SPAN' && el.textContent.length > 0)
		.map((el) => el.textContent);
}

describe('SessionBar', () => {
	it('removes Typing line, Under line, and Below all controls across all typing styles while keeping Width and Spaces', () => {
		const host = new FakeBarElement('div');
		const onChange = vi.fn();
		const bar = new SessionBar(host as unknown as HTMLElement, { onChange });

		bar.update({ ...DEFAULT_SETTINGS, typingStyle: 'lines', level: 1 }, true);
		findButtonByAriaLabel(host, 'Matching options')?.click();

		for (const style of ['lines', 'words', 'race'] as const) {
			bar.update({ ...DEFAULT_SETTINGS, typingStyle: style }, true);
			const labels = chipLabels(host);
			expect(labels).not.toContain('Typing line');
			expect(findButtonByText(host, 'Inline')).toBeUndefined();
			expect(findButtonByText(host, 'Under line')).toBeUndefined();
			expect(findButtonByText(host, 'Below all')).toBeUndefined();
			expect(labels).toContain('Width');
			expect(labels).toContain('Spaces');
			expect(findButtonByText(host, 'Fit window')).toBeDefined();
			expect(findButtonByText(host, 'Narrow')).toBeDefined();
		}
	});

	it('retains Lines, Word box, Race styles and Copy, Fade, Hint levels for line style', () => {
		const host = new FakeBarElement('div');
		const onChange = vi.fn();
		const bar = new SessionBar(host as unknown as HTMLElement, { onChange });

		bar.update({ ...DEFAULT_SETTINGS, typingStyle: 'lines', level: 1 }, true);
		for (const label of ['Lines', 'Word box', 'Race', 'Copy', 'Fade', 'Hint']) {
			expect(findButtonByText(host, label)).toBeDefined();
		}

		findButtonByText(host, 'Fade')?.click();
		expect(onChange).toHaveBeenCalledWith({ level: 2 });

		findButtonByText(host, 'Word box')?.click();
		expect(onChange).toHaveBeenCalledWith({ typingStyle: 'words' });

		findButtonByText(host, 'Race')?.click();
		expect(onChange).toHaveBeenCalledWith({ typingStyle: 'race' });

		bar.update({ ...DEFAULT_SETTINGS, typingStyle: 'words', level: 1 }, true);
		expect(findButtonByText(host, 'Copy')).toBeUndefined();
		expect(findButtonByText(host, 'Fade')).toBeUndefined();
		expect(findButtonByText(host, 'Hint')).toBeUndefined();
	});

	it('shows Type Block as the active Include mode and disables other Include chips without changing their saved values', () => {
		const host = new FakeBarElement('div');
		const onChange = vi.fn();
		const bar = new SessionBar(host as unknown as HTMLElement, { onChange });
		bar.update({ ...DEFAULT_SETTINGS, includeTypeBlocks: true, typeHeadings: true, includeLists: true, includeCodeBlocks: true }, true);

		const typeBlock = findButtonByText(host, 'Type Block');
		const headings = findButtonByText(host, 'Headings');
		const lists = findButtonByText(host, 'Lists');
		const code = findButtonByText(host, 'Code');
		expect(typeBlock?.getAttribute('aria-pressed')).toBe('true');
		expect(typeBlock?.disabled).toBe(false);
		for (const chip of [headings, lists, code]) {
			expect(chip?.getAttribute('aria-pressed')).toBe('false');
			expect(chip?.disabled).toBe(true);
			chip?.click();
		}
		expect(onChange).not.toHaveBeenCalled();

		bar.update({ ...DEFAULT_SETTINGS, includeTypeBlocks: false, typeHeadings: true, includeLists: true, includeCodeBlocks: true }, true);
		expect(findButtonByText(host, 'Lists')?.getAttribute('aria-pressed')).toBe('true');
		expect(findButtonByText(host, 'Lists')?.disabled).toBe(false);
	});
});
