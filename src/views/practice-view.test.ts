import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../core/settings';
import type { PluginSettings } from '../core/settings';
import type { Chunk, SessionSummary } from '../core/types';
import { createLineSession } from '../modes/line/session';
import type { LineSession, LineSessionDeps } from '../modes/line/session';
import type { WorkspaceLeaf } from 'obsidian';
import type { PracticeServices } from './practice-view';
import { PracticeView } from './practice-view';
import { SessionBar } from './session-bar';
import { LineStage } from './stages/line-stage';
import type { StageHost } from './stages/stage';

interface FakeCreateOptions {
	cls?: string;
	text?: string;
	attr?: Record<string, string>;
}

class FakeClassList {
	private readonly tokens = new Set<string>();

	add(...classes: string[]): void {
		for (const item of classes) {
			for (const token of item.split(/\s+/)) {
				if (token) this.tokens.add(token);
			}
		}
	}

	remove(...classes: string[]): void {
		for (const item of classes) {
			for (const token of item.split(/\s+/)) this.tokens.delete(token);
		}
	}

	toggle(token: string, force?: boolean): boolean {
		const enable = force ?? !this.tokens.has(token);
		if (enable) this.tokens.add(token);
		else this.tokens.delete(token);
		return enable;
	}

	contains(token: string): boolean {
		return this.tokens.has(token);
	}

	toArray(): string[] {
		return [...this.tokens];
	}
}

class FakeElement {
	readonly tagName: string;
	readonly classList = new FakeClassList();
	readonly dataset: Record<string, string> = {};
	readonly style: Record<string, string> = {};
	readonly children: FakeElement[] = [];
	parentElement: FakeElement | null = null;
	textContent = '';
	value = '';
	disabled = false;
	focusCalls = 0;
	rectCalls = 0;
	scrollLeft = 0;
	clientWidthValue = 0;
	rectWidth = 0;
	rectHeight = 0;
	private readonly attrs = new Map<string, string>();
	private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();

	constructor(tag: string, readonly ownerDocument: FakeDocument) {
		this.tagName = tag.toUpperCase();
	}

	get firstChild(): FakeElement | null {
		return this.children[0] ?? null;
	}

	get nextSibling(): FakeElement | null {
		if (!this.parentElement) return null;
		const siblings = this.parentElement.children;
		const idx = siblings.indexOf(this);
		return idx >= 0 && idx + 1 < siblings.length ? (siblings[idx + 1] ?? null) : null;
	}

	get isConnected(): boolean {
		if (this === this.ownerDocument.body) return true;
		let cur = this.parentElement;
		while (cur) {
			if (cur === this.ownerDocument.body) return true;
			cur = cur.parentElement;
		}
		return false;
	}

	get clientWidth(): number {
		return this.clientWidthValue;
	}

	addClass(...classes: string[]): void {
		this.classList.add(...classes);
	}

	removeClass(...classes: string[]): void {
		this.classList.remove(...classes);
	}

	toggleClass(cls: string, force?: boolean): void {
		this.classList.toggle(cls, force);
	}

	hasClass(cls: string): boolean {
		return this.classList.contains(cls);
	}

	setText(text: string): void {
		this.textContent = text;
	}

	setCssProps(props: Record<string, string>): void {
		Object.assign(this.style, props);
	}

	setAttribute(name: string, value: string): void {
		this.attrs.set(name, value);
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	empty(): void {
		for (const child of this.children) child.parentElement = null;
		this.children.length = 0;
		this.textContent = '';
	}

	remove(): void {
		if (!this.parentElement) return;
		const idx = this.parentElement.children.indexOf(this);
		if (idx >= 0) this.parentElement.children.splice(idx, 1);
		this.parentElement = null;
	}

	appendChild<T extends FakeElement>(child: T): T {
		child.remove();
		child.parentElement = this;
		this.children.push(child);
		return child;
	}

	insertBefore<T extends FakeElement>(child: T, ref: FakeElement | null): T {
		if (!ref) return this.appendChild(child);
		child.remove();
		const idx = this.children.indexOf(ref);
		if (idx < 0) return this.appendChild(child);
		child.parentElement = this;
		this.children.splice(idx, 0, child);
		return child;
	}

	createEl(tag: string, options?: FakeCreateOptions): FakeElement {
		return this.createChild(tag, options);
	}

	createDiv(options?: FakeCreateOptions): FakeElement {
		return this.createChild('div', options);
	}

	createSpan(options?: FakeCreateOptions): FakeElement {
		return this.createChild('span', options);
	}

	private createChild(tag: string, options?: FakeCreateOptions): FakeElement {
		const el = this.ownerDocument.createElement(tag);
		if (options?.cls) el.addClass(options.cls);
		if (options?.text !== undefined) el.setText(options.text);
		if (options?.attr) {
			for (const [key, val] of Object.entries(options.attr)) el.setAttribute(key, val);
		}
		return this.appendChild(el);
	}

	addEventListener(type: string, listener: (ev: unknown) => void): void {
		const list = this.listeners.get(type) ?? [];
		list.push(listener);
		this.listeners.set(type, list);
	}

	dispatch(type: string, event: Record<string, unknown> = {}): void {
		const ev = { target: this, preventDefault: () => {}, stopPropagation: () => {}, ...event };
		for (const listener of this.listeners.get(type) ?? []) listener(ev);
		let cur = this.parentElement;
		while (cur) {
			for (const listener of cur.listeners.get(type) ?? []) listener(ev);
			cur = cur.parentElement;
		}
	}

	click(): void {
		this.focus();
		this.dispatch('click');
	}

	focus(): void {
		this.focusCalls += 1;
		this.ownerDocument.activeElement = this;
	}

	setSelectionRange(): void {}

	isShown(): boolean {
		return true;
	}

	getBoundingClientRect(): { width: number; height: number; top: number; bottom: number } {
		this.rectCalls += 1;
		return { width: this.rectWidth, height: this.rectHeight, top: 0, bottom: this.rectHeight };
	}

	querySelectorAll(selector: string): FakeElement[] {
		const matches: FakeElement[] = [];
		const match = (el: FakeElement): boolean => {
			if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
			return el.tagName === selector.toUpperCase();
		};
		const walk = (node: FakeElement): void => {
			for (const child of node.children) {
				if (match(child)) matches.push(child);
				walk(child);
			}
		};
		walk(this);
		return matches;
	}

	querySelector(selector: string): FakeElement | null {
		return this.querySelectorAll(selector)[0] ?? null;
	}
}

class FakeButtonElement extends FakeElement {}
class FakeInputElement extends FakeElement {}

class FakeDocument {
	readonly body: FakeElement;
	activeElement: FakeElement | null = null;
	hidden = false;

	constructor() {
		this.body = new FakeElement('body', this);
	}

	createElement(tag: string): FakeElement {
		const lower = tag.toLowerCase();
		if (lower === 'button') return new FakeButtonElement(lower, this);
		if (lower === 'input') return new FakeInputElement(lower, this);
		return new FakeElement(lower, this);
	}
}

vi.mock('obsidian', () => {
	class MockItemView {
		contentEl: HTMLElement;
		app: unknown;
		private intervals: number[] = [];

		constructor(readonly leaf: WorkspaceLeaf) {
			this.contentEl = document.body.createDiv();
			this.app = {
				vault: {
					on: () => ({}),
					getFileByPath: (path: string) => ({ path }),
				},
				workspace: {
					on: () => ({}),
					getLeaf: () => ({ openFile: async () => {} }),
				},
			};
		}

		register(): void {}
		registerEvent(): void {}
		registerDomEvent(el: HTMLElement, type: string, cb: (ev: never) => void): void {
			el.addEventListener(type, cb as unknown as EventListener);
		}
		registerInterval(id: number): number {
			this.intervals.push(id);
			return id;
		}
		async setState(): Promise<void> {}
	}

	class MockNotice {
		constructor(readonly message: string) {}
	}

	return {
		ItemView: MockItemView,
		Notice: MockNotice,
		setIcon: () => {},
	};
});

function installFakeDom(): { doc: FakeDocument; timers: Array<() => void> } {
	const doc = new FakeDocument();
	const timers: Array<() => void> = [];
	vi.stubGlobal('document', doc);
	vi.stubGlobal('HTMLElement', FakeElement);
	vi.stubGlobal('HTMLButtonElement', FakeButtonElement);
	vi.stubGlobal('HTMLInputElement', FakeInputElement);
	vi.stubGlobal('ResizeObserver', class {
		observe(): void {}
		disconnect(): void {}
	});
	vi.stubGlobal('window', {
		setInterval: (fn: () => void) => {
			timers.push(fn);
			return timers.length;
		},
		clearInterval: () => {},
		requestAnimationFrame: () => 0,
		getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }),
	});
	return { doc, timers };
}

function makeChunk(text: string, index = 0, over: Partial<Chunk> = {}): Chunk {
	return {
		id: `${over.notePath ?? 'note.md'}:${index}`,
		notePath: over.notePath ?? 'note.md',
		headingPath: over.headingPath ?? [],
		text,
		wordCount: text.split(/\s+/).filter(Boolean).length,
		keyTerms: [],
		contentHash: `hash-${index}`,
		index,
	};
}

function typeChars(session: LineSession, text: string): void {
	let value = session.snapshot().typed;
	for (const ch of text) {
		value += ch;
		session.typed(value);
		value = session.snapshot().typed;
	}
}

function makeDeps(): LineSessionDeps {
	let nowMs = Date.UTC(2026, 9, 22, 10, 0, 0);
	let ids = 0;
	return {
		now: () => {
			nowMs += 500;
			return nowMs;
		},
		newId: () => `session-${++ids}`,
		tzOffsetMinutes: () => 60,
	};
}

async function setupView(options: {
	chunks?: Chunk[];
	settings?: Partial<PluginSettings>;
	anotherRandom?: () => void;
} = {}): Promise<{
	view: PracticeView;
	doc: FakeDocument;
	timers: Array<() => void>;
	appended: SessionSummary[];
	updateSettings: (patch: Partial<PluginSettings>) => void;
	root: FakeElement;
	getSettings: () => PluginSettings;
}> {
	const { doc, timers } = installFakeDom();
	let currentSettings: PluginSettings = { ...DEFAULT_SETTINGS, minNoteWords: 1, ...options.settings };
	const subscribers = new Set<() => void>();
	const appended: SessionSummary[] = [];
	const chunks = options.chunks ?? [makeChunk('alpha bravo charlie delta echo')];

	const services: PracticeServices = {
		noteChunks: {
			chunksFor: async () => chunks,
		} as unknown as PracticeServices['noteChunks'],
		log: {
			append: async (summary: SessionSummary) => {
				appended.push(summary);
			},
		} as unknown as PracticeServices['log'],
		deps: makeDeps(),
		settings: {
			get: () => currentSettings,
			update: async (patch: Partial<PluginSettings>) => {
				currentSettings = { ...currentSettings, ...patch };
				for (const listener of subscribers) listener();
			},
			subscribe: (listener: () => void) => {
				subscribers.add(listener);
				return () => subscribers.delete(listener);
			},
		} as unknown as PracticeServices['settings'],
		anotherRandom: options.anotherRandom,
	};

	const leaf = { detach: vi.fn() } as unknown as WorkspaceLeaf;
	const view = new PracticeView(leaf, services);
	await view.onOpen();
	await view.setState({ path: 'note.md' }, { history: false });

	const root = view.contentEl as unknown as FakeElement;
	return {
		view,
		doc,
		timers,
		appended,
		root,
		getSettings: () => currentSettings,
		updateSettings: (patch) => {
			currentSettings = { ...currentSettings, ...patch };
		},
	};
}

function getActiveSession(view: PracticeView): LineSession {
	const session = (view as unknown as { session: LineSession | null }).session;
	if (!session) throw new Error('Expected active session');
	return session;
}

function findButton(root: FakeElement, text: string): FakeElement | undefined {
	return root.querySelectorAll('button').find((btn) => btn.textContent === text);
}

describe('Inline Copy layout geometry', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps an oversized Words token on the active input row and follows horizontal input scrolling without per-key geometry reads', async () => {
		const oversized = 'oversized-token-that-is-much-wider-than-a-narrow-pane';
		const { root, getSettings } = await setupView({
			chunks: [makeChunk(`${oversized} next words keep the line in Words layout`)],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});

		const input = root.querySelector('input');
		const row = input?.parentElement;
		const prompt = row?.querySelector('.ttr-prompt');
		expect(row?.classList.contains('ttr-inline-active')).toBe(true);
		expect(prompt?.querySelectorAll('.ttr-char').map((char) => char.textContent).join('')).toContain(oversized);
		expect(getSettings().lineLayout).toBe('words');

		if (!input || !row || !prompt) throw new Error('Expected Inline prompt and input');
		input.value = 'o';
		input.dispatch('input');
		row.rectCalls = 0;
		input.scrollLeft = 23;
		input.value = 'over';
		input.dispatch('input');

		expect(prompt.style['--ttr-inline-scroll']).toBe('23px');
		expect(row.rectCalls).toBe(0);
		expect(getSettings().lineLayout).toBe('words');
	});

	it('falls back to a pane-width session layout when Words rows wrap, without changing the saved preference', async () => {
		const words = Array.from({ length: 24 }, (_, i) => `word${i}`).join(' ');
		const { view, root, getSettings } = await setupView({
			chunks: [makeChunk(words)],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const initialLineCount = getActiveSession(view).snapshot().lines.length;
		const probe = root.querySelector('.ttr-probe');
		const probeChar = probe?.querySelector('span');
		if (!probe || !probeChar) throw new Error('Expected line measurement probe');
		probe.clientWidthValue = 150;
		probe.rectHeight = 20;
		probeChar.rectWidth = 640;
		for (const prompt of root.querySelectorAll('.ttr-prompt').filter((el) => !el.classList.contains('ttr-probe'))) {
			prompt.rectHeight = 45;
			prompt.textContent = words;
		}

		const stage = (view as unknown as { stage: LineStage }).stage;
		(stage as unknown as { guardOverflow(): void }).guardOverflow();

		expect((stage as unknown as { inlineWidthFallback: boolean }).inlineWidthFallback).toBe(true);
		expect(getSettings().lineLayout).toBe('words');
		expect(getActiveSession(view).snapshot().lines.length).toBeGreaterThan(initialLineCount);
	});

	it('retries Words after the pane grows and keeps typed progress through both layout changes', async () => {
		const words = Array.from({ length: 24 }, (_, i) => `word${i}`).join(' ');
		const { view, root, getSettings } = await setupView({
			chunks: [makeChunk(words)],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const session = getActiveSession(view);
		const input = root.querySelector('input');
		const probe = root.querySelector('.ttr-probe');
		const probeChar = probe?.querySelector('span');
		if (!input || !probe || !probeChar) throw new Error('Expected Inline input and line measurement probe');

		input.value = 'word0 ';
		input.dispatch('input');
		const narrowInitialLineCount = session.snapshot().lines.length;
		probe.clientWidthValue = 150;
		probe.rectHeight = 20;
		probeChar.rectWidth = 640;
		for (const prompt of root.querySelectorAll('.ttr-prompt').filter((el) => !el.classList.contains('ttr-probe'))) {
			prompt.rectHeight = 45;
			prompt.textContent = words;
		}
		const stage = (view as unknown as { stage: LineStage }).stage;
		(stage as unknown as { guardOverflow(): void }).guardOverflow();
		expect((stage as unknown as { inlineWidthFallback: boolean }).inlineWidthFallback).toBe(true);
		expect(session.snapshot().lines.length).toBeGreaterThan(narrowInitialLineCount);
		expect(session.document()[0]?.lines.map((line) => line.typed).join('')).toMatch(/^word0 /);

		probe.clientWidthValue = 6400;
		for (const prompt of root.querySelectorAll('.ttr-prompt').filter((el) => !el.classList.contains('ttr-probe'))) {
			prompt.rectHeight = 20;
		}
		(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = (cb) => {
			cb();
			return 1;
		};
		stage.scheduleRelayout();

		expect((stage as unknown as { inlineWidthFallback: boolean }).inlineWidthFallback).toBe(false);
		expect((stage as unknown as { layoutKey: string }).layoutKey).toBe('{"kind":"words"}');
		expect(session.document()[0]?.lines.map((line) => line.typed).join('')).toMatch(/^word0 /);
		expect(getSettings().lineLayout).toBe('words');
	});

	it('updates only the typed Inline character and caret between structural renders', async () => {
		const { view, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo')],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const input = root.querySelector('input');
		if (!input) throw new Error('Expected Inline input');
		input.value = 'a';
		input.dispatch('input');

		const stage = (view as unknown as { stage: LineStage }).stage;
		const sync = vi.spyOn(stage as unknown as { syncInlineDocument: (...args: unknown[]) => unknown }, 'syncInlineDocument');
		const bar = (view as unknown as { bar: SessionBar }).bar;
		const barRender = vi.spyOn(bar as unknown as { render: () => void }, 'render');
		const row = input.parentElement;
		const prompt = row?.querySelector('.ttr-prompt');
		const chars = prompt?.querySelectorAll('.ttr-char') ?? [];
		const firstChar = chars[0];
		const secondChar = chars[1];

		input.value = 'al';
		input.dispatch('input');

		expect(sync).not.toHaveBeenCalled();
		expect(barRender).not.toHaveBeenCalled();
		expect(input.parentElement).toBe(row);
		expect(prompt?.querySelectorAll('.ttr-char')[0]).toBe(firstChar);
		expect(prompt?.querySelectorAll('.ttr-char')[1]).toBe(secondChar);
		expect(firstChar?.classList.contains('ttr-correct')).toBe(true);
		expect(secondChar?.classList.contains('ttr-correct')).toBe(true);
	});
});

describe('LineStage.renderInlineReview', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('renders completed lines, mistakes, duplicate line IDs, and origins without creating an input or moving focus', () => {
		const { doc } = installFakeDom();
		const hostEl = doc.createElement('div');
		doc.body.appendChild(hostEl);
		const focusAnchor = doc.createElement('button');
		doc.body.appendChild(focusAnchor);
		focusAnchor.focus();
		const initialFocusCalls = focusAnchor.focusCalls;

		const afterRender = vi.fn();
		const stageHost: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', level: 1 }),
			session: () => null,
			level: () => 1,
			matchOptions: () => ({
				caseSensitive: false,
				punctuationStrict: false,
				backspace: true,
				stopOnError: false,
			}),
			column: () => null,
			renderChunkOrigin: (host, chunk) => {
				host.createDiv({ cls: 'ttr-path', text: `${chunk.notePath}:${chunk.headingPath.join('>')}` });
			},
			pace: () => 40,
			afterRender,
		};

		const session = createLineSession(
			[
				makeChunk('alpha bravo', 0, { notePath: 'a.md', headingPath: ['Intro'] }),
				makeChunk('charlie delta', 1, { notePath: 'a.md', headingPath: ['Intro'] }),
				makeChunk('alpha bravo', 2, { notePath: 'b.md', headingPath: ['Next'] }),
			],
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: { caseSensitive: false, punctuationStrict: false, backspace: true, stopOnError: false },
				thresholds: { minAccuracy: 0.7, minSeconds: 15 },
				dayStartsAt: 240,
				source: 'multi',
				level: 1,
			},
			makeDeps(),
		);
		typeChars(session, 'alpxa bravo');
		typeChars(session, 'charlie delta');
		typeChars(session, 'alpha bravo');

		const stage = new LineStage(stageHost);
		stage.renderInlineReview(hostEl as unknown as HTMLElement, session.document());

		expect(hostEl.querySelectorAll('input')).toHaveLength(0);
		expect(afterRender).not.toHaveBeenCalled();
		expect(doc.activeElement).toBe(focusAnchor);
		expect(focusAnchor.focusCalls).toBe(initialFocusCalls);

		const docSurface = hostEl.querySelector('.ttr-inline-doc');
		expect(docSurface).not.toBeNull();
		expect(docSurface?.classList.contains('ttr-lines')).toBe(true);

		// Only source/heading changes emit origin headers, not internal chunks under the same origin.
		const origins = hostEl.querySelectorAll('.ttr-inline-origin');
		expect(origins).toHaveLength(2);
		expect(origins[0]?.querySelector('.ttr-path')?.textContent).toBe('a.md:Intro');
		expect(origins[1]?.querySelector('.ttr-path')?.textContent).toBe('b.md:Next');

		const lines = hostEl.querySelectorAll('.ttr-inline-line');
		expect(lines).toHaveLength(3);
		expect(lines.map((row) => row.dataset.lineId)).toEqual(['0:0', '1:0', '2:0']);
		expect(lines.every((row) => row.classList.contains('ttr-inline-done'))).toBe(true);

		const firstChars = lines[0]?.querySelectorAll('.ttr-char') ?? [];
		expect(firstChars[3]?.classList.contains('ttr-wrong')).toBe(true);
		expect(firstChars[0]?.classList.contains('ttr-correct')).toBe(true);
		expect(firstChars[5]?.classList.contains('ttr-space')).toBe(true);
	});
});

describe('PracticeView Inline Copy results review', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('shows, hides, and reopens the completed Inline Copy document in the results view without altering summary or focus', async () => {
		const { view, doc, timers, appended, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo foxtrot golf hotel india juliet')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const session = getActiveSession(view);
		const inputEl = root.querySelector('input');
		expect(inputEl).not.toBeNull();
		inputEl!.value = 'alpxa bravo charlie delta echo ';
		inputEl!.dispatch('input');
		expect(session.snapshot().phase).toBe('typing');

		const secondInput = root.querySelector('input');
		expect(secondInput).toBe(inputEl);
		secondInput!.value = 'foxtrot golf hotel india juliet';
		secondInput!.dispatch('input');

		expect(session.snapshot().phase).toBe('finished');
		const summaryBefore = session.toSummary();
		expect(summaryBefore).not.toBeNull();

		// Results view keeps existing stats and actions, with review hidden by default.
		expect(root.querySelector('.ttr-results')).not.toBeNull();
		expect(root.querySelector('.ttr-grid')).not.toBeNull();
		expect(findButton(root, 'Practise again')).toBeDefined();
		expect(findButton(root, 'Close')).toBeDefined();

		const toggle = findButton(root, 'Review document');
		expect(toggle).toBeDefined();
		expect(toggle?.getAttribute('aria-expanded')).toBe('false');
		const reviewWrap = root.querySelector('.ttr-results')?.children.find((el) => el.classList.contains('ttr-hidden'));
		expect(reviewWrap).toBeDefined();

		// Open review: renders final character feedback, no input, focus stays on the toggle button.
		toggle!.click();
		expect(toggle?.textContent).toBe('Hide review');
		expect(toggle?.getAttribute('aria-expanded')).toBe('true');
		expect(reviewWrap?.classList.contains('ttr-hidden')).toBe(false);
		expect(doc.activeElement).toBe(toggle);
		expect(reviewWrap?.querySelectorAll('input')).toHaveLength(0);

		const chars = reviewWrap?.querySelectorAll('.ttr-char') ?? [];
		expect(chars[3]?.classList.contains('ttr-wrong')).toBe(true);
		expect(chars[0]?.classList.contains('ttr-correct')).toBe(true);

		// Background timer ticks on the results screen must not wipe or collapse the open review.
		for (const tick of timers) tick();
		expect(toggle?.textContent).toBe('Hide review');
		expect(reviewWrap?.classList.contains('ttr-hidden')).toBe(false);

		// Hide and reopen review: preserves the exact same content and character feedback.
		toggle!.click();
		expect(toggle?.textContent).toBe('Review document');
		expect(toggle?.getAttribute('aria-expanded')).toBe('false');
		expect(reviewWrap?.classList.contains('ttr-hidden')).toBe(true);

		toggle!.click();
		expect(toggle?.textContent).toBe('Hide review');
		expect(reviewWrap?.classList.contains('ttr-hidden')).toBe(false);
		expect(reviewWrap?.querySelectorAll('.ttr-char')[3]?.classList.contains('ttr-wrong')).toBe(true);

		// Session summary metrics and persisted session log are unchanged by reviewing.
		const summaryAfter = session.toSummary();
		expect(summaryAfter).not.toBeNull();
		expect({ ...summaryAfter!, sessionId: summaryBefore!.sessionId }).toEqual(summaryBefore);
		expect(appended).toHaveLength(1);
		expect(appended[0]).toMatchObject({
			netWpm: summaryBefore!.netWpm,
			rawWpm: summaryBefore!.rawWpm,
			accuracy: summaryBefore!.accuracy,
			activeSeconds: summaryBefore!.activeSeconds,
			chunks: summaryBefore!.chunks,
		});
	});

	it('renders partial Inline Copy sessions finished from pause without creating an input', async () => {
		const { view, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo foxtrot golf hotel india juliet')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const session = getActiveSession(view);
		const inputEl = root.querySelector('input');
		inputEl!.value = 'alpxa bravo charlie delta echo ';
		inputEl!.dispatch('input');
		session.pause();
		(view as unknown as { renderOverlay(snap: ReturnType<LineSession['snapshot']>): void }).renderOverlay(session.snapshot());

		const finishBtn = findButton(root, 'Finish session');
		expect(finishBtn).toBeDefined();
		finishBtn!.click();

		const toggle = findButton(root, 'Review document');
		expect(toggle).toBeDefined();
		toggle!.click();

		const docEl = root.querySelector('.ttr-inline-doc');
		expect(docEl).not.toBeNull();
		expect(docEl?.querySelectorAll('input')).toHaveLength(0);

		const lines = docEl?.querySelectorAll('.ttr-inline-line') ?? [];
		expect(lines).toHaveLength(2);
		expect(lines[0]?.classList.contains('ttr-inline-done')).toBe(true);
		expect(lines[0]?.querySelectorAll('.ttr-char')[3]?.classList.contains('ttr-wrong')).toBe(true);
		expect(lines[1]?.querySelectorAll('.ttr-char').every((ch) => ch.classList.contains('ttr-pending'))).toBe(true);
	});

	it('keeps results and review intact when layout chips in SessionBar change after completion', async () => {
		const { root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const inputEl = root.querySelector('input');
		inputEl!.value = 'alpha bravo charlie delta echo';
		inputEl!.dispatch('input');

		const gearBtn = root.querySelector('.ttr-bar-gear');
		expect(gearBtn).not.toBeNull();
		gearBtn!.click();

		const underChip = findButton(root, 'Under line');
		expect(underChip).toBeDefined();
		underChip!.click();
		await Promise.resolve();
		await Promise.resolve();

		expect(root.querySelector('.ttr-results')).not.toBeNull();
		expect(root.querySelector('.ttr-column')?.classList.contains('ttr-fit')).toBe(false);
		const toggle = findButton(root, 'Review document');
		expect(toggle).toBeDefined();
		toggle!.click();
		expect(root.querySelector('.ttr-inline-doc')).not.toBeNull();
	});

	it('discards previous review state when starting a new session', async () => {
		const { view, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const firstInput = root.querySelector('input');
		firstInput!.value = 'alpxa bravo charlie delta echo';
		firstInput!.dispatch('input');

		const toggle = findButton(root, 'Review document');
		toggle!.click();
		expect(root.querySelector('.ttr-inline-doc')).not.toBeNull();

		const again = findButton(root, 'Practise again');
		again!.click();
		await Promise.resolve();
		await Promise.resolve();

		expect(root.querySelector('.ttr-results')).toBeNull();
		expect(findButton(root, 'Review document')).toBeUndefined();
		expect(findButton(root, 'Hide review')).toBeUndefined();
		expect(getActiveSession(view).snapshot().phase).toBe('ready');
	});

	it.each([
		{ label: 'Under Copy', settings: { inputPosition: 'under' as const, level: 1 as const } },
		{ label: 'Below Copy', settings: { inputPosition: 'below' as const, level: 1 as const } },
		{ label: 'Inline Fade', settings: { inputPosition: 'inline' as const, level: 2 as const } },
		{ label: 'Inline Hint', settings: { inputPosition: 'inline' as const, level: 3 as const } },
		{ label: 'Words mode', settings: { typingStyle: 'words' as const, inputPosition: 'inline' as const, level: 1 as const } },
	])('does not show the Inline Copy review affordance for $label', async ({ settings }) => {
		const { view, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo')],
			settings,
		});

		const session = getActiveSession(view);
		if (settings.typingStyle === 'words') {
			session.typed('alpha ');
		} else {
			typeChars(session, 'alpha bravo charlie delta echo');
		}
		session.finish();
		(view as unknown as { showResults(): void }).showResults();

		expect(root.querySelector('.ttr-results')).not.toBeNull();
		expect(findButton(root, 'Review document')).toBeUndefined();
		expect(root.querySelector('.ttr-inline-doc')).toBeNull();
	});

	it('keeps empty/no-summary Inline Copy results valid without throwing or offering an empty review', async () => {
		const { view, appended, root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const session = getActiveSession(view);
		session.finish();
		(view as unknown as { showResults(): void }).showResults();

		expect(session.toSummary()).toBeNull();
		expect(appended).toHaveLength(0);
		expect(root.querySelector('.ttr-results')).not.toBeNull();
		expect(root.querySelectorAll('p').some((p) => p.textContent === 'Nothing was typed, so nothing was saved.')).toBe(true);
		expect(findButton(root, 'Review document')).toBeUndefined();
		expect(findButton(root, 'Practise again')).toBeDefined();
		expect(findButton(root, 'Close')).toBeDefined();
	});
});
