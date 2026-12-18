import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	CHECKPOINT_PIPELINE_KEY,
	CHECKPOINT_SCHEMA_VERSION,
	checkpointConfigKey,
	fingerprintMarkdown,
	freezeCheckpointSummary,
} from '../core/checkpoint';
import type { AttemptCheckpoint, CheckpointConfig } from '../core/checkpoint';
import { chunkSections } from '../core/chunk/chunk';
import { hashText } from '../core/chunk/hash';
import { extractSections } from '../core/extract/extract';
import { DEFAULT_SETTINGS, toExtractOptions, toMatchOptions } from '../core/settings';
import type { PluginSettings } from '../core/settings';
import type { Chunk, SessionSummary } from '../core/types';
import { createLineSession } from '../modes/line/session';
import type { LineSession, LineSessionDeps } from '../modes/line/session';
import type { FileAdapter } from '../storage/adapter';
import { MemoryAdapter } from '../storage/adapter';
import { CheckpointStore } from '../storage/checkpoint-store';
import type { CheckpointTimerHost } from '../storage/checkpoint-store';
import { SessionLog } from '../storage/session-log';
import type { WorkspaceLeaf } from 'obsidian';
import type { PracticeServices } from './practice-view';
import { PracticeView } from './practice-view';
import { SessionBar } from './session-bar';
import { LineStage } from './stages/line-stage';
import type { StageHost } from './stages/stage';
import type { InlineDocumentAnchor } from './stages/inline-document';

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
	scrollTop = 0;
	clientWidthValue = 0;
	rectWidth = 0;
	rectHeight = 0;
	rectTop = 0;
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

	getAttributeNames(): string[] {
		return [...this.attrs.keys()];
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
		return { width: this.rectWidth, height: this.rectHeight, top: this.rectTop, bottom: this.rectTop + this.rectHeight };
	}

	closest(selector: string): FakeElement | null {
		const matches = (el: FakeElement): boolean => (
			selector.startsWith('.') ? el.classList.contains(selector.slice(1)) : el.tagName === selector.toUpperCase()
		);
		if (matches(this)) return this;
		let cur: FakeElement | null = this.parentElement;
		while (cur) {
			if (matches(cur)) return cur;
			cur = cur.parentElement;
		}
		return null;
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

const mockState = vi.hoisted(() => ({
	notices: [] as string[],
	renderMarkdownCalls: [] as Array<{ markdown: string; sourcePath: string; component: unknown }>,
	renderMarkdownReject: false,
	loadedComponents: 0,
	unloadedComponents: 0,
}));

vi.mock('obsidian', () => {
	class MockComponent {
		loaded = false;
		load(): void {
			this.loaded = true;
			mockState.loadedComponents += 1;
		}
		unload(): void {
			if (this.loaded) {
				this.loaded = false;
				mockState.unloadedComponents += 1;
			}
		}
	}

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
		constructor(readonly message: string) {
			mockState.notices.push(message);
		}
	}

	const MarkdownRenderer = {
		render: async (_app: unknown, markdown: string, el: HTMLElement, sourcePath: string, component: unknown): Promise<void> => {
			mockState.renderMarkdownCalls.push({ markdown, sourcePath, component });
			if (mockState.renderMarkdownReject) throw new Error('render failed');
			el.setText(markdown);
		},
	};

	return {
		Component: MockComponent,
		ItemView: MockItemView,
		MarkdownRenderer,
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
	let value = session.snapshot().inputValue;
	for (const ch of text) {
		value += ch;
		session.typed(value);
		value = session.snapshot().inputValue;
	}
}

function typeInView(input: FakeElement, text: string): void {
	for (const ch of text) {
		input.value += ch;
		input.dispatch('input');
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
	markdown?: string;
	notePath?: string;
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
	const notePath = options.notePath ?? 'note.md';
	const chunks = options.chunks;

	const services: PracticeServices = {
		noteChunks: {
			chunksFor: async (file: { path: string }) => {
				if (chunks) return chunks;
				if (options.markdown !== undefined) {
					return chunkSections(extractSections(options.markdown, toExtractOptions(currentSettings)), file.path);
				}
				return [makeChunk('alpha bravo charlie delta echo')];
			},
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
	if (options.markdown !== undefined) {
		(view.app as unknown as { vault: { cachedRead: (file: { path: string }) => Promise<string> } }).vault.cachedRead = async () => options.markdown!;
	}
	await view.onOpen();
	await view.setState({ path: notePath }, { history: false });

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

function getActiveCanonicalPosition(view: PracticeView): { chunkIndex: number; offset: number } | null {
	return (view as unknown as { activeCanonicalPosition(): { chunkIndex: number; offset: number } | null }).activeCanonicalPosition();
}

function findButton(root: FakeElement, text: string): FakeElement | undefined {
	return root.querySelectorAll('button').find((btn) => btn.textContent === text);
}

describe('Inline Copy layout geometry', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps one native input stable while an oversized Words prompt progresses without geometry reads', async () => {
		const oversized = 'oversized-token-that-is-much-wider-than-a-narrow-pane';
		const { root, getSettings } = await setupView({
			chunks: [makeChunk(`${oversized} next words keep the line in Words layout`)],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});

		const input = root.querySelector('input');
		const inputHost = input?.parentElement;
		const row = root.querySelector('.ttr-inline-active');
		const prompt = row?.querySelector('.ttr-prompt');
		expect(row?.classList.contains('ttr-inline-active')).toBe(true);
		expect(prompt?.querySelectorAll('.ttr-char').map((char) => char.textContent).join('')).toContain(oversized);
		expect(getSettings().lineLayout).toBe('words');

		if (!input || !row || !prompt || !inputHost) throw new Error('Expected Inline prompt and input');
		input.value = 'o';
		input.dispatch('input');
		row.rectCalls = 0;
		input.value = 'over';
		input.dispatch('input');

		expect(row.rectCalls).toBe(0);
		expect(input.parentElement).toBe(inputHost);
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
		const inputHost = input.parentElement;
		const activeRow = root.querySelector('.ttr-inline-active');
		const prompt = activeRow?.querySelector('.ttr-prompt');
		const chars = prompt?.querySelectorAll('.ttr-char') ?? [];
		const firstChar = chars[0];
		const secondChar = chars[1];
		const nextChar = chars[2];

		input.value = 'al';
		input.dispatch('input');

		expect(sync).not.toHaveBeenCalled();
		expect(barRender).not.toHaveBeenCalled();
		expect(input.parentElement).toBe(inputHost);
		expect(inputHost?.classList.contains('ttr-inline-doc')).toBe(true);
		expect(prompt?.querySelectorAll('.ttr-char')[0]).toBe(firstChar);
		expect(prompt?.querySelectorAll('.ttr-char')[1]).toBe(secondChar);
		expect(firstChar?.classList.contains('ttr-correct')).toBe(true);
		expect(secondChar?.classList.contains('ttr-correct')).toBe(true);
		expect(nextChar?.classList.contains('ttr-inline-caret-before')).toBe(true);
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

		expect(findButton(root, 'Under line')).toBeUndefined();
		expect(findButton(root, 'Below all')).toBeUndefined();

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

function readStyles(): string {
	const here = dirname(fileURLToPath(import.meta.url));
	return readFileSync(resolve(here, '../../styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

function ruleBody(css: string, selector: string): string {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = css.match(new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
	if (!match?.[2]) throw new Error(`Expected CSS rule for "${selector}"`);
	return match[2];
}

function hexToRgb(hex: string): [number, number, number] {
	return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function mixRgb(a: [number, number, number], b: [number, number, number], weightA: number): [number, number, number] {
	return [
		Math.round(a[0] * weightA + b[0] * (1 - weightA)),
		Math.round(a[1] * weightA + b[1] * (1 - weightA)),
		Math.round(a[2] * weightA + b[2] * (1 - weightA)),
	];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
	const channel = (v: number): number => {
		const srgb = v / 255;
		return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
	const l1 = relativeLuminance(a);
	const l2 = relativeLuminance(b);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Inline Copy contrast and focus styling', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps Inline pending text muted yet readable and distinct from correct text in light and dark themes', () => {
		const css = readStyles();
		const pendingRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-pending');
		const correctRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-correct');

		expect(correctRule).toContain('color: var(--text-normal)');
		const mixMatch = pendingRule.match(/color:\s*color-mix\(in srgb,\s*var\(--text-normal\)\s*(\d+(?:\.\d+)?)%,\s*var\(--background-primary\)\)/);
		if (!mixMatch?.[1]) throw new Error(`Expected color-mix pending rule, got: ${pendingRule}`);
		const weight = Number(mixMatch[1]) / 100;

		const themes = [
			{ name: 'light', bg: hexToRgb('#ffffff'), normal: hexToRgb('#222222') },
			{ name: 'dark', bg: hexToRgb('#1e1e1e'), normal: hexToRgb('#dadada') },
		];
		for (const theme of themes) {
			const pending = mixRgb(theme.normal, theme.bg, weight);
			expect(contrastRatio(pending, theme.bg), `${theme.name} pending vs bg`).toBeGreaterThanOrEqual(4.5);
			expect(contrastRatio(pending, theme.normal), `${theme.name} pending vs correct`).toBeGreaterThanOrEqual(2);
		}
	});

	it('does not dim completed Inline lines and keeps wrong-character non-color cues', () => {
		const css = readStyles();
		expect(css).not.toMatch(/\.ttr-inline-line\.ttr-inline-done\s*\{[^}]*opacity:/);

		const wrongRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-wrong');
		expect(wrongRule).toContain('color: var(--text-error)');
		expect(wrongRule).toContain('text-decoration: underline');

		const wrongSpaceDotRule = ruleBody(css, '.ttr-inline-doc .ttr-space.ttr-wrong::after');
		expect(wrongSpaceDotRule).toContain('border-radius: 0');
		expect(wrongSpaceDotRule).toContain('rotate(45deg)');
		expect(wrongSpaceDotRule).not.toContain('display:');

		const plainWrongSpaceRule = ruleBody(css, '.ttr-plain-spaces .ttr-inline-doc .ttr-space.ttr-wrong');
		expect(plainWrongSpaceRule).toContain('box-shadow:');
	});

	it('uses a distinct character caret and active-sentence underline without a row-start cue', () => {
		const css = readStyles();
		const caretRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-inline-caret-before');
		expect(caretRule).toContain('box-shadow: inset 1px 0 var(--text-accent)');
		const activeRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-inline-sentence-active');
		expect(activeRule).toContain('text-decoration: underline');
		const wrongActiveRule = ruleBody(css, '.ttr-inline-doc .ttr-char.ttr-wrong.ttr-inline-sentence-active');
		expect(wrongActiveRule).toContain('text-decoration-color: var(--text-error)');
		expect(css).not.toContain('box-shadow: inset 2px 0 var(--interactive-accent)');
		const inlineMarker = ruleBody(css, '.ttr-sentence-anchor-inline');
		expect(inlineMarker).toContain('width: 1.6rem');
		const inlineMarkerButton = ruleBody(css, '.ttr-ui.ttr-ui .ttr-inline-doc button.ttr-sentence-btn-inline');
		expect(inlineMarkerButton).toContain('left: 0');

		const inlineInputFocusRule = ruleBody(css, '.ttr-practice .ttr-input.ttr-inline-input:focus');
		expect(inlineInputFocusRule).toContain('border-color: transparent');
		expect(inlineInputFocusRule).toContain('outline: none');
		expect(inlineInputFocusRule).toContain('caret-color: transparent');

		const inlineHoverRule = ruleBody(css, '.ttr-practice .ttr-inline-input:hover');
		expect(inlineHoverRule).toContain('background: transparent');
		expect(inlineHoverRule).toContain('border-color: transparent');

		const focusedHoverRule = ruleBody(css, '.ttr-practice .ttr-input.ttr-inline-input:hover:focus');
		expect(focusedHoverRule).toContain('background: transparent');
		expect(focusedHoverRule).toContain('box-shadow: none');
	});

	it('keeps an active source heading at normal text contrast', () => {
		const css = readStyles();
		const activeHeadingRule = ruleBody(css, '.ttr-doc-heading .ttr-inline-line.ttr-inline-active .ttr-prompt');
		expect(activeHeadingRule).toContain('color: var(--text-normal)');
	});

	it('leaves shared character styles for Under, Below, Fade, and Hint unchanged', () => {
		const css = readStyles();
		const sharedPending = ruleBody(css, '.ttr-char.ttr-pending');
		const sharedCorrect = ruleBody(css, '.ttr-char.ttr-correct');
		const sharedWrong = ruleBody(css, '.ttr-char.ttr-wrong');
		const sharedFaded = ruleBody(css, '.ttr-char.ttr-faded');

		expect(sharedPending.trim()).toBe('color: var(--text-muted);');
		expect(sharedCorrect.trim()).toBe('color: var(--text-normal);');
		expect(sharedWrong.trim()).toBe('color: var(--text-error);');
		expect(sharedFaded.trim()).toBe('opacity: 0.12;');
	});

	it('retains character state classes on completed Inline lines and keeps Fade and Hint masked in Inline', async () => {
		const { root } = await setupView({
			chunks: [makeChunk('alpha bravo charlie delta echo foxtrot golf hotel india juliet')],
			settings: { inputPosition: 'inline', level: 1 },
		});

		const firstInput = root.querySelector('input');
		if (!firstInput) throw new Error('Expected Inline input');
		firstInput.value = 'alpxa_bravo charlie delta echo ';
		firstInput.dispatch('input');

		const docEl = root.querySelector('.ttr-inline-doc');
		expect(docEl).not.toBeNull();
		const lines = docEl?.querySelectorAll('.ttr-inline-line') ?? [];
		expect(lines.length).toBeGreaterThanOrEqual(2);
		expect(lines[0]?.classList.contains('ttr-inline-done')).toBe(true);
		expect(lines[1]?.classList.contains('ttr-inline-active')).toBe(true);

		const doneChars = lines[0]?.querySelectorAll('.ttr-char') ?? [];
		expect(doneChars[0]?.classList.contains('ttr-correct')).toBe(true);
		expect(doneChars[3]?.classList.contains('ttr-wrong')).toBe(true);
		expect(doneChars[5]?.classList.contains('ttr-space')).toBe(true);
		expect(doneChars[5]?.classList.contains('ttr-wrong')).toBe(true);

		const activeChars = lines[1]?.querySelectorAll('.ttr-char') ?? [];
		expect(activeChars.every((ch) => ch.classList.contains('ttr-pending'))).toBe(true);

		for (const settings of [
			{ inputPosition: 'inline' as const, level: 2 as const },
			{ inputPosition: 'inline' as const, level: 3 as const },
		]) {
			const other = await setupView({
				chunks: [makeChunk('alpha bravo charlie delta echo')],
				settings,
			});
			expect(other.root.querySelector('.ttr-inline-line')).not.toBeNull();
		}
	});
});

describe('Source-aware Inline Copy document and review', () => {
	beforeEach(() => {
		mockState.notices = [];
		mockState.renderMarkdownCalls = [];
		mockState.renderMarkdownReject = false;
		mockState.loadedComponents = 0;
		mockState.unloadedComponents = 0;
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('renders ordered H1-H6, paragraphs, excluded blocks via MarkdownRenderer, static query blocks, and no heading duplication', async () => {
		const markdown = [
			'---',
			'title: Hidden Frontmatter',
			'---',
			'<!-- hidden html comment -->',
			'# Main **Title**',
			'',
			'First *prose* paragraph with [link](https://example.test).',
			'',
			'```ts',
			'const code = 1;',
			'```',
			'',
			'```dataview',
			'TABLE file.name',
			'```',
			'',
			'$$',
			'E = mc^2',
			'$$',
			'',
			'> [!note] Callout',
			'> Read-only callout.',
			'',
			'> Read-only quote.',
			'',
			'- list item',
			'',
			'| A | B |',
			'| --- | --- |',
			'| 1 | 2 |',
			'',
			'![img](diagram.png)',
			'',
			'---',
			'',
			'### Empty H3',
			'###### Sub Heading',
			'',
			'Final line  ',
			'after break.',
		].join('\n');

		const { view, root } = await setupView({
			markdown,
			notePath: 'folder/source.md',
			settings: {
				inputPosition: 'inline',
				level: 1,
				includeLists: false,
				includeQuotes: false,
				includeCallouts: false,
				includeTables: false,
				includeMath: false,
				includeCodeBlocks: false,
			},
		});

		const docEl = root.querySelector('.ttr-inline-doc');
		expect(docEl).not.toBeNull();
		// Single-note source document must not duplicate headings with origin headers.
		expect(root.querySelectorAll('.ttr-inline-origin')).toHaveLength(0);

		const blockTags = docEl?.children.map((el) => `${el.tagName}:${el.classList.toArray().join('.')}`) ?? [];
		expect(blockTags[0]).toContain('H1:');
		expect(blockTags[1]).toContain('P:');
		expect(blockTags.some((t) => t.includes('ttr-doc-code'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-query'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-math'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-callout'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-quote'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-list'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-table'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-image'))).toBe(true);
		expect(blockTags.some((t) => t.startsWith('HR:'))).toBe(true);
		expect(blockTags.some((t) => t.includes('ttr-doc-h3'))).toBe(true);
		expect(blockTags.some((t) => t.includes('H6:') && t.includes('ttr-doc-h6'))).toBe(true);

		// Excluded content has zero .ttr-char spans and query blocks are never passed to MarkdownRenderer.
		for (const ro of docEl?.querySelectorAll('.ttr-doc-readonly') ?? []) {
			expect(ro.querySelectorAll('.ttr-char')).toHaveLength(0);
		}
		expect(mockState.renderMarkdownCalls.some((c) => c.sourcePath === 'folder/source.md' && c.markdown.includes('const code = 1;'))).toBe(true);
		expect(mockState.renderMarkdownCalls.some((c) => c.markdown.includes('TABLE file.name'))).toBe(false);
		expect(docEl?.querySelector('.ttr-doc-query')?.querySelector('code')?.textContent).toContain('TABLE file.name');

		// Typeable heading and inline styles appear once with proper style classes.
		const h1Chars = docEl?.querySelector('.ttr-doc-h1')?.querySelectorAll('.ttr-char') ?? [];
		expect(h1Chars.map((c) => c.textContent).join('')).toBe('Main Title');
		expect(h1Chars.some((c) => c.classList.contains('ttr-style-strong'))).toBe(true);

		const p1 = docEl?.querySelector('.ttr-doc-paragraph');
		const p1Chars = p1?.querySelectorAll('.ttr-char') ?? [];
		expect(p1Chars.some((c) => c.classList.contains('ttr-style-em'))).toBe(true);
		expect(p1Chars.some((c) => c.classList.contains('ttr-style-link'))).toBe(false);
		expect(mockState.renderMarkdownCalls.some((call) => call.markdown.includes('[link](https://example.test)') && call.sourcePath === 'folder/source.md')).toBe(true);

		// Component lifecycle unloads when the view closes.
		expect(mockState.loadedComponents).toBeGreaterThan(0);
		await view.onClose();
		expect(mockState.unloadedComponents).toBe(mockState.loadedComponents);
	});

	it('advances typing across paragraph boundaries and supports Backspace across segment boundaries without giving excluded content credit', async () => {
		const markdown = [
			'First paragraph.',
			'',
			'```js',
			'excludedCode();',
			'```',
			'',
			'Second paragraph.',
		].join('\n');

		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: false },
		});

		const session = getActiveSession(view);
		const paragraphs = root.querySelectorAll('.ttr-doc-paragraph');
		expect(paragraphs).toHaveLength(2);

		// Type the headingless first paragraph plus the synthetic join space through the stable input.
		const input = root.querySelector('input');
		if (!input) throw new Error('Expected Inline input');
		const inputHost = root.querySelector('.ttr-lines');
		expect(input.parentElement).toBe(inputHost);
		expect(paragraphs[0]?.querySelector('input')).toBeNull();

		input.value = 'First paragraph. ';
		input.dispatch('input');

		// The visual caret advances across the read-only code block while input ownership stays stable.
		expect(input.parentElement).toBe(inputHost);
		expect(paragraphs[1]?.querySelector('input')).toBeNull();
		expect(input.value).toBe('');

		// Backspace at segment 2 start moves back to paragraph 1.
		input.dispatch('keydown', { key: 'Backspace' });
		expect(input.parentElement).toBe(inputHost);
		expect(input.value).toBe('');
		expect(session.snapshot().typed).toBe('First paragraph. ');
		expect(session.snapshot().autoConsumedOffsets).toContain(15);
	});

	it('renders source-aware completed review with structure, feedback, no input, and lifecycle cleanup', async () => {
		const markdown = [
			'# Review Heading',
			'',
			'Alpha **bravo** charlie.',
			'',
			'```ts',
			'const stayReadOnly = true;',
			'```',
		].join('\n');

		const { view, doc, root } = await setupView({
			markdown,
			notePath: 'notes/review.md',
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: false },
		});

		const input = root.querySelector('input')!;
		input.value = 'Review Heading';
		input.dispatch('input');
		input.value = 'Alpxa bravo charlie.';
		input.dispatch('input');

		expect(getActiveSession(view).snapshot().phase).toBe('finished');
		findButton(root, 'Finish session')!.click();
		const toggle = findButton(root, 'Review document')!;
		expect(toggle).toBeDefined();
		toggle.click();

		const reviewHost = root.querySelector('.ttr-results')?.children.find((el) => el.querySelector('.ttr-inline-doc') !== null);
		expect(reviewHost).toBeDefined();
		expect(doc.activeElement).toBe(toggle);
		expect(reviewHost?.querySelectorAll('input')).toHaveLength(0);
		expect(reviewHost?.querySelector('.ttr-doc-h1')?.querySelectorAll('.ttr-char').map((c) => c.textContent).join('')).toBe('Review Heading');
		expect(reviewHost?.querySelector('.ttr-doc-code')?.querySelectorAll('.ttr-char')).toHaveLength(0);

		const paraChars = reviewHost?.querySelector('.ttr-doc-paragraph')?.querySelectorAll('.ttr-char') ?? [];
		expect(paraChars[3]?.classList.contains('ttr-wrong')).toBe(true);
		expect(paraChars[0]?.classList.contains('ttr-correct')).toBe(true);

		const loadedBeforeClose = mockState.loadedComponents;
		await view.onClose();
		expect(mockState.unloadedComponents).toBe(loadedBeforeClose);
	});

	it('keeps unsupported inline HTML local to its semantic block and preserves Inline settings', async () => {
		const markdown = 'Intro with <span>unsupported html</span> stays practicable.';
		const { view, root, getSettings } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 1 },
		});

		expect(getSettings().inputPosition).toBe('inline');
		expect(root.querySelector('.ttr-inline-doc')).not.toBeNull();
		expect(root.querySelector('.ttr-inline-fallback-notice')).toBeNull();
		expect(mockState.notices.some((msg) => msg.includes('Under line'))).toBe(false);
		expect(root.querySelector('.ttr-doc-paragraph')?.querySelectorAll('.ttr-char').map((el) => el.textContent).join('')).toContain('unsupported html');

		// All eligible text remains practicable without dropping or duplicating; completed review stays read-only.
		const session = getActiveSession(view);
		typeChars(session, 'Intro with unsupported html stays practicable.');
		expect(session.snapshot().phase).toBe('finished');
		(view as unknown as { showResults(): void }).showResults();
		const review = findButton(root, 'Review document');
		expect(review).toBeDefined();
		review?.click();
		const reviewDoc = root.querySelector('.ttr-results')?.querySelector('.ttr-inline-doc');
		expect(reviewDoc?.querySelectorAll('input')).toHaveLength(0);
		expect(reviewDoc?.querySelectorAll('.ttr-sentence-btn')).toHaveLength(0);

		// Fade level stays unchanged without fallback notices.
		mockState.notices = [];
		const fade = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 2 },
		});
		expect(fade.root.querySelector('.ttr-inline-fallback-notice')).toBeNull();
		expect(mockState.notices).toHaveLength(0);
	});

	it('falls back safely to Under layout if MarkdownRenderer throws on a read-only block', async () => {
		mockState.renderMarkdownReject = true;
		const markdown = '# Title\n\nEligible prose here.\n\n```ts\nconst x = 1;\n```';
		const { root, getSettings } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: false },
		});
		await Promise.resolve();
		await Promise.resolve();

		expect(getSettings().inputPosition).toBe('inline');
		expect(root.querySelector('.ttr-inline-doc')).not.toBeNull();
		expect(root.querySelector('.ttr-input')).not.toBeNull();
		expect(mockState.notices.some((msg) => msg.includes('Under line'))).toBe(false);
	});
});

describe('Source-aware Inline sentence practice markers', () => {
	beforeEach(() => {
		mockState.notices = [];
		mockState.renderMarkdownCalls = [];
		mockState.renderMarkdownReject = false;
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('places the focused caret at a mid-paragraph sentence after reflow and retains surrounding structure', async () => {
		const targetSentence = 'See for contrast.';
		const paragraph = 'TEST is a **connection-oriented** protocol. It uses a three-way handshake: SYN, SYN-ACK, then ACK, so both sides agree on initial sequence numbers before any data flows. See [[UDP|the other protocol]] for contrast.';
		const markdown = [
			'# Networking',
			'',
			'## TCP',
			'',
			paragraph,
			'',
			'- Reliable delivery through acknowledgements',
			'- Ordered delivery through sequence numbers',
			'- Congestion control to protect the network',
			'',
			'## UDP',
			'',
			'TEST2 is connectionless and has no handshake, no ordering and no retransmission, which makes it fast and light. It suits DNS lookups, video calls and games where a late packet is worse than a lost one.',
		].join('\n');
		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'fit', level: 1, includeLists: true },
		});

		const probe = root.querySelector('.ttr-probe')!;
		const probeChar = probe.querySelector('span')!;
		probe.rectHeight = 20;
		probeChar.rectWidth = 640; // 10px per character
		probe.clientWidthValue = 1300; // the target shares a wrapped line beginning at "initial sequence"
		(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = (cb) => {
			cb();
			return 1;
		};
		const stage = (view as unknown as { stage: LineStage }).stage;
		stage.scheduleRelayout();
		expect(getActiveSession(view).snapshot().lines.length).toBeGreaterThan(1);

		const originalSession = getActiveSession(view);
		const originalText = originalSession.snapshot().chunk?.text ?? '';
		const expectedOffset = originalText.indexOf(targetSentence);
		const targetButton = root.querySelectorAll('.ttr-sentence-btn')
			.find((button) => button.getAttribute('aria-label') === `Go to sentence: ${targetSentence}`);
		expect(expectedOffset).toBeGreaterThan(0);
		expect(targetButton).toBeDefined();
		const markers = (stage as unknown as { sourceDoc: { markers: Array<{ id: string; ranges: Array<{ lineId: string; lineIndex: number; lineCharStart: number }> }> } }).sourceDoc.markers;
		const targetAnchor = markers.find((anchor) => anchor.id === targetButton?.dataset.sentenceAnchorId);
		expect(targetAnchor?.ranges[0]?.lineIndex).toBeGreaterThan(0);
		expect(targetAnchor?.ranges[0]?.lineCharStart).toBeGreaterThan(0);
		const targetLine = getActiveSession(view).document().flatMap((chunk) => chunk.lines).find((line) => line.id === targetAnchor?.ranges[0]?.lineId);
		expect(targetLine?.text.startsWith('initial sequence')).toBe(true);
		targetButton?.click();

		// startFocusedAttempt keeps the mounted stage; give its projected layout the same measurable pane width.
		const projectionStage = (view as unknown as { stage: LineStage }).stage;
		const projectionProbe = root.querySelector('.ttr-probe')!;
		const projectionProbeChar = projectionProbe.querySelector('span')!;
		projectionProbe.rectHeight = 20;
		projectionProbeChar.rectWidth = 640;
		projectionProbe.clientWidthValue = 1300;
		projectionStage.scheduleRelayout();

		const position = (view as unknown as { activeCanonicalPosition(): { chunkIndex: number; offset: number } | null }).activeCanonicalPosition();
		expect(getActiveSession(view)).toBe(originalSession);
		expect(position?.offset).toBe(expectedOffset);
		const activeSentenceChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-sentence-active'));
		expect(activeSentenceChars.map((char) => char.textContent).join('')).toBe(targetSentence);
		expect(activeSentenceChars[0]?.textContent).toBe('S');
		expect(activeSentenceChars[0]?.classList.contains('ttr-inline-caret-before')).toBe(true);
		const visualCaretChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-caret-before'));
		expect(visualCaretChars.map((char) => char.textContent)).toEqual(['S']);
		expect(root.querySelectorAll('.ttr-doc-heading')).toHaveLength(3);
		expect(root.querySelectorAll('.ttr-doc-list-item')).toHaveLength(3);
	});

	it('does not keep the previous sentence underlined at its exclusive end', async () => {
		const { root } = await setupView({
			markdown: 'One. Two.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const input = root.querySelector('input');
		if (!input) throw new Error('Expected Inline input');
		input.value = 'One.';
		input.dispatch('input');

		let activeChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-sentence-active'));
		expect(activeChars).toHaveLength(0);

		input.value = 'One. ';
		input.dispatch('input');
		activeChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-sentence-active'));
		expect(activeChars.map((char) => char.textContent).join('')).toBe('Two.');
	});

	it('maps a Unicode cursor to the next code point and keeps the native input anchored', async () => {
		const { root } = await setupView({
			markdown: 'A🌍B.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const input = root.querySelector('input');
		const inputHost = input?.parentElement;
		if (!input) throw new Error('Expected Inline input');
		input.value = 'A🌍';
		input.dispatch('input');

		const active = root.querySelector('.ttr-inline-active');
		const chars = active?.querySelectorAll('.ttr-char') ?? [];
		expect(chars.map((char) => char.textContent).join('')).toBe('A🌍B.');
		expect(chars[2]?.classList.contains('ttr-inline-caret-before')).toBe(true);
		expect(chars[0]?.classList.contains('ttr-correct')).toBe(true);
		expect(chars[1]?.classList.contains('ttr-correct')).toBe(true);
		expect(input.parentElement).toBe(inputHost);
	});

	it('renders subtle accessible sentence buttons with tooltips for German abbreviations, Unicode, and duplicates', async () => {
		const markdown = [
			'# Einführung',
			'',
			'Das ist z. B. ein Satz mit Dr. Müller bzw. Café 🌍. Gleicher Satz! Gleicher Satz!',
			'',
			'Gleicher Satz!',
		].join('\n');

		const { root } = await setupView({
			markdown,
			notePath: 'de/sample.md',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});

		const buttons = root.querySelectorAll('.ttr-sentence-btn');
		expect(buttons).toHaveLength(5);

		for (const btn of buttons) {
			expect(btn.tagName).toBe('BUTTON');
			expect(btn.getAttribute('type')).toBe('button');
			expect(btn.getAttribute('aria-label')).toMatch(/^Go to sentence: /);
			expect(btn.getAttribute('title')).toBe(btn.getAttribute('aria-label'));
			expect(btn.textContent).toBe('');
			expect(btn.dataset.sentenceAnchorId).toBeTruthy();
		}

		expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
			'Go to sentence: Einführung',
			'Go to sentence: Das ist z. B. ein Satz mit Dr. Müller bzw\u2026',
			'Go to sentence: Gleicher Satz!',
			'Go to sentence: Gleicher Satz!',
			'Go to sentence: Gleicher Satz!',
		]);

		// All three identical "Gleicher Satz!" occurrences have distinct source-grounded anchor IDs.
		const duplicateIds = buttons.slice(2).map((b) => b.dataset.sentenceAnchorId);
		expect(new Set(duplicateIds).size).toBe(3);

		// First sentence in heading and first paragraph use gutter markers; mid-line sentence uses inline marker.
		expect(buttons[0]?.classList.contains('ttr-sentence-btn-gutter')).toBe(true);
		expect(buttons[1]?.classList.contains('ttr-sentence-btn-gutter')).toBe(true);
	});

	it('activates the selected sentence in the full document and focuses its input', async () => {
		const markdown = [
			'Erster Satz bleibt oben. Zweiter Satz folgt direkt danach.',
			'',
			'Dritter Satz ist weiter unten im Dokument.',
		].join('\n');

		const { view, doc, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});

		const session = getActiveSession(view);
		const sourceChunkTexts = session.document().map((item) => item.chunk.text);
		const input = root.querySelector('input')!;
		input.value = 'Erst';
		input.dispatch('input');

		const buttons = root.querySelectorAll('.ttr-sentence-btn');
		expect(buttons).toHaveLength(3);
		buttons[2]!.click();
		const focused = getActiveSession(view);
		expect(focused).toBe(session);
		expect(focused.document().map((item) => item.chunk.text)).toEqual(sourceChunkTexts);
		expect((view as unknown as { documentProgress: { activeSentenceId: string | null } }).documentProgress.activeSentenceId)
			.toBe(buttons[2]?.dataset.sentenceAnchorId);
		expect(doc.activeElement).toBe(root.querySelector('input'));
		expect(root.querySelectorAll('.ttr-sentence-practise')).toHaveLength(0);
	});

	it('activates piece-local sentence markers when fine provenance is unavailable', async () => {
		const text = 'First sentence. Second sentence.';
		const { view, doc, root } = await setupView({
			chunks: [makeChunk(text)],
			markdown: text,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const buttons = root.querySelectorAll('.ttr-sentence-btn');
		expect(root.querySelector('.ttr-doc-fallback')?.getAttribute('aria-label')).toContain('without exact Markdown source mapping');
		expect(buttons).toHaveLength(2);
		expect(buttons[1]?.dataset.pieceId).toBeTruthy();
		expect(buttons[1]?.dataset.sourceStart).toBeUndefined();
		buttons[1]!.click();
		expect(getActiveSession(view).snapshot().chunk?.text).toBe(text);
		expect(getActiveCanonicalPosition(view)?.offset).toBe(text.indexOf('Second sentence.'));
		expect(doc.activeElement).toBe(root.querySelector('input'));
	});

	it('preserves semantic sentence anchor identity across viewport resize and reflow', async () => {
		const markdown = [
			'Dieser erste Satz ist bewusst lang genug für mehrere Zeilen beim Umbruch im schmalen Bereich.',
			'',
			'Zweiter Satz. Zweiter Satz.',
		].join('\n');

		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'fit', level: 1 },
		});

		const probe = root.querySelector('.ttr-probe')!;
		const probeChar = probe.querySelector('span')!;
		probe.rectHeight = 20;
		probeChar.rectWidth = 640; // 10px per char

		// Narrow layout (250px -> ~21 cells)
		probe.clientWidthValue = 250;
		(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = (cb) => {
			cb();
			return 1;
		};
		const stage = (view as unknown as { stage: LineStage }).stage;
		stage.scheduleRelayout();

		const narrowLineCount = getActiveSession(view).snapshot().lines.length;
		const narrowIds = root.querySelectorAll('.ttr-sentence-btn').map((b) => b.dataset.sentenceAnchorId);
		expect(narrowLineCount).toBeGreaterThan(3);
		expect(narrowIds).toHaveLength(3);
		expect(new Set(narrowIds).size).toBe(3);

		// Wide layout (2000px -> ~196 cells)
		probe.clientWidthValue = 2000;
		stage.scheduleRelayout();

		const wideLineCount = getActiveSession(view).snapshot().lines.length;
		const wideButtons = root.querySelectorAll('.ttr-sentence-btn');
		const wideIds = wideButtons.map((b) => b.dataset.sentenceAnchorId);

		expect(wideLineCount).toBeLessThan(narrowLineCount);
		expect(wideIds).toEqual(narrowIds);
		// Second duplicate sentence is now mid-line on the same segment as the first duplicate sentence.
		expect(wideButtons[2]?.classList.contains('ttr-sentence-btn-inline')).toBe(true);
	});

	it('renders one <li> per source list item and keeps continuation segments under the same bullet', async () => {
		const markdown = [
			'### Main features',
			'',
			'- Reliable delivery through acknowledgements',
			'- Ordered delivery through sequence numbers',
			'- Congestion control to protect the network',
		].join('\n');

		const { view, doc, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, includeLists: true, typeHeadings: false },
		});

		const session = getActiveSession(view);
		expect(session.snapshot().chunk?.text).toBe(
			'Reliable delivery through acknowledgements Ordered delivery through sequence numbers Congestion control to protect the network',
		);
		expect(session.snapshot().lines).toEqual([
			'Reliable delivery through acknowledgements Ordered delivery through sequence ',
			'numbers Congestion control to protect the network',
		]);

		const listEl = root.querySelector('.ttr-doc-list');
		expect(listEl?.tagName).toBe('UL');
		const items = listEl?.querySelectorAll('li') ?? [];
		expect(items).toHaveLength(3);

		const itemTexts = items.map((li) =>
			li.querySelectorAll('.ttr-char').map((c) => c.textContent).join(''),
		);
		expect(itemTexts).toEqual([
			'Reliable delivery through acknowledgements ',
			'Ordered delivery through sequence numbers ',
			'Congestion control to protect the network',
		]);

		// Item 2 spans two typing segments, both grouped inside the second <li>.
		const item2Segs = items[1]?.querySelectorAll('.ttr-inline-line') ?? [];
		expect(item2Segs).toHaveLength(2);
		expect(item2Segs[0]?.querySelectorAll('.ttr-char').map((c) => c.textContent).join('')).toBe('Ordered delivery through sequence ');
		expect(item2Segs[1]?.querySelectorAll('.ttr-char').map((c) => c.textContent).join('')).toBe('numbers ');

		// Each source list item has one gutter sentence marker; continuation segment does not get a second gutter button.
		const listButtons = listEl?.querySelectorAll('.ttr-sentence-btn') ?? [];
		expect(listButtons).toHaveLength(3);
		expect(listButtons.every((btn) => btn.classList.contains('ttr-sentence-btn-gutter'))).toBe(true);
		expect(items[1]?.querySelectorAll('.ttr-sentence-btn')).toHaveLength(1);

		// Typing across the Words line boundary keeps the active input inside item 2's second segment under the same <li>.
		const input = root.querySelector('input')!;
		const inputHost = root.querySelector('.ttr-lines');
		expect(input.parentElement).toBe(inputHost);
		expect(items[0]?.querySelector('input')).toBeNull();
		input.value = 'Reliable delivery through acknowledgements ';
		input.dispatch('input');
		expect(input.parentElement).toBe(inputHost);
		expect(item2Segs[0]?.querySelector('input')).toBeNull();
		expect(item2Segs[0]?.classList.contains('ttr-inline-active')).toBe(true);

		input.value = 'Ordered delivery through sequence ';
		input.dispatch('input');
		expect(input.parentElement).toBe(inputHost);
		expect(item2Segs[1]?.querySelector('input')).toBeNull();
		expect(items[1]?.querySelector('input')).toBeNull();
		expect(item2Segs[1]?.classList.contains('ttr-inline-active')).toBe(true);
		expect(item2Segs[0]?.classList.contains('ttr-inline-done')).toBe(true);

		input.value = 'num';
		input.dispatch('input');
		expect(item2Segs[1]?.querySelectorAll('.ttr-char').slice(0, 3).every((c) => c.classList.contains('ttr-correct'))).toBe(true);

		// Complete remaining text and verify completed review also keeps 3 <li> items.
		input.value = 'numbers ';
		input.dispatch('input');
		input.value = 'Congestion control to protect the network';
		input.dispatch('input');
		expect(session.snapshot().phase).toBe('finished');

		const toggle = findButton(root, 'Review document')!;
		toggle.click();
		const reviewList = root.querySelector('.ttr-results')?.querySelector('.ttr-doc-list');
		const reviewItems = reviewList?.querySelectorAll('li') ?? [];
		expect(reviewItems).toHaveLength(3);
		expect(reviewItems[1]?.querySelectorAll('.ttr-inline-line')).toHaveLength(2);
		expect(reviewItems[1]?.querySelectorAll('.ttr-char').map((c) => c.textContent).join('')).toBe(
			'Ordered delivery through sequence numbers ',
		);
		expect(doc.activeElement).toBe(toggle);
	});

	it('keeps one <li> per source list item across Fit width reflow and preserves sentence activation', async () => {
		const markdown = [
			'- First list item stays together',
			'- Ordered delivery through sequence numbers continues under the second bullet',
		].join('\n');

		const { view, doc, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'fit', level: 1, includeLists: true },
		});

		const probe = root.querySelector('.ttr-probe')!;
		const probeChar = probe.querySelector('span')!;
		probe.rectHeight = 20;
		probeChar.rectWidth = 640; // 10px per char
		probe.clientWidthValue = 220; // ~18 cells -> splits each list item across multiple typing segments
		(window as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = (cb) => {
			cb();
			return 1;
		};
		const stage = (view as unknown as { stage: LineStage }).stage;
		stage.scheduleRelayout();

		const listEl = root.querySelector('.ttr-doc-list')!;
		const narrowItems = listEl.querySelectorAll('li');
		expect(narrowItems).toHaveLength(2);
		expect(narrowItems[1]?.querySelectorAll('.ttr-inline-line').length).toBeGreaterThan(1);

		// Reflow back to wide keeps the same 2 <li> elements without stale list rows.
		probe.clientWidthValue = 1600;
		stage.scheduleRelayout();
		const wideItems = listEl.querySelectorAll('li');
		expect(wideItems).toHaveLength(2);
		expect(wideItems[1]?.querySelectorAll('.ttr-char').map((c) => c.textContent).join('')).toBe(
			'Ordered delivery through sequence numbers continues under the second bullet',
		);

		// Sentence marker on the second list item still activates a focused attempt at item 2.
		const item2Btn = wideItems[1]?.querySelector('.ttr-sentence-btn');
		expect(item2Btn).not.toBeNull();
		item2Btn!.click();
		expect(getActiveSession(view).snapshot().chunk?.text).toContain(
			'Ordered delivery through sequence numbers continues under the second bullet',
		);
		expect(getActiveCanonicalPosition(view)?.offset).toBe(
			getActiveSession(view).snapshot().chunk?.text.indexOf('Ordered delivery through sequence numbers'),
		);
		expect(doc.activeElement).toBe(root.querySelector('input'));
	});
});

describe('exclusive Type Block practice', () => {
	it('shows the specific non-blocking empty message when no Type Block exists', async () => {
		const { root } = await setupView({
			markdown: 'This ordinary note has no selected learning block.',
			settings: { includeTypeBlocks: true },
		});
		const message = root.querySelector('.ttr-message');
		expect(message?.querySelector('h3')?.textContent).toBe('No Type Blocks found in this note.');
		expect(message?.querySelector('p')?.textContent).toBe('Disable Type Block to practise normal document content.');
		expect(root.querySelectorAll('button').some((button) => button.textContent === 'Type Block')).toBe(true);
		expect(root.querySelector('input')).toBeNull();
	});

	it('keeps a short nonempty Type Block eligible below the ordinary whole-note minimum', async () => {
		const { view, root } = await setupView({
			markdown: 'Ordinary context stays excluded.\n\n```ad-type\nOne short sentence.\n```',
			settings: {
				includeTypeBlocks: true,
				minNoteWords: 20,
				includeCodeBlocks: true,
				includeLists: false,
			},
		});
		expect(root.querySelector('.ttr-message')).toBeNull();
		expect(getActiveSession(view).snapshot().chunk?.text).toBe('One short sentence.');
		const doc = root.querySelector('.ttr-inline-doc');
		expect(doc?.querySelectorAll('.ttr-doc-code')).toHaveLength(0);
		expect(doc?.querySelectorAll('.ttr-doc-paragraph').some((paragraph) =>
			paragraph.querySelectorAll('.ttr-char').map((character) => character.textContent).join('') === 'One short sentence.',
		)).toBe(true);
		expect(doc?.querySelectorAll('.ttr-doc-readonly').some((block) =>
			block.textContent.includes('Ordinary context stays excluded.') && block.querySelectorAll('.ttr-char').length === 0,
		)).toBe(true);
		expect(root.querySelector('.ttr-results')).toBeNull();
	});
});

describe('Exact-code keyboard controls', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps multiline exact-code sentence incomplete until every eligible line is complete', async () => {
		const markdown = '```ts\nconst a = 1;\n\nconst b = 2;\n```';
		const { view } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: true, codeBlockMode: 'exact' },
		});
		const session = getActiveSession(view);
		const state = view as unknown as {
			stage: LineStage;
			originalChunks: Chunk[];
			matchOptions: ReturnType<typeof toMatchOptions>;
			anchorBounds(main: LineSession, anchor: InlineDocumentAnchor): Array<{ chunkIndex: number; startOffset: number; endOffset: number }>;
			isAnchorComplete(main: LineSession, anchor: InlineDocumentAnchor): boolean;
			documentProgress: { activeSentenceId: string | null; ranges: Array<{ rangeId: string; chunkId: string; startOffset: number; endOffset: number; typed: string; completed: boolean }> };
		};
		const built = (state.stage as unknown as { sourceDoc: { status: 'ready'; markers: InlineDocumentAnchor[] } }).sourceDoc;
		const marker = built.markers[0];
		const chunk = state.originalChunks[0];
		if (!marker || !chunk) throw new Error('Expected an exact-code block marker and chunk');
		const bounds = state.anchorBounds(session, marker);
		expect(bounds).toHaveLength(2);

		const progress = bounds.map((bound) => ({
			rangeId: `${chunk.id}:${bound.startOffset}:${bound.endOffset}`,
			chunkId: chunk.id,
			startOffset: bound.startOffset,
			endOffset: bound.endOffset,
			typed: chunk.text.slice(bound.startOffset, bound.endOffset),
			completed: true,
		}));
		state.documentProgress = { activeSentenceId: null, ranges: progress.slice(0, 1) };
		expect(state.isAnchorComplete(session, marker)).toBe(false);

		state.documentProgress.ranges = progress;
		expect(state.isAnchorComplete(session, marker)).toBe(true);

		state.documentProgress.ranges = progress.map((range) => ({
			...range,
			typed: range.typed.replace(' ', ''),
		}));
		state.matchOptions = { ...state.matchOptions, stopOnError: false };
		expect(state.isAnchorComplete(session, marker)).toBe(false);
	});

	it('activates the first required indentation column when clicking an exact-code marker', async () => {
		const { view, root } = await setupView({
			markdown: 'Prose first.\n\n```ts\n    let x = 1;\n```',
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: true, codeBlockMode: 'exact' },
		});
		const codeMarker = root.querySelectorAll('.ttr-sentence-btn').at(-1)!;
		codeMarker.click();
		expect(getActiveSession(view).snapshot().chunk?.text).toContain('    let x = 1;');
		expect(getActiveCanonicalPosition(view)?.offset).toBe('Prose first.\n'.length);
	});

	it('uses Tab for sentence navigation and exposes an explicit chunk restart control', async () => {
		const markdown = '```ts\n    let x = 1;\n```';
		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', level: 1, includeCodeBlocks: true, codeBlockMode: 'exact' },
		});
		const session = getActiveSession(view);
		const input = root.querySelector('input')!;
		const restart = root.querySelector('.ttr-restart-chunk')!;
		expect(restart.getAttribute('aria-label')).toBe('Restart chunk');
		expect(restart.classList.contains('ttr-hidden')).toBe(false);
		const restartSpy = vi.spyOn(session, 'restartChunk');
		const originalInput = input.value;
		input.dispatch('keydown', { key: 'Tab' });
		expect(session.snapshot().typed).toBe(originalInput);
		expect(restartSpy).not.toHaveBeenCalled();
		restart.click();
		expect(restartSpy).toHaveBeenCalledOnce();
		expect(session.snapshot().typed).toBe('');
	});
});

describe('focused sentence attempts', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('starts typing at the selected sentence from its single accessible marker', async () => {
		mockState.renderMarkdownCalls = [];
		const markdown = 'Erster Satz bleibt oben. Zweiter Satz folgt direkt danach. Dritter Satz beendet den Absatz.\n\n> Read-only quote.';
		const { view, doc, root, appended } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, includeQuotes: false },
		});
		const main = getActiveSession(view);
		const input = root.querySelector('input')!;
		const mountedInput = input;
		const renderedReadOnlyBlockCount = mockState.renderMarkdownCalls.length;
		expect(renderedReadOnlyBlockCount).toBeGreaterThan(0);
		input.value = 'Erst';
		input.dispatch('input');
		const action = root.querySelectorAll('.ttr-sentence-btn')[1];
		expect(action?.getAttribute('aria-label')).toBe('Go to sentence: Zweiter Satz folgt direkt danach.');
		action?.click();

		const focused = getActiveSession(view);
		expect(focused).toBe(main);
		expect(focused.snapshot().chunk?.text).toBe('Erster Satz bleibt oben. Zweiter Satz folgt direkt danach. Dritter Satz beendet den Absatz.');
		expect(getActiveCanonicalPosition(view)?.offset).toBe(markdown.indexOf('Zweiter Satz'));
		expect(focused.document()[0]?.lines[0]?.charStates.slice(0, 4)).toEqual(['correct', 'correct', 'correct', 'correct']);
		expect(root.querySelector('input')).toBe(mountedInput);
		expect(doc.activeElement).toBe(mountedInput);
		expect(mockState.renderMarkdownCalls).toHaveLength(renderedReadOnlyBlockCount);
		expect(root.querySelectorAll('.ttr-sentence-practise')).toHaveLength(0);
		expect(appended).toHaveLength(0);
	});

	it('uses Tab and Shift+Tab for unfinished sentences while preserving the mounted input and partial input', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const input = root.querySelector('input')!;
		const initial = getActiveSession(view);
		input.dispatch('keydown', { key: 'Tab', shiftKey: true });
		expect(getActiveSession(view)).toBe(initial);

		input.value = 'Fir';
		input.dispatch('input');
		input.dispatch('keydown', { key: 'Tab' });
		expect(getActiveSession(view)).toBe(initial);
		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. '.length);
		expect(root.querySelector('input')).toBe(input);

		input.value = 'Sec';
		input.dispatch('input');
		input.dispatch('keydown', { key: 'Tab', shiftKey: true });
		expect(getActiveCanonicalPosition(view)?.offset).toBe('Fir'.length);
		expect(input.value).toBe('Fir');
		expect(root.querySelector('input')).toBe(input);

		const paused = getActiveSession(view);
		paused.pause();
		const preventDefault = vi.fn();
		input.dispatch('keydown', { key: 'Tab', preventDefault });
		expect(preventDefault).not.toHaveBeenCalled();
		expect(getActiveSession(view)).toBe(paused);
	});

	it('skips an already completed sentence during sequential typing in a focused projection', async () => {
		const { view, root } = await setupView({
			markdown: 'Sentence one. Sentence two. Sentence three. Sentence four. Sentence five.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const input = root.querySelector('input')!;
		const markers = root.querySelectorAll('.ttr-sentence-btn') as FakeButtonElement[];
		markers[3]!.click();
		input.value = 'Sentence four.';
		input.dispatch('input');
		markers[1]!.click();
		input.value = '';
		typeInView(input, 'Sentence two. Sentence three. ');
		expect(getActiveCanonicalPosition(view)?.offset).toBe('Sentence one. Sentence two. Sentence three. Sentence four. '.length);
		expect(root.querySelector('input')).toBe(input);
		expect((view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } })
			.documentProgress.ranges).toContainEqual(expect.objectContaining({ typed: 'Sentence four.', completed: true }));
	});

	it('keeps an unfinished active sentence focused until every character is entered', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		typeChars(getActiveSession(view), 'Second sentence.');
		root.querySelectorAll('.ttr-sentence-btn')[0]?.click();
		const state = view as unknown as { documentProgress: { activeSentenceId: string | null; ranges: Array<{ typed: string; completed: boolean }> } };
		expect(state.documentProgress.activeSentenceId).toBe(root.querySelectorAll('.ttr-sentence-btn')[0]?.dataset.sentenceAnchorId);
		const input = root.querySelector('input')!;
		input.value = 'F';
		input.dispatch('input');

		expect(getActiveCanonicalPosition(view)?.offset).toBe(1);
		expect(root.querySelector('.ttr-results')).toBeNull();
		expect(state.documentProgress.ranges).not.toContainEqual(expect.objectContaining({ typed: 'F', completed: true }));

		input.value = 'First sentence.';
		input.dispatch('input');
		expect(root.querySelector('input')).toBe(input);
		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. Second sentence. '.length);
	});

	it('does not complete or skip a focused sentence after one character', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input')!;
		input.value = 'S';
		input.dispatch('input');

		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. '.length + 1);
		expect(root.querySelector('.ttr-results')).toBeNull();
		root.querySelectorAll('.ttr-sentence-btn')[2]?.click();
		const ranges = (view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } }).documentProgress.ranges;
		expect(ranges).toContainEqual(expect.objectContaining({ typed: 'S', completed: false }));
	});

	it.each([true, false])('distinguishes unfinished and correctable markers (Stop on error: %s)', async (stopOnError) => {
		const { root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, stopOnError },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input')!;
		input.value = 'Xecond sentence.';
		input.dispatch('input');

		const marker = root.querySelectorAll('.ttr-sentence-btn')[1]!;
		expect(marker.disabled).toBe(false);
		expect(marker.classList.contains('ttr-sentence-correctable')).toBe(!stopOnError);
		expect(root.querySelector('.ttr-results')).toBeNull();
	});

	it.each([true, false])('does not complete a focused sentence with a missing suffix (stopOnError=%s)', async (stopOnError) => {
		const { root } = await setupView({
			markdown: 'First sentence. Second sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, stopOnError },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input')!;
		input.value = 'Second sentnce.';
		input.dispatch('input');

		expect(root.querySelectorAll('.ttr-sentence-btn')[1]?.disabled).toBe(false);
		expect(root.querySelector('.ttr-results')).toBeNull();
	});

	it('restores overlapping sentence edits and allows backspace without losing completed neighbors', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence. Fourth sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		typeChars(getActiveSession(view), 'First sentence. ');
		root.querySelectorAll('.ttr-sentence-btn')[2]?.click();
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input')!;
		input.value = 'Second';
		input.dispatch('input');
		input.dispatch('keydown', { key: 'Backspace' });
		input.value = 'Secon';
		input.dispatch('input');
		root.querySelectorAll('.ttr-sentence-btn')[3]?.click();

		const progress = (view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } }).documentProgress;
		expect(progress.ranges).toContainEqual(expect.objectContaining({ typed: 'First sentence.', completed: true }));
		expect(progress.ranges).toContainEqual(expect.objectContaining({ typed: 'Secon', completed: false }));
		expect(root.querySelectorAll('.ttr-sentence-btn')[0]?.disabled).toBe(true);
	});

	it('supersedes a partial with deletion to empty while preserving completed neighbors', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		typeChars(getActiveSession(view), 'First sentence. ');
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input')!;
		input.value = 'Second';
		input.dispatch('input');
		input.value = '';
		input.dispatch('input');
		root.querySelectorAll('.ttr-sentence-btn')[2]?.click();

		const ranges = (view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } }).documentProgress.ranges;
		expect(ranges).toContainEqual(expect.objectContaining({ typed: 'First sentence.', completed: true }));
		expect(ranges).toContainEqual(expect.objectContaining({ typed: '', completed: false }));
	});

	it('keeps Unicode feedback aligned to expected source character widths', async () => {
		const { view, root } = await setupView({
			markdown: '😀 alpha. Next sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[0]?.click();
		const input = root.querySelector('input')!;
		input.value = 'x';
		input.dispatch('input');
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();

		const surface = (view as unknown as { documentSurface(): Array<{ lines: Array<{ charStates: string[] }> }> }).documentSurface();
		const states = surface[0]?.lines.flatMap((line) => line.charStates) ?? [];
		expect(states[0]).toBe('wrong');
		expect(states[1]).toBe('pending');
	});

	it('restores auto-consumed punctuation with neutral document feedback after navigation', async () => {
		const { view, root } = await setupView({
			markdown: 'Alpha, beta continues. Next sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, punctuationStrict: false },
		});
		const input = root.querySelector('input')!;
		input.value = 'Alpha b';
		input.dispatch('input');
		const markers = root.querySelectorAll('.ttr-sentence-btn');
		markers[1]?.click();
		markers[0]?.click();

		const surface = (view as unknown as { documentSurface(): Array<{ lines: Array<{ charStates: string[] }> }> }).documentSurface();
		const states = surface[0]?.lines.flatMap((line) => line.charStates) ?? [];
		expect(states[5]).toBe('pending');
		expect(states.slice(0, 5).every((state) => state === 'correct')).toBe(true);
	});

	it('updates canonical character feedback and clears it after backspace in a marker-selected sentence', async () => {
		const { root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = root.querySelector('input');
		if (!input) throw new Error('Expected Inline input after sentence navigation');
		const inputHost = input.parentElement;

		input.value = 'S🌍';
		input.dispatch('input');
		let sentenceChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-sentence-active'));
		expect(sentenceChars.map((char) => char.textContent).join('')).toBe('Second sentence.');
		expect(sentenceChars).toHaveLength('Second sentence.'.length);
		expect(sentenceChars[0]?.classList.contains('ttr-correct')).toBe(true);
		expect(sentenceChars[1]?.classList.contains('ttr-wrong')).toBe(true);
		expect(sentenceChars[2]?.classList.contains('ttr-inline-caret-before')).toBe(true);

		input.dispatch('keydown', { key: 'Backspace' });
		input.value = 'S';
		input.dispatch('input');
		sentenceChars = root.querySelectorAll('.ttr-char').filter((char) => char.classList.contains('ttr-inline-sentence-active'));
		expect(sentenceChars[0]?.classList.contains('ttr-correct')).toBe(true);
		expect(sentenceChars[1]?.classList.contains('ttr-pending')).toBe(true);
		expect(sentenceChars[1]?.classList.contains('ttr-wrong')).toBe(false);
		expect(sentenceChars[1]?.classList.contains('ttr-inline-caret-before')).toBe(true);
		input.value = 'Se';
		input.dispatch('input');
		expect(sentenceChars[1]?.classList.contains('ttr-correct')).toBe(true);
		expect(input.parentElement).toBe(inputHost);
	});

	it('keeps every sentence marker available when jumping forward and back before the later sentence is complete', async () => {
		const markdown = 'First sentence. Second sentence. Third sentence. Fourth sentence. Fifth sentence.';
		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const main = getActiveSession(view);
		typeChars(main, 'First sentence. ');
		root.querySelectorAll('.ttr-sentence-btn')[4]!.click();
		typeChars(getActiveSession(view), 'Fifth');

		const afterForwardJump = root.querySelectorAll('.ttr-sentence-btn');
		expect(afterForwardJump).toHaveLength(5);
		expect(root.querySelectorAll('.ttr-doc-paragraph')).toHaveLength(1);
		afterForwardJump[1]!.click();

		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. '.length);
		expect(root.querySelectorAll('.ttr-sentence-btn')).toHaveLength(5);
		expect(root.querySelectorAll('.ttr-doc-paragraph')).toHaveLength(1);
	});

	it('restores partial input when returning to an unfinished sentence', async () => {
		const markdown = 'First sentence. Second sentence. Third sentence. Fourth sentence. Fifth sentence.';
		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]!.click();
		typeChars(getActiveSession(view), 'Second');
		root.querySelectorAll('.ttr-sentence-btn')[4]!.click();
		typeChars(getActiveSession(view), 'Fifth');
		root.querySelectorAll('.ttr-sentence-btn')[1]!.click();

		expect(root.querySelector('input')?.value).toBe('Second');
		expect(root.querySelectorAll('.ttr-sentence-btn')).toHaveLength(5);
	});

	it('preserves completed feedback while completed sentence markers are disabled', async () => {
		const markdown = 'First sentence. Second sentence. Third sentence. Fourth sentence. Fifth sentence.';
		const { view, root } = await setupView({
			markdown,
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const firstId = root.querySelectorAll('.ttr-sentence-btn')[0]?.dataset.sentenceAnchorId;
		typeChars(getActiveSession(view), 'First sentence. ');
		root.querySelectorAll('.ttr-sentence-btn')[4]!.click();
		const focused = getActiveSession(view);
		const completedMarker = root.querySelectorAll('.ttr-sentence-btn')[0]!;
		expect(completedMarker.disabled).toBe(true);
		completedMarker.click();
		expect(getActiveSession(view)).toBe(focused);

		const viewState = view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } };
		expect(viewState.documentProgress.ranges.filter((range) => range.typed === 'First sentence.' && range.completed)).toHaveLength(1);
		expect(root.querySelectorAll('.ttr-sentence-btn').map((button) => button.dataset.sentenceAnchorId)).toContain(firstId);
		const surface = (view as unknown as { documentSurface(): Array<{ lines: Array<{ charStates: string[] }> }> }).documentSurface();
		expect(surface[0]?.lines.flatMap((line) => line.charStates).slice(0, 15).every((state) => state === 'correct')).toBe(true);
	});

	it('finds the nearest unfinished fallback chunk in the requested direction', async () => {
		const { view } = await setupView({
			markdown: ['First', 'Second', 'Third'].map((name) => `# ${name}\n\n${`${name} body sentence has enough words. `.repeat(6)}`).join('\n\n'),
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const session = getActiveSession(view);
		expect(session.document()).toHaveLength(3);
		const nav = view as unknown as {
			inlineDocument: () => { status: 'fallback'; reason: string };
			navigateSentence: (direction: -1 | 1) => void;
		};
		vi.spyOn(nav, 'inlineDocument').mockReturnValue({ status: 'fallback', reason: 'mapping unavailable' });
		expect(session.activatePosition(2, 0)).toBe(true);
		nav.navigateSentence(-1);
		expect(session.snapshot().chunkIndex).toBe(1);
		nav.navigateSentence(1);
		expect(session.snapshot().chunkIndex).toBe(2);
	});

	it('advances to later unfinished sentences before wrapping to an earlier gap', async () => {
		const { view, root, timers } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const buttons = root.querySelectorAll('.ttr-sentence-btn');
		buttons[1]?.click();
		const second = getActiveSession(view);
		second.finish();
		timers[0]?.();
		expect(getActiveSession(view)).toBe(second);
		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. Second sentence. '.length);
		expect(root.querySelector('.ttr-results')).toBeNull();

		const input = root.querySelector('input')!;
		input.value = 'Third sentence.';
		input.dispatch('input');
		expect(root.querySelector('input')).toBe(input);
		expect(getActiveSession(view).snapshot().chunk?.text).toBe('First sentence. Second sentence. Third sentence.');
		expect(root.querySelector('.ttr-results')).toBeNull();
	});

	it('disables completed markers and ignores stale activation while pending markers remain usable', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const main = getActiveSession(view);
		const input = root.querySelector('input')!;
		input.value = 'First sentence.';
		input.dispatch('input');

		const markers = root.querySelectorAll('.ttr-sentence-btn') as FakeButtonElement[];
		expect(markers[0]?.disabled).toBe(true);
		expect(markers[1]?.disabled).toBe(false);
		markers[0]?.click();
		expect(getActiveSession(view)).toBe(main);
		markers[1]?.click();
		expect(getActiveSession(view)).toBe(main);
		expect(getActiveCanonicalPosition(view)?.offset).toBe('First sentence. '.length);
	});

	it('corrects a finished heading in place and returns to the next sentence', async () => {
		const { view, root } = await setupView({
			markdown: '# TCP\n\nIt establishes a connection. Another sentence follows.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1, typeHeadings: true, stopOnError: false },
		});
		const input = root.querySelector('input')!;
		typeInView(input, 'TCX');
		typeInView(input, 'It');
		const originalPosition = getActiveCanonicalPosition(view);
		const session = getActiveSession(view);
		expect(input.value).toBe('It');
		const marker = root.querySelector('.ttr-doc-h1')!.querySelector('.ttr-sentence-btn')!;
		expect(marker.getAttribute('aria-label')).toBe('Correct errors: TCP');
		const before = session.snapshot();
		marker.click();
		expect(root.querySelector('.ttr-inline-caret-before')?.textContent).toBe('P');
		expect(input.value).toBe('');
		input.dispatch('keydown', { key: 'Escape' });
		expect(input.value).toBe('It');
		marker.click();
		typeInView(input, 'Q');
		expect(root.querySelector('.ttr-inline-caret-before')?.textContent).toBe('P');
		typeInView(input, 'P');
		expect(root.querySelector('input')).toBe(input);
		expect(input.value).toBe('It');
		expect(getActiveCanonicalPosition(view)).toEqual(originalPosition);
		expect(root.querySelector('.ttr-doc-h1')!.querySelectorAll('.ttr-wrong')).toHaveLength(0);
		expect(marker.disabled).toBe(true);
		expect(session.snapshot().accuracy).toBeLessThan(1);
		expect(session.snapshot().chunksDone).toBe(before.chunksDone);
		expect(root.querySelector('.ttr-results')).toBeNull();
	});

	it('wraps input and timer completion to the earliest unfinished sentence before showing results', async () => {
		const inputRun = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		inputRun.root.querySelectorAll('.ttr-sentence-btn')[2]?.click();
		const third = getActiveSession(inputRun.view);
		const input = inputRun.root.querySelector('input')!;
		input.value = 'Third sentence.';
		input.dispatch('input');
		expect(getActiveSession(inputRun.view)).toBe(third);
		expect(getActiveCanonicalPosition(inputRun.view)?.offset).toBe(0);
		expect(inputRun.root.querySelector('.ttr-results')).toBeNull();

		const timerRun = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		timerRun.root.querySelectorAll('.ttr-sentence-btn')[2]?.click();
		const timed = getActiveSession(timerRun.view);
		timed.finish();
		timerRun.timers[0]?.();
		expect(getActiveSession(timerRun.view)).toBe(timed);
		expect(getActiveCanonicalPosition(timerRun.view)?.offset).toBe(0);
		expect(timerRun.root.querySelector('.ttr-results')).toBeNull();
	});

	it('honors explicit Finish session after sentence navigation', async () => {
		const { view, root } = await setupView({
			markdown: 'First sentence. Second sentence. Third sentence.',
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const session = getActiveSession(view);
		const input = root.querySelector('input')!;
		input.value = 'Sec';
		input.dispatch('input');
		session.pause();
		(view as unknown as { renderOverlay(snap: ReturnType<LineSession['snapshot']>): void }).renderOverlay(session.snapshot());

		findButton(root, 'Finish session')!.click();

		expect(getActiveSession(view)).toBe(session);
		expect(root.querySelector('.ttr-results')).not.toBeNull();
		expect(root.querySelector('input')).toBeNull();
	});

	it('resolves pending sentences from partial overlapping progress ranges across source chunks', async () => {
		const { view } = await setupView({
			chunks: [makeChunk('First.'), makeChunk('Second.', 1)],
			settings: { inputPosition: 'inline', lineLayout: 'words', level: 1 },
		});
		const main = getActiveSession(view);
		const state = view as unknown as {
			isAnchorComplete(session: LineSession, anchor: InlineDocumentAnchor): boolean;
			documentProgress: { activeSentenceId: string | null; ranges: Array<{ rangeId: string; chunkId: string; startOffset: number; endOffset: number; typed: string; completed: boolean }> };
			originalChunks: Chunk[];
		};
		const firstLine = main.document()[0]?.lines[0];
		const secondLine = main.document()[1]?.lines[0];
		if (!firstLine || !secondLine) throw new Error('Expected one line in each source chunk');
		const firstRange = { lineId: firstLine.id, chunkIndex: 0, lineIndex: 0, segmentKey: 'first', lineCharStart: 0, lineCharEnd: 6, segmentCharStart: 0, segmentCharEnd: 6 };
		const secondRange = { lineId: secondLine.id, chunkIndex: 1, lineIndex: 0, segmentKey: 'second', lineCharStart: 0, lineCharEnd: 7, segmentCharStart: 0, segmentCharEnd: 7 };
		const crossChunk: InlineDocumentAnchor = {
			kind: 'source', id: 'cross-chunk', notePath: 'note.md', blockKey: 'cross', blockKind: 'paragraph',
			blockOccurrence: 0, sentenceIndex: 0, text: 'First. Second.', sourceStart: 0, sourceEnd: 14, exactSource: true,
			ranges: [firstRange, secondRange],
		};
		const first: InlineDocumentAnchor = { ...crossChunk, id: 'first-only', text: 'First.', sourceEnd: 6, ranges: [firstRange] };
		const [firstChunk, secondChunk] = state.originalChunks;
		if (!firstChunk || !secondChunk) throw new Error('Expected two source chunks');
		state.documentProgress = {
			activeSentenceId: null,
			ranges: [
				{ rangeId: 'first-a', chunkId: firstChunk.id, startOffset: 0, endOffset: 4, typed: 'Firs', completed: true },
				{ rangeId: 'first-b', chunkId: firstChunk.id, startOffset: 3, endOffset: 6, typed: 'st.', completed: true },
				{ rangeId: 'second-a', chunkId: secondChunk.id, startOffset: 0, endOffset: 3, typed: 'Sec', completed: true },
			],
		};
		expect(state.isAnchorComplete(main, first)).toBe(true);
		expect(state.isAnchorComplete(main, crossChunk)).toBe(false);
		state.documentProgress.ranges.push({
			rangeId: 'second-b', chunkId: secondChunk.id, startOffset: 3, endOffset: 7, typed: 'ond.', completed: true,
		});
		expect(state.isAnchorComplete(main, crossChunk)).toBe(true);
	});

	it('keeps completed and skipped sentence ranges distinct across a jump and reopen', async () => {
		const markdown = 'Satz eins. Satz zwei. Satz drei. Satz vier. Satz fünf. Satz sechs.';
		const h = await setupCheckpointHarness({ markdownByPath: { 'a.md': markdown }, initialState: { path: 'a.md' } });
		const main = getActiveSession(h.view);
		typeChars(main, 'Satz eins. Satz zwei. ');
		const activeSentenceId = h.root.querySelectorAll('.ttr-sentence-btn')[5]!.dataset.sentenceAnchorId;
		h.root.querySelectorAll('.ttr-sentence-btn')[5]!.click();
		const focused = getActiveSession(h.view);
		typeChars(focused, 'Satz');
		await h.view.onClose();

		const saved = JSON.parse(h.adapter.files.get(cpFilePath('a.md')) ?? 'null') as AttemptCheckpoint;
		const complete = saved.documentProgress?.ranges.filter((range) => range.completed).map((range) => range.typed) ?? [];
		expect(complete).toContain('Satz eins.');
		expect(complete).toContain('Satz zwei.');
		expect(complete).not.toContain('Satz drei.');
		expect(complete).not.toContain('Satz vier.');
		expect(complete).not.toContain('Satz fünf.');
		expect(saved.documentProgress?.activeSentenceId).toBe(activeSentenceId);
		expect(saved.documentProgress?.ranges.some((range) => range.typed === 'Satz' && !range.completed)).toBe(true);

		const reopened = await h.openView({ path: 'a.md' });
		expect(getActiveSession(reopened.view).snapshot().chunk?.text).toContain('Satz sechs.');
		expect(reopened.root.querySelector('input')?.value).toBe('Satz');
		expect(reopened.root.querySelector('.ttr-checkpoint-limit')).toBeNull();
		await reopened.view.onClose();
	});
});

class FakeCheckpointTimers implements CheckpointTimerHost {
	private now = 0;
	private nextId = 0;
	private readonly jobs = new Map<number, { at: number; callback: () => void }>();

	schedule(callback: () => void, delay: number): unknown {
		const id = ++this.nextId;
		this.jobs.set(id, { at: this.now + delay, callback });
		return id;
	}

	cancel(timer: unknown): void {
		this.jobs.delete(timer as number);
	}

	advance(ms: number): void {
		this.now += ms;
		for (const [id, job] of [...this.jobs]) {
			if (job.at > this.now) continue;
			this.jobs.delete(id);
			job.callback();
		}
	}
}

async function flushMicrotasks(): Promise<void> {
	for (let i = 0; i < 60; i++) await Promise.resolve();
}

function textOf(el: FakeElement | null | undefined): string {
	if (!el) return '';
	if (el.children.length === 0) return el.textContent;
	return el.textContent + el.children.map((child) => textOf(child)).join(' ');
}

const CP_BASE = 'config/plugins/type-to-remember';
const CP_DEVICE = 'test-device';

async function setupCheckpointHarness(options: {
	markdownByPath?: Record<string, string>;
	initialState?: Record<string, unknown>;
	settings?: Partial<PluginSettings>;
	adapter?: FileAdapter;
	log?: SessionLog;
	timers?: FakeCheckpointTimers;
	nowMs?: number;
	revealLeaf?: ReturnType<typeof vi.fn>;
	cssChangeListeners?: Array<() => void>;
} = {}) {
	const { doc, timers: tickTimers } = installFakeDom();
	const defaultAdapter = new MemoryAdapter();
	const adapter = options.adapter ?? defaultAdapter;
	const store = new CheckpointStore(adapter, CP_BASE, CP_DEVICE);
	const log = options.log ?? new SessionLog(adapter, CP_BASE, CP_DEVICE);
	const cpTimers = options.timers ?? new FakeCheckpointTimers();
	const markdownByPath: Record<string, string> = options.markdownByPath ?? {
		'note.md': 'Alpha bravo charlie delta echo.\n\nFoxtrot golf hotel india juliet.',
	};
	let currentSettings: PluginSettings = { ...DEFAULT_SETTINGS, minNoteWords: 1, ...options.settings };
	const subscribers = new Set<() => void>();
	let clockMs = options.nowMs ?? Date.UTC(2026, 9, 31, 22, 59, 0);
	let ids = 0;
	const deps: LineSessionDeps = {
		now: () => clockMs,
		newId: () => `attempt-${++ids}`,
		tzOffsetMinutes: () => 60,
	};
	const services: PracticeServices = {
		noteChunks: {
			chunksFor: async (file: { path: string }) => {
				const md = markdownByPath[file.path] ?? '';
				return chunkSections(extractSections(md, toExtractOptions(currentSettings)), file.path);
			},
		} as unknown as PracticeServices['noteChunks'],
		log,
		deps,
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
		checkpoints: store,
		checkpointTimers: cpTimers,
	};

	const openView = async (state: Record<string, unknown> = options.initialState ?? { path: 'note.md' }) => {
		const leaf = { detach: vi.fn() } as unknown as WorkspaceLeaf;
		const view = new PracticeView(leaf, services);
		const app = view.app as unknown as {
			vault: {
				getFileByPath: (path: string) => { path: string } | null;
				cachedRead: (file: { path: string }) => Promise<string>;
			};
			workspace: {
				on: (name: string, cb: () => void) => unknown;
				revealLeaf?: (target: WorkspaceLeaf) => Promise<void>;
			};
		};
		app.vault.getFileByPath = (path: string) => (path in markdownByPath ? { path } : null);
		app.vault.cachedRead = async (file: { path: string }) => markdownByPath[file.path] ?? '';
		if (options.revealLeaf) app.workspace.revealLeaf = options.revealLeaf as unknown as (target: WorkspaceLeaf) => Promise<void>;
		if (options.cssChangeListeners) {
			app.workspace.on = (name: string, cb: () => void) => {
				if (name === 'css-change') options.cssChangeListeners!.push(cb);
				return {};
			};
		}
		await view.onOpen();
		await view.setState(state, { history: false });
		return { view, leaf, root: view.contentEl as unknown as FakeElement };
	};

	const first = await openView();
	return {
		...first,
		doc,
		tickTimers,
		adapter: defaultAdapter,
		store,
		log,
		cpTimers,
		services,
		markdownByPath,
		openView,
		advanceClock: (ms: number) => { clockMs += ms; },
		getSettings: () => currentSettings,
		updateSettingsExternal: (patch: Partial<PluginSettings>) => {
			currentSettings = { ...currentSettings, ...patch };
			for (const listener of subscribers) listener();
		},
	};
}

function cpFilePath(notePath: string): string {
	return `${CP_BASE}/checkpoints/${hashText(notePath)}.${CP_DEVICE}.json`;
}

describe('PracticeView durable whole-note Inline Copy checkpoints', () => {
	beforeEach(() => {
		mockState.notices = [];
		mockState.renderMarkdownCalls = [];
		mockState.renderMarkdownReject = false;
	});

	it.each([null, 'stale-sentence-id'])('resumes at the canonical position when the saved sentence ID is %s', async (activeSentenceId) => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'Alpha bravo.\n\nCharlie delta echo.' },
		});
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha bravo. Cha';
		input.dispatch('input');
		await h.view.onClose();

		const saved = JSON.parse(h.adapter.files.get(cpFilePath('note.md')) ?? 'null') as AttemptCheckpoint;
		saved.documentProgress = { ...(saved.documentProgress ?? { ranges: [] }), activeSentenceId };
		h.adapter.files.set(cpFilePath('note.md'), JSON.stringify(saved));

		const reopened = await h.openView();
		const session = getActiveSession(reopened.view);
		expect(session.snapshot().phase).toBe('paused');
		expect(session.snapshot().chunk?.text).toBe('Alpha bravo. Charlie delta echo.');
		expect(getActiveCanonicalPosition(reopened.view)).toMatchObject({
			chunkIndex: saved.position.chunkIndex,
			offset: saved.position.characterOffset,
		});
		expect(findButton(reopened.root, 'Resume')).toBeDefined();
		await reopened.view.onClose();
	});

	it('falls back to the earliest unfinished sentence when the saved canonical position is complete', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'Alpha bravo.\n\nCharlie delta echo.' },
		});
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha bravo. Cha';
		input.dispatch('input');
		await h.view.onClose();

		const saved = JSON.parse(h.adapter.files.get(cpFilePath('note.md')) ?? 'null') as AttemptCheckpoint;
		saved.position.characterOffset = 0;
		if (saved.documentProgress) saved.documentProgress.activeSentenceId = null;
		h.adapter.files.set(cpFilePath('note.md'), JSON.stringify(saved));

		const reopened = await h.openView();
		const session = getActiveSession(reopened.view);
		expect(session.snapshot().phase).toBe('paused');
		expect(session.snapshot().chunk?.text).toBe('Alpha bravo. Charlie delta echo.');
		expect(getActiveCanonicalPosition(reopened.view)?.chunkIndex).toBe(saved.position.chunkIndex);
		const activePosition = getActiveCanonicalPosition(reopened.view);
		expect(activePosition?.offset).toBe(
			(session.document()[activePosition?.chunkIndex ?? -1]?.chunk.text.indexOf('Charlie delta echo.') ?? -1) + 'Cha'.length,
		);
		expect(reopened.root.querySelector('input')?.value).toBe('Cha');
		await reopened.view.onClose();
	});

	it.each([true, false])('keeps Order incomplete after navigation and reload (Stop on error: %s)', async (stopOnError) => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': '- Reliable delivery through acknowledgements\n- Ordered delivery through sequence numbers\n- Congestion control to protect the network' },
			settings: { includeLists: true, inputPosition: 'inline', lineLayout: 'words', stopOnError },
		});
		const buttons = () => h.root.querySelectorAll('.ttr-sentence-btn');
		expect(buttons()).toHaveLength(3);
		buttons()[1]!.click();
		const input = h.root.querySelector('input')!;
		input.value = 'Order';
		input.dispatch('input');
		input.dispatch('keydown', { key: 'Tab' });
		expect(getActiveCanonicalPosition(h.view)?.offset).toBeGreaterThan('Reliable delivery through acknowledgements Ordered delivery through sequence numbers'.length);
		expect(buttons()[1]!.disabled).toBe(false);
		const item = h.root.querySelectorAll('li')[1]!;
		expect(item.querySelectorAll('.ttr-inline-done')).toHaveLength(0);
		expect(item.querySelectorAll('.ttr-char').slice(0, 7).map((el) => el.classList.contains('ttr-correct')))
			.toEqual([true, true, true, true, true, false, false]);
		buttons()[1]!.click();
		expect(h.root.querySelector('input')?.value).toBe('Order');
		await h.view.onClose();

		const reopened = await h.openView();
		expect(reopened.root.querySelectorAll('.ttr-sentence-btn')[1]!.disabled).toBe(false);
		expect(reopened.root.querySelector('input')?.value).toBe('Order');
		await reopened.view.onClose();
	});

	it.each(['marker', 'Shift+Tab'])('resumes a wrapped list item at its unfinished continuation via %s', async (navigation) => {
		const item = 'Ordered delivery through sequence numbers continues across several typing lines before it finally ends';
		const { view, root } = await setupView({
			markdown: `- First item\n- ${item}\n- Last item`,
			settings: { includeLists: true, inputPosition: 'inline', lineLayout: 'words' },
		});
		const input = root.querySelector('input')!;
		const marker = (index: number) => root.querySelectorAll('.ttr-sentence-btn')[index]!;
		const secondStart = 'First item '.length;
		marker(1).click();
		const lineEnd = getActiveSession(view).snapshot().lines[0]!.length;
		expect(lineEnd).toBeGreaterThan(secondStart);
		expect(lineEnd).toBeLessThan(secondStart + item.length);
		typeInView(input, item.slice(0, lineEnd - secondStart));
		typeInView(input, item.slice(lineEnd - secondStart, lineEnd - secondStart + 3));
		expect(getActiveCanonicalPosition(view)?.offset).toBe(lineEnd + 3);
		marker(2).click();
		if (navigation === 'marker') marker(1).click();
		else input.dispatch('keydown', { key: 'Tab', shiftKey: true });
		expect(getActiveCanonicalPosition(view)?.offset).toBe(lineEnd + 3);
		expect(input.value).toBe(item.slice(lineEnd - secondStart, lineEnd - secondStart + 3));
		expect(root.querySelector('.ttr-inline-caret-before')?.textContent).toBe(item[lineEnd - secondStart + 3]);
		typeInView(input, item.slice(lineEnd - secondStart + 3));
		expect(marker(1).disabled).toBe(true);
		expect(marker(0).disabled).toBe(false);
		expect(getActiveSession(view).snapshot().chunksDone).toBe(0);
	});

	it('does not turn a sequential Order prefix into a completed list item on a marker jump', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': '- Reliable delivery through acknowledgements\n- Ordered delivery through sequence numbers\n- Congestion control to protect the network' },
			settings: { includeLists: true, inputPosition: 'inline', lineLayout: 'words' },
		});
		const input = h.root.querySelector('input')!;
		input.value = 'Reliable delivery through acknowledgements Order';
		input.dispatch('input');
		h.root.querySelectorAll('.ttr-sentence-btn')[2]!.click();
		const item = h.root.querySelectorAll('li')[1]!;
		expect(item.querySelector('.ttr-sentence-btn')!.disabled).toBe(false);
		expect(item.querySelectorAll('.ttr-inline-done')).toHaveLength(0);
		item.querySelector('.ttr-sentence-btn')!.click();
		expect(h.root.querySelector('input')?.value).toBe('Order');
		await h.view.onClose();
	});

	it('captures a sequential partial across navigation, deletion, and checkpoint resume', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'First sentence. Middle sentence. Congestion control works. Last sentence.' },
		});
		h.root.querySelectorAll('.ttr-sentence-btn')[0]?.click();
		const input = h.root.querySelector('input')!;
		input.value = 'First sentence. Middle sentence. Congestion';
		input.dispatch('input');
		h.root.querySelectorAll('.ttr-sentence-btn')[3]?.click();

		const viewState = h.view as unknown as {
			documentProgress: { ranges: Array<{ typed: string; completed: boolean }> };
		};
		expect(viewState.documentProgress.ranges).toContainEqual(expect.objectContaining({ typed: 'Congestion', completed: false }));
		h.root.querySelectorAll('.ttr-sentence-btn')[2]?.click();
		const congestionInput = h.root.querySelector('input')!;
		expect(congestionInput.value).toBe('Congestion');
		congestionInput.value = '';
		congestionInput.dispatch('input');
		await h.view.onClose();

		const reopened = await h.openView();
		const resumed = getActiveSession(reopened.view);
		expect(resumed.snapshot().phase).toBe('paused');
		expect(reopened.root.querySelector('input')?.value).toBe('');
		findButton(reopened.root, 'Resume')!.click();
		const resumedInput = reopened.root.querySelector('input')!;
		resumedInput.value = 'Congestion control works.';
		resumedInput.dispatch('input');
		expect(reopened.root.querySelectorAll('.ttr-sentence-btn')[2]?.disabled).toBe(true);
		await reopened.view.onClose();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps auto-consumed punctuation neutral after checkpoint resume', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'Alpha, beta continues. Next sentence.' },
			settings: { punctuationStrict: false },
		});
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha b';
		input.dispatch('input');
		h.root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		h.root.querySelectorAll('.ttr-sentence-btn')[0]?.click();
		await h.view.onClose();

		const reopened = await h.openView();
		const surface = (reopened.view as unknown as { documentSurface(): Array<{ lines: Array<{ charStates: string[] }> }> }).documentSurface();
		const states = surface[0]?.lines.flatMap((line) => line.charStates) ?? [];
		expect(states[5]).toBe('pending');
		expect(states.slice(0, 5).every((state) => state === 'correct')).toBe(true);
		findButton(reopened.root, 'Resume')!.click();
		expect(getActiveSession(reopened.view).snapshot().phase).toBe('typing');
		await reopened.view.onClose();
	});

	it('coalesces boundary writes, bounds continuous typing saves, and resumes full state without replay or offline time', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: {
				'note.md': 'Alpha bravo.\n\nCharlie delta echo.',
			},
		});

		const session1 = getActiveSession(h.view);
		const input1 = h.root.querySelector('input')!;
		expect(session1.snapshot().phase).toBe('ready');

		// Continuous typing without a boundary does not write on every keystroke, but flushes at maxSaveIntervalMs (1000ms).
		input1.value = 'A';
		input1.dispatch('input');
		h.advanceClock(1000);
		input1.value = 'Al';
		input1.dispatch('input');
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(false);

		h.cpTimers.advance(1000);
		await flushMicrotasks();
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(true);

		// Complete first paragraph (boundary) with one error, then advance into second paragraph.
		h.advanceClock(2000);
		input1.value = 'Alpxa bravo. ';
		input1.dispatch('input');
		h.advanceClock(1500);
		const input2 = h.root.querySelector('input')!;
		input2.value = 'Cha';
		input2.dispatch('input');

		// Boundary write coalesces after 100ms, saving activeSeconds without further keystroke writes.
		h.cpTimers.advance(100);
		await flushMicrotasks();
		const activeBeforeClose = session1.snapshot().activeSeconds;
		const accuracyBeforeClose = session1.snapshot().accuracy;
		const attemptId = session1.attemptId();

		// Close view cleanly: unfinished attempt must stay in checkpoint storage and NOT in SessionLog.
		await h.view.onClose();
		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);

		// Simulate 4 hours offline before reopening.
		h.advanceClock(4 * 3600 * 1000);
		const reopened = await h.openView();
		const resumedSession = getActiveSession(reopened.view);

		// Restores paused state, exact stats, partial input, and character feedback without counting offline time.
		expect(resumedSession.attemptId()).toBe(attemptId);
		expect(resumedSession.snapshot().phase).toBe('paused');
		expect(resumedSession.snapshot().activeSeconds).toBe(activeBeforeClose);
		expect(resumedSession.snapshot().accuracy).toBeCloseTo(accuracyBeforeClose);
		expect(resumedSession.snapshot().typed).toBe('Cha');
		expect(reopened.root.querySelector('input')?.value).toBe('Cha');
		const resumedProgress = (reopened.view as unknown as {
			documentProgress: { ranges: Array<{ typed: string; completed: boolean }> };
		}).documentProgress;
		expect(resumedProgress.ranges).toContainEqual(expect.objectContaining({ typed: 'Alpxa bravo.', completed: true }));

		// Offers Resume and Start over in the pause overlay.
		const resumeBtn = findButton(reopened.root, 'Resume');
		const startOverBtn = findButton(reopened.root, 'Start over');
		expect(resumeBtn).toBeDefined();
		expect(startOverBtn).toBeDefined();
		const resumedViewState = reopened.view as unknown as { documentProgress: { activeSentenceId: string | null } };
		const activeSentenceId = resumedViewState.documentProgress.activeSentenceId;
		const resumeInput = reopened.root.querySelector('input')!;
		resumeInput.dispatch('keydown', { key: 'Tab' });
		resumeInput.value = 'unrequested input';
		resumeInput.dispatch('input');
		expect(resumedSession.snapshot().phase).toBe('paused');
		expect(resumedSession.snapshot().typed).toBe('Cha');
		expect(resumedViewState.documentProgress.activeSentenceId).toBe(activeSentenceId);

		// Resume, finish remaining text, and verify finalized summary keeps original attemptId and removes checkpoint.
		resumeBtn!.click();
		expect(resumedSession.snapshot().phase).toBe('typing');
		h.advanceClock(3000);
		const resumedInput = reopened.root.querySelector('input')!;
		resumedInput.value = 'Charlie delta echo.';
		resumedInput.dispatch('input');
		await flushMicrotasks();

		expect(resumedSession.snapshot().phase).toBe('finished');
		findButton(reopened.root, 'Finish session')!.click();
		await flushMicrotasks();
		const sessions = await h.log.loadMonth('2026-10');
		expect(sessions).toHaveLength(1);
		expect(sessions[0]?.sessionId).toBe(attemptId);
		expect(sessions[0]?.weakWords).toEqual([{ word: 'alpha', errors: 1 }]);
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(false);
		await reopened.view.onClose();
	});

	it('keeps mistakes in the final sentence correctable across close and resume, then freezes the saved result', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'Alpha bravo.' },
			settings: { stopOnError: false, punctuationStrict: true },
		});
		const input = h.root.querySelector('input')!;
		typeInView(input, 'Alpxa bravx.');
		expect(getActiveSession(h.view).snapshot().phase).toBe('finished');
		expect(h.root.querySelector('.ttr-results')).toBeNull();
		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);
		findButton(h.root, 'Correct next error')!.click();
		expect(h.root.querySelector('.ttr-inline-caret-before')?.textContent).toBe('h');
		typeInView(input, 'h');
		expect(h.root.querySelector('.ttr-inline-caret-before')?.textContent).toBe('o');
		await h.view.onClose();

		const saved = JSON.parse(h.adapter.files.get(cpFilePath('note.md')) ?? 'null') as AttemptCheckpoint;
		expect(saved.documentProgress?.ranges).toContainEqual(expect.objectContaining({ typed: 'Alpha bravx.', completed: true }));
		expect(saved.counters.incorrectKeystrokes).toBe(2);

		const reopened = await h.openView();
		expect(reopened.root.querySelector('.ttr-results')).toBeNull();
		findButton(reopened.root, 'Correct next error')!.click();
		expect(reopened.root.querySelector('.ttr-inline-caret-before')?.textContent).toBe('o');
		const resumed = getActiveSession(reopened.view);
		typeInView(reopened.root.querySelector('input')!, 'o');
		expect(findButton(reopened.root, 'Correct next error')?.disabled).toBe(true);
		expect(resumed.snapshot().accuracy).toBeCloseTo(12 / 14);
		findButton(reopened.root, 'Finish session')!.click();
		await flushMicrotasks();
		expect((await h.log.loadMonth('2026-10'))[0]?.chunks[0]?.errors).toBe(2);
		expect(reopened.root.querySelector('input')).toBeNull();
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(false);
		await reopened.view.onClose();
	});

	it('saves the completed final sentence coherently before wrapping to an earlier gap', async () => {
		const markdown = 'Alpha bravo. Charlie delta.';
		const h = await setupCheckpointHarness({ markdownByPath: { 'note.md': markdown } });
		h.root.querySelectorAll('.ttr-sentence-btn')[1]?.click();
		const input = h.root.querySelector('input')!;
		input.value = 'Charlie delt';
		input.dispatch('input');
		input.value = 'Charlie delta.';
		input.dispatch('input');

		const wrapped = getActiveSession(h.view);
		expect(wrapped.snapshot().chunk?.text).toMatch(/^Alpha bravo\./);
		input.value = 'Al';
		input.dispatch('input');
		h.cpTimers.advance(1000);
		await flushMicrotasks();

		const saved = JSON.parse(h.adapter.files.get(cpFilePath('note.md')) ?? 'null') as AttemptCheckpoint | null;
		expect(saved?.documentProgress?.ranges).toEqual(expect.arrayContaining([
			expect.objectContaining({ typed: 'Charlie delta.', completed: true }),
			expect.objectContaining({ typed: 'Al', completed: false }),
		]));
		expect(saved?.position.chunkId).toBe(wrapped.snapshot().chunk?.id);

		await h.view.onClose();
		const reopened = await h.openView();
		const restored = (reopened.view as unknown as { documentProgress: { ranges: Array<{ typed: string; completed: boolean }> } }).documentProgress;
		expect(restored.ranges).toEqual(expect.arrayContaining([
			expect.objectContaining({ typed: 'Charlie delta.', completed: true }),
			expect.objectContaining({ typed: 'Al', completed: false }),
		]));
		expect(reopened.root.querySelector('input')?.value).toBe('Al');
		await reopened.view.onClose();
	});

	it('builds a deferred checkpoint from the current session and matching focused projection', async () => {
		const h = await setupCheckpointHarness({ markdownByPath: { 'note.md': 'Alpha bravo. Charlie delta.' } });
		const input = h.root.querySelector('input')!;
		input.value = 'Al';
		input.dispatch('input');
		const target = h.root.querySelectorAll('.ttr-sentence-btn')[1];
		const targetId = target?.dataset.sentenceAnchorId;
		target?.click();
		const focused = getActiveSession(h.view);
		expect(focused.snapshot().chunk?.text).toBe('Alpha bravo. Charlie delta.');
		expect(getActiveCanonicalPosition(h.view)?.offset).toBe('Alpha bravo. '.length);

		h.cpTimers.advance(1000);
		await flushMicrotasks();
		const saved = JSON.parse(h.adapter.files.get(cpFilePath('note.md')) ?? 'null') as AttemptCheckpoint;
		expect(saved.documentProgress?.activeSentenceId).toBe(targetId);
		expect(saved.position.characterOffset).toBeGreaterThan(2);
		const activePosition = (h.view as unknown as { activeCanonicalPosition(): { offset: number } | null }).activeCanonicalPosition();
		expect(saved.position.characterOffset).toBe(activePosition?.offset);
		await h.view.onClose();
	});

	it('requires explicit discard confirmation for Start over and preserves checkpoint on Cancel', async () => {
		const h = await setupCheckpointHarness();
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha ';
		input.dispatch('input');
		h.advanceClock(1000);
		await h.view.onClose();

		const reopened = await h.openView();
		const oldAttemptId = getActiveSession(reopened.view).attemptId();

		findButton(reopened.root, 'Start over')!.click();
		expect(findButton(reopened.root, 'Confirm discard')).toBeDefined();
		findButton(reopened.root, 'Cancel')!.click();

		// Cancel leaves checkpoint and restored paused session intact.
		expect(getActiveSession(reopened.view).attemptId()).toBe(oldAttemptId);
		expect(getActiveSession(reopened.view).snapshot().typed).toBe('Alpha ');
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(true);

		// Confirm discard removes old checkpoint and starts a fresh ready attempt that can save.
		findButton(reopened.root, 'Start over')!.click();
		findButton(reopened.root, 'Confirm discard')!.click();
		await flushMicrotasks();

		const fresh = getActiveSession(reopened.view);
		expect(fresh.attemptId()).not.toBe(oldAttemptId);
		expect(fresh.snapshot().phase).toBe('ready');
		expect(fresh.snapshot().typed).toBe('');
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(false);

		const freshInput = reopened.root.querySelector('input')!;
		freshInput.value = 'Alpha';
		freshInput.dispatch('input');
		h.cpTimers.advance(1000);
		await flushMicrotasks();
		expect((await h.store.load('note.md', h.markdownByPath['note.md']!, {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions(h.getSettings()),
			matching: toMatchOptions(h.getSettings()),
		})).checkpoint?.attemptId).toBe(fresh.attemptId());
		await reopened.view.onClose();
	});

	it('keeps checkpoint valid across cosmetic theme and width changes, but invalidates on exact Markdown or rule changes without silently overwriting', async () => {
		const cssListeners: Array<() => void> = [];
		const h = await setupCheckpointHarness({
			markdownByPath: {
				'note.md': 'Alpha bravo charlie delta echo foxtrot golf.',
			},
			settings: { lineLayout: 'fit' },
			cssChangeListeners: cssListeners,
		});

		const input = h.root.querySelector('input')!;
		input.value = 'Alpha bravo ';
		input.dispatch('input');
		h.advanceClock(1000);

		// Cosmetic theme (css-change) and width/spaceMarker changes keep session and checkpoint intact.
		for (const cb of cssListeners) cb();
		h.root.querySelector('.ttr-bar-gear')!.click();
		findButton(h.root, 'Narrow')!.click();
		findButton(h.root, 'Plain')!.click();
		await flushMicrotasks();
		expect(getActiveSession(h.view).snapshot().typed).toBe('Alpha bravo ');
		await h.view.onClose();

		// Reopening with width='words' and spaceMarker='space' still finds the checkpoint compatible!
		const sameContentReopen = await h.openView();
		expect(getActiveSession(sameContentReopen.view).snapshot().typed).toBe('Alpha bravo ');
		expect(findButton(sameContentReopen.root, 'Resume')).toBeDefined();
		await sameContentReopen.view.onClose();

		// Change raw Markdown line endings only (LF -> CRLF): must NOT restore stale state and must NOT overwrite old checkpoint.
		h.markdownByPath['note.md'] = 'Alpha bravo charlie delta echo foxtrot golf.\r\n';
		const mdChanged = await h.openView();
		expect(getActiveSession(mdChanged.view).snapshot().phase).toBe('ready');
		expect(getActiveSession(mdChanged.view).snapshot().typed).toBe('');
		expect(findButton(mdChanged.root, 'Resume')).toBeUndefined();
		expect(findButton(mdChanged.root, 'Replace checkpoint')).toBeDefined();

		// Typing in fresh attempt before replacing leaves the old incompatible checkpoint untouched on disk.
		const freshInput = mdChanged.root.querySelector('input')!;
		freshInput.value = 'Alpha';
		freshInput.dispatch('input');
		h.cpTimers.advance(1000);
		await flushMicrotasks();
		const oldReload = await h.store.load('note.md', 'Alpha bravo charlie delta echo foxtrot golf.', {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions(h.getSettings()),
			matching: toMatchOptions(h.getSettings()),
		});
		expect(oldReload.status).toBe('compatible');
		expect(oldReload.checkpoint?.characters[0]?.typed).toBe('Alpha bravo ');
		// Explicit Replace checkpoint -> Confirm discard discards the old incompatible checkpoint and saves current progress.
		findButton(mdChanged.root, 'Replace checkpoint')!.click();
		findButton(mdChanged.root, 'Confirm discard')!.click();
		await flushMicrotasks();
		h.cpTimers.advance(100);
		await flushMicrotasks();
		const replaced = await h.store.load('note.md', h.markdownByPath['note.md'] ?? '', {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions(h.getSettings()),
			matching: toMatchOptions(h.getSettings()),
		});
		expect(replaced.status).toBe('compatible');
		expect(replaced.checkpoint?.characters[0]?.typed).toBe('Alpha');
		await mdChanged.view.onClose();

		// Matching rule change (caseSensitive) also invalidates without restoring stale state.
		h.updateSettingsExternal({ caseSensitive: true });
		const ruleChanged = await h.openView();
		expect(getActiveSession(ruleChanged.view).snapshot().phase).toBe('ready');
		expect(findButton(ruleChanged.root, 'Replace checkpoint')).toBeDefined();
		await ruleChanged.view.onClose();
	});

	it('preserves unfinished attempts on pause, close, note switch, and mode/preset switch without finalizing to SessionLog', async () => {
		const h = await setupCheckpointHarness({
			markdownByPath: {
				'note.md': 'Alpha bravo charlie delta echo.',
				'other.md': 'Hotel india juliet kilo lima.',
			},
		});

		const session = getActiveSession(h.view);
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha';
		input.dispatch('input');
		h.advanceClock(1000);

		// Pause via Escape flushes checkpoint without finalizing.
		input.dispatch('keydown', { key: 'Escape' });
		await flushMicrotasks();
		expect(session.snapshot().phase).toBe('paused');
		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);
		expect(h.adapter.files.has(cpFilePath('note.md'))).toBe(true);

		// Resume, type more, then switch note: note.md checkpoint is preserved, SessionLog remains empty.
		findButton(h.root, 'Resume')!.click();
		const resumedInput = h.root.querySelector('input')!;
		resumedInput.value = 'Alpha bravo';
		resumedInput.dispatch('input');
		await h.view.setState({ path: 'other.md' }, { history: false });
		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);
		const savedNote = await h.store.load('note.md', h.markdownByPath['note.md']!, {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions(h.getSettings()),
			matching: toMatchOptions(h.getSettings()),
		});
		expect(savedNote.checkpoint?.characters[0]?.typed).toBe('Alpha bravo');

		// Switch back to note.md, Resume, then switch mode/preset to 30 s: checkpoint stays unfinished on disk!
		await h.view.setState({ path: 'note.md' }, { history: false });
		findButton(h.root, 'Resume')!.click();
		const backInput = h.root.querySelector('input')!;
		backInput.value = 'Alpha bravo ';
		backInput.dispatch('input');
		h.root.querySelector('.ttr-bar-toggle')!.click();
		findButton(h.root, '30 s')!.click();
		await flushMicrotasks();

		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);
		expect(textOf(h.root.querySelector('.ttr-checkpoint-limit'))).toContain('Durable resume is unavailable');
		await h.view.onClose();
	});

	it('enforces a single active writer per note and focuses an already-open view when possible', async () => {
		const revealLeaf = vi.fn(async () => {});
		const h = await setupCheckpointHarness({ revealLeaf });
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha';
		input.dispatch('input');
		const firstAttemptId = getActiveSession(h.view).attemptId();

		// Re-setting state to the same whole note focuses the active view without resetting or creating a second attempt.
		await h.view.setState({ path: 'note.md' }, { history: false });
		expect(getActiveSession(h.view).attemptId()).toBe(firstAttemptId);
		expect(getActiveSession(h.view).snapshot().typed).toBe('Alpha');

		// Opening a second PracticeView for the same note reveals/focuses the existing leaf and does not create a second writer.
		const second = await h.openView({ path: 'note.md' });
		expect(revealLeaf).toHaveBeenCalledWith(h.leaf);
		expect((second.view as unknown as { activeCheckpoint: unknown }).activeCheckpoint).toBeNull();
		expect(textOf(second.root.querySelector('.ttr-message'))).toContain('Already open in another practice tab');

		await second.view.onClose();
		await h.view.onClose();
	});

	it('keeps practice usable on checkpoint storage failure and warns nonblockingly', async () => {
		const backing = new MemoryAdapter();
		let failWrites = true;
		const failingAdapter: FileAdapter = {
			exists: (p) => backing.exists(p),
			read: (p) => backing.read(p),
			mkdir: (p) => backing.mkdir(p),
			list: (p) => backing.list(p),
			remove: (p) => backing.remove(p),
			copy: (from, to) => backing.copy(from, to),
			write: async (p, content) => {
				if (failWrites && p.includes('/checkpoints/')) throw new Error('storage read-only');
				await backing.write(p, content);
			},
		};

		const h = await setupCheckpointHarness({ adapter: failingAdapter });
		const input = h.root.querySelector('input')!;
		input.value = 'Alpha';
		input.dispatch('input');
		h.cpTimers.advance(1000);
		await flushMicrotasks();

		// Warning is nonblocking and typing still works.
		expect(textOf(h.root.querySelector('.ttr-checkpoint-warning'))).toContain('Could not save checkpoint');
		input.value = 'Alpha bravo';
		input.dispatch('input');
		expect(getActiveSession(h.view).snapshot().typed).toBe('Alpha bravo');

		// Recovering storage allows subsequent saves to succeed.
		failWrites = false;
		h.cpTimers.advance(1000);
		await flushMicrotasks();
		expect(backing.files.has(cpFilePath('note.md'))).toBe(true);
		await h.view.onClose();
	});

	it('cancels/drains stale writes on finalization so they never resurrect finalized state, and keeps failures retryable', async () => {
		const backing = new MemoryAdapter();
		let blockNextCheckpointWrite = false;
		let releaseCheckpointWrite: (() => void) | null = null;
		let failLogWrite = true;
		const gatedAdapter: FileAdapter = {
			exists: (p) => backing.exists(p),
			read: (p) => backing.read(p),
			mkdir: (p) => backing.mkdir(p),
			list: (p) => backing.list(p),
			remove: (p) => backing.remove(p),
			copy: (from, to) => backing.copy(from, to),
			write: async (p, content) => {
				if (p.includes('/sessions/') && failLogWrite) throw new Error('session log write failed');
				if (p.includes('/checkpoints/') && blockNextCheckpointWrite) {
					blockNextCheckpointWrite = false;
					await new Promise<void>((resolve) => {
						releaseCheckpointWrite = resolve;
					});
				}
				await backing.write(p, content);
			},
		};

		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'Alpha bravo.' },
			adapter: gatedAdapter,
		});
		const session = getActiveSession(h.view);
		const attemptId = session.attemptId();
		const input = h.root.querySelector('input')!;

		// Trigger an autosave that blocks in-flight, then complete the note naturally while session log write fails.
		input.value = 'Alpha ';
		input.dispatch('input');
		blockNextCheckpointWrite = true;
		h.cpTimers.advance(1000);
		await flushMicrotasks();
		expect(releaseCheckpointWrite).not.toBeNull();

		h.advanceClock(2000);
		input.value = 'Alpha bravo.';
		input.dispatch('input');
		await flushMicrotasks();
		releaseCheckpointWrite!();
		await flushMicrotasks();

		// Retryable failure warning appears; frozen checkpoint stays on disk; SessionLog has nothing.
		expect(textOf(h.root.querySelector('.ttr-checkpoint-warning'))).toContain('Could not save this session');
		const retryBtn = findButton(h.root, 'Retry save');
		expect(retryBtn).toBeDefined();
		expect(await h.log.loadMonth('2026-10')).toHaveLength(0);
		const pending = await h.store.load('note.md', 'Alpha bravo.', {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions(h.getSettings()),
			matching: toMatchOptions(h.getSettings()),
		});
		expect(pending.checkpoint?.frozenSummary?.sessionId).toBe(attemptId);

		// Retry after SessionLog recovers: appends frozen summary once and cleans checkpoint without stale resurrection.
		failLogWrite = false;
		retryBtn!.click();
		await flushMicrotasks();

		const savedSessions = await h.log.loadMonth('2026-10');
		expect(savedSessions).toHaveLength(1);
		expect(savedSessions[0]?.sessionId).toBe(attemptId);
		expect(backing.files.has(cpFilePath('note.md'))).toBe(false);
		expect(backing.files.has(`${cpFilePath('note.md')}.bak`)).toBe(false);
		expect(backing.files.has(`${cpFilePath('note.md')}.tmp`)).toBe(false);
		await h.view.onClose();
	});

	it('retries interrupted frozen summary finalization on reopen across month rollover and note edits', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, CP_BASE, CP_DEVICE);
		const log = new SessionLog(adapter, CP_BASE, CP_DEVICE);
		const config: CheckpointConfig = {
			level: 1,
			preset: 'none',
			pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: toExtractOptions({ ...DEFAULT_SETTINGS, minNoteWords: 1 }),
			matching: toMatchOptions({ ...DEFAULT_SETTINGS, minNoteWords: 1 }),
		};
		const frozenSummary = freezeCheckpointSummary({
			sessionId: 'frozen-attempt-1',
			startedAt: '2026-10-31T23:58:00+01:00',
			endedAt: '2026-11-01T00:02:00+01:00',
			dayKey: '2026-10-31',
			mode: 'line',
			level: 1,
			preset: 'none',
			activeSeconds: 45,
			chunks: [],
			netWpm: 20,
			rawWpm: 20,
			wpmKind: 'live',
			accuracy: 1,
			qualifies: true,
			source: 'note',
		}, 'frozen-attempt-1');

		const cp: AttemptCheckpoint = {
			schemaVersion: CHECKPOINT_SCHEMA_VERSION,
			notePath: 'note.md',
			markdownFingerprint: fingerprintMarkdown('Old content before edit.'),
			config,
			configKey: checkpointConfigKey(config),
			attemptId: 'frozen-attempt-1',
			startedAt: '2026-10-31T23:58:00+01:00',
			updatedAt: '2026-11-01T00:02:00+01:00',
			position: { chunkIndex: 0, chunkId: 'note.md:0', characterOffset: 24 },
			characters: [{ chunkId: 'note.md:0', text: 'Old content before edit.', typed: 'Old content before edit.', completed: true }],
			counters: { keystrokes: 24, correctKeystrokes: 24, incorrectKeystrokes: 0, correctCharacters: 24, completedChunks: 1, completedWords: 4 },
			keyTallies: [],
			weakWords: [],
			restartBaseline: {
				position: { chunkIndex: 0, chunkId: 'note.md:0', characterOffset: 0 },
				activeSeconds: 0,
				counters: { keystrokes: 0, correctKeystrokes: 0, incorrectKeystrokes: 0, correctCharacters: 0, completedChunks: 0, completedWords: 0 },
				keyTallies: [],
				weakWords: [],
			},
			activeSeconds: 45,
			frozenSummary,
		};
		await store.save(cp);
		// Simulate an interrupted cleanup where .bak still exists too.
		adapter.files.set(`${cpFilePath('note.md')}.bak`, JSON.stringify(cp));

		// Reopen in November after the note content changed: must finalize the frozen October summary, clean up .bak, and start fresh.
		const h = await setupCheckpointHarness({
			markdownByPath: { 'note.md': 'New edited note content here.' },
			adapter,
			log,
			nowMs: Date.UTC(2026, 10, 2, 10, 0, 0),
		});

		expect(await log.loadMonth('2026-10')).toEqual([frozenSummary.summary]);
		expect(await log.loadMonth('2026-11')).toEqual([]);
		expect(adapter.files.has(cpFilePath('note.md'))).toBe(false);
		expect(adapter.files.has(`${cpFilePath('note.md')}.bak`)).toBe(false);
		expect(getActiveSession(h.view).snapshot().phase).toBe('ready');
		expect(findButton(h.root, 'Resume')).toBeUndefined();
		await h.view.onClose();
	});

	it('keeps non-whole-note, multi-note, random/drill, and unsupported presets usable without durable resume', async () => {
		const markdownByPath = {
			'a.md': '# Heading\n\nAlpha bravo. Charlie delta.',
			'b.md': 'Echo foxtrot golf hotel.',
		};
		const cases: Array<{ label: string; state: Record<string, unknown>; settings?: Partial<PluginSettings> }> = [
			{ label: 'heading selection', state: { selection: { entries: [{ path: 'a.md', headings: [['Heading']] }] } } },
			{ label: 'multi-note selection', state: { selection: { entries: [{ path: 'a.md' }, { path: 'b.md' }] } } },
			{ label: 'random selection', state: { selection: { entries: [{ path: 'a.md' }], source: 'random' } } },
			{ label: 'key drill', state: { drill: { words: ['alpha', 'bravo', 'charlie'] } } },
			{ label: 'timed preset', state: { path: 'a.md' }, settings: { preset: 'time-30' } },
			{ label: 'word-limit preset', state: { path: 'a.md' }, settings: { preset: 'words-25' } },
			{ label: 'Fade level', state: { path: 'a.md' }, settings: { level: 2 } },
		];

		for (const item of cases) {
			const h = await setupCheckpointHarness({
				markdownByPath,
				initialState: item.state,
				settings: item.settings,
			});
			expect(h.root.querySelector('.ttr-checkpoint-limit')?.textContent, item.label).toContain('Durable resume is unavailable');
			expect((h.view as unknown as { activeCheckpoint: unknown }).activeCheckpoint, item.label).toBeNull();
			expect(h.root.querySelector('input'), item.label).not.toBeNull();
			await h.view.onClose();
		}

		// Sentence navigation remains within the supported whole-note checkpoint session.
		const whole = await setupCheckpointHarness({
			markdownByPath: { 'a.md': 'Erster Satz. Zweiter Satz.' },
			initialState: { path: 'a.md' },
		});
		const mainInput = whole.root.querySelector('input')!;
		mainInput.value = 'Erst';
		mainInput.dispatch('input');
		whole.cpTimers.advance(1000);
		await flushMicrotasks();

		whole.root.querySelectorAll('.ttr-sentence-btn')[1]!.click();
		expect(whole.root.querySelector('.ttr-checkpoint-limit')).toBeNull();
		expect((whole.view as unknown as { activeCheckpoint: unknown }).activeCheckpoint).not.toBeNull();
		const selectedInput = whole.root.querySelector('input')!;
		selectedInput.value = 'Zweit';
		selectedInput.dispatch('input');
		await whole.view.onClose();
		const saved = JSON.parse(whole.adapter.files.get(cpFilePath('a.md')) ?? 'null') as AttemptCheckpoint;
		expect(saved.documentProgress?.activeSentenceId).toBeTruthy();
		expect(saved.documentProgress?.ranges).toHaveLength(2);

		const resumed = await whole.openView({ path: 'a.md' });
		expect(resumed.root.querySelector('input')?.value).toBe('Zweit');
		await resumed.view.onClose();
	});
});
