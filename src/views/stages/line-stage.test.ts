import { afterEach, describe, expect, it, vi } from 'vitest';
import { chunkSections } from '../../core/chunk/chunk';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_EXTRACT_OPTIONS, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import { extractSections } from '../../core/extract/extract';
import { DEFAULT_SETTINGS } from '../../core/settings';
import { focusedAttemptContent, lineStartOffsets, utf16OffsetForCodePoints } from '../../modes/line/focused-attempt';
import { createLineSession } from '../../modes/line/session';
import type { LineSessionDeps } from '../../modes/line/session';
import { isTypeableInlineBlock, sentenceButtonLabel } from './inline-controls';
import { buildInlineDocument } from './inline-document';
import type { InlineDocumentBlock, InlineInputSegment } from './inline-document';
import { LineStage } from './line-stage';
import type { StageHost } from './stage';

vi.mock('obsidian', () => ({
	Component: class {
		load(): void {}
		unload(): void {}
	},
	setIcon: () => {},
}));

class TestElement {
	readonly tagName: string;
	readonly classList = {
		tokens: new Set<string>(),
		add: (...cls: string[]) => cls.flatMap((c) => c.split(/\s+/)).filter(Boolean).forEach((t) => this.classList.tokens.add(t)),
		remove: (...cls: string[]) => cls.flatMap((c) => c.split(/\s+/)).filter(Boolean).forEach((t) => this.classList.tokens.delete(t)),
		toggle: (t: string, force?: boolean) => {
			const on = force ?? !this.classList.tokens.has(t);
			if (on) this.classList.tokens.add(t);
			else this.classList.tokens.delete(t);
			return on;
		},
		contains: (t: string) => this.classList.tokens.has(t),
	};
	readonly dataset: Record<string, string> = {};
	readonly style: Record<string, string> = {};
	readonly children: TestElement[] = [];
	parentElement: TestElement | null = null;
	textContent = '';
	value = '';
	disabled = false;
	private readonly attrs = new Map<string, string>();
	private readonly listeners = new Map<string, Array<(ev: unknown) => void>>();

	constructor(tag: string, readonly ownerDocument: { activeElement: TestElement | null }) {
		this.tagName = tag.toUpperCase();
	}

	get firstChild(): TestElement | null {
		return this.children[0] ?? null;
	}
	get nextSibling(): TestElement | null {
		if (!this.parentElement) return null;
		const i = this.parentElement.children.indexOf(this);
		return i >= 0 ? (this.parentElement.children[i + 1] ?? null) : null;
	}
	get isConnected(): boolean {
		return false;
	}
	addClass(...cls: string[]): void { this.classList.add(...cls); }
	removeClass(...cls: string[]): void { this.classList.remove(...cls); }
	toggleClass(cls: string, force?: boolean): void { this.classList.toggle(cls, force); }
	hasClass(cls: string): boolean { return this.classList.contains(cls); }
	setText(text: string): void { this.textContent = text; }
	setCssProps(props: Record<string, string>): void { Object.assign(this.style, props); }
	setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
	getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
	empty(): void {
		for (const c of this.children) c.parentElement = null;
		this.children.length = 0;
		this.textContent = '';
	}
	remove(): void {
		if (!this.parentElement) return;
		const i = this.parentElement.children.indexOf(this);
		if (i >= 0) this.parentElement.children.splice(i, 1);
		this.parentElement = null;
	}
	appendChild<T extends TestElement>(child: T): T {
		child.remove();
		child.parentElement = this;
		this.children.push(child);
		return child;
	}
	insertBefore<T extends TestElement>(child: T, ref: TestElement | null): T {
		if (!ref) return this.appendChild(child);
		child.remove();
		const i = this.children.indexOf(ref);
		if (i < 0) return this.appendChild(child);
		child.parentElement = this;
		this.children.splice(i, 0, child);
		return child;
	}
	createEl(tag: string, opts?: { cls?: string; text?: string; attr?: Record<string, string> }): TestElement {
		const el = new TestElement(tag, this.ownerDocument);
		if (opts?.cls) el.addClass(opts.cls);
		if (opts?.text !== undefined) el.setText(opts.text);
		if (opts?.attr) for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, v);
		return this.appendChild(el);
	}
	createDiv(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): TestElement {
		const el = new TestElement('div', this.ownerDocument);
		if (opts?.cls) el.addClass(opts.cls);
		if (opts?.text !== undefined) el.setText(opts.text);
		if (opts?.attr) for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, v);
		return this.appendChild(el);
	}
	createSpan(opts?: { cls?: string; text?: string; attr?: Record<string, string> }): TestElement {
		const el = new TestElement('span', this.ownerDocument);
		if (opts?.cls) el.addClass(opts.cls);
		if (opts?.text !== undefined) el.setText(opts.text);
		if (opts?.attr) for (const [k, v] of Object.entries(opts.attr)) el.setAttribute(k, v);
		return this.appendChild(el);
	}
	addEventListener(type: string, cb: (ev: unknown) => void): void {
		const list = this.listeners.get(type) ?? [];
		list.push(cb);
		this.listeners.set(type, list);
	}
	focus(): void { this.ownerDocument.activeElement = this; }
	setSelectionRange(): void {}
	getBoundingClientRect(): { width: number; height: number; top: number; bottom: number } { return { width: 0, height: 0, top: 0, bottom: 0 }; }
	querySelectorAll(selector: string): TestElement[] {
		const out: TestElement[] = [];
		const match = (el: TestElement): boolean => selector.startsWith('.') ? el.hasClass(selector.slice(1)) : el.tagName === selector.toUpperCase();
		const walk = (node: TestElement): void => {
			for (const c of node.children) {
				if (match(c)) out.push(c);
				walk(c);
			}
		};
		walk(this);
		return out;
	}
}

function makeDeps(): LineSessionDeps {
	let ms = Date.UTC(2026, 9, 22, 10, 0, 0);
	let ids = 0;
	return { now: () => (ms += 500), newId: () => `s-${++ids}`, tzOffsetMinutes: () => 60 };
}

const segment = { key: 'list-line', slices: [{ text: 'first item' }] } as InlineInputSegment;

describe('inline document controls', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps extracted list text in the active typing surface', () => {
		const list = {
			kind: 'list',
			key: 'note:list',
			notePath: 'note.md',
			sourceStart: 0,
			sourceEnd: 12,
			rawMarkdown: '- first item',
			segments: [segment],
		} as InlineDocumentBlock;

		expect(isTypeableInlineBlock(list)).toBe(true);
	});

	it('makes sentence navigation controls explicit and identifiable', () => {
		expect(sentenceButtonLabel('It uses a three-way handshake.')).toBe('Go to sentence: It uses a three-way handshake.');
	});

	it('keeps marker checks local during an edit on a 200-sentence note', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });
		const md = Array.from({ length: 200 }, (_, index) => `Sentence number ${index} is distinct.`).join(' ');
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const session = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note', level: 1,
		}, makeDeps());
		const checked = vi.fn(() => false);
		const root = new TestElement('div', doc);
		const stage = new LineStage({
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => session, level: () => 1, matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null, renderChunkOrigin: () => {}, pace: () => 40, afterRender: () => {},
			sourceMarkdown: () => md, isSentenceComplete: checked,
		});
		stage.mount(root as unknown as HTMLElement);
		stage.render();
		stage.typed('S'); // Start timing and stabilize the typing phase.
		expect(root.querySelectorAll('.ttr-sentence-btn')).toHaveLength(200);
		checked.mockClear();
		const start = performance.now();
		for (let index = 0; index < 100; index++) stage.typed(index % 2 === 0 ? 'Se' : 'Sen');
		if (process.env.TTR_MEASURE) process.stdout.write(`marker benchmark: ${checked.mock.calls.length} ${(performance.now() - start).toFixed(2)} ms\n`);
		expect(checked.mock.calls.length).toBeLessThanOrEqual(300);
	});

	it('renders long Unicode feedback without slicing the active prefix for every character', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });
		const prefix = 'a😀b'.repeat(150);
		const md = prefix + 'xy.';
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const session = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note', level: 1,
		}, makeDeps());
		const root = new TestElement('div', doc);
		const stage = new LineStage({
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => session, level: () => 1, matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null, renderChunkOrigin: () => {}, pace: () => 40, afterRender: () => {},
			sourceMarkdown: () => md, isSentenceComplete: () => false,
			activeCanonicalPosition: (snapshot) => {
				const snap = snapshot ?? session.snapshot();
				const line = session.document()[snap.chunkIndex]?.lines[snap.lineIndex];
				return line ? { chunkIndex: snap.chunkIndex, offset: utf16OffsetForCodePoints(line.text, line.cursor) } : null;
			},
		});
		stage.mount(root as unknown as HTMLElement);
		stage.render();
		stage.typed(prefix);
		const chars = root.querySelectorAll('.ttr-char');
		const marker = root.querySelectorAll('.ttr-sentence-btn')[0]!;
		const markerWrites = vi.spyOn(marker, 'setAttribute');
		const originalSlice = Object.getOwnPropertyDescriptor(String.prototype, 'slice')?.value as typeof String.prototype.slice;
		let prefixSlices = 0;
		const slice = vi.spyOn(String.prototype, 'slice').mockImplementation(function (this: string, start, end) {
			if (start === 0 && this.valueOf() === md) prefixSlices++;
			return originalSlice.call(this, start, end);
		});
		try {
			const started = performance.now();
			for (let index = 0; index < 30; index++) stage.typed(index % 2 === 0 ? prefix + 'z' : prefix);
			if (process.env.TTR_MEASURE) {
				process.stdout.write('long Unicode inline edits: ' + prefixSlices + ' slices, ' +
					(performance.now() - started).toFixed(2) + ' ms\n');
			}
			stage.typed(prefix + 'z');
			expect(chars[448]?.hasClass('ttr-correct')).toBe(true);
			expect(chars[450]?.hasClass('ttr-wrong')).toBe(true);
			expect(chars[451]?.hasClass('ttr-pending')).toBe(true);
			stage.typed(prefix);
			expect(chars[450]?.hasClass('ttr-pending')).toBe(true);
		} finally {
			slice.mockRestore();
		}
		expect(prefixSlices).toBeLessThan(160);
		expect(markerWrites).not.toHaveBeenCalled();
	});

	it('refreshes reused sentence markers when completion changes without changing character spans', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });
		const md = 'First sentence. Second sentence.';
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const session = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		let complete = false;
		const host: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => session,
			level: () => 1,
			matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null,
			renderChunkOrigin: () => {},
			pace: () => 40,
			afterRender: () => {},
			sourceMarkdown: (path) => (path === 'note.md' ? md : undefined),
			isSentenceComplete: () => complete,
		};
		const root = new TestElement('div', doc);
		const stage = new LineStage(host);
		stage.mount(root as unknown as HTMLElement);
		stage.render();

		const marker = root.querySelectorAll('.ttr-sentence-btn')[0]!;
		const spans = root.querySelectorAll('.ttr-char');
		expect(marker.disabled).toBe(false);

		complete = true;
		stage.render();
		expect(marker.disabled).toBe(true);
		expect(root.querySelectorAll('.ttr-char')).toEqual(spans);

		complete = false;
		stage.render();
		expect(marker.disabled).toBe(false);
		expect(root.querySelectorAll('.ttr-char')).toEqual(spans);
	});

	it('renders leading, internal, trailing, and whole-paragraph read-only gaps and mixed lists with source context', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });

		const md = [
			'[Docs](docs.md) Start prose [mid](mid.md) end. 🎉',
			'',
			'[Only link paragraph](only.md)',
			'',
			'- [Read-only bullet](ro.md)',
			'- 📌 Typeable bullet',
		].join('\n');

		const chunks = chunkSections(extractSections(md, { ...DEFAULT_EXTRACT_OPTIONS, lists: true }), 'folder/note.md');
		const session = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);

		const renderedGaps: Array<{ markdown: string; sourcePath: string }> = [];
		const host: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1, includeLists: true }),
			session: () => session,
			level: () => 1,
			matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null,
			renderChunkOrigin: () => {},
			pace: () => 40,
			afterRender: () => {},
			sourceMarkdown: (path) => (path === 'folder/note.md' ? md : undefined),
			renderMarkdown: async (markdown, el, sourcePath) => {
				renderedGaps.push({ markdown, sourcePath });
				(el as unknown as TestElement).setText(markdown);
			},
		};

		const root = new TestElement('div', doc);
		const stage = new LineStage(host);
		stage.mount(root as unknown as HTMLElement);
		stage.render();

		const docEl = root.querySelectorAll('.ttr-inline-doc')[0]!;
		const p0 = docEl.querySelectorAll('.ttr-doc-paragraph')[0]!;
		expect(p0.hasClass('ttr-doc-has-gaps')).toBe(true);
		expect(p0.querySelectorAll('.ttr-doc-readonly-inline').map((el) => el.textContent)).toEqual([
			'[Docs](docs.md)',
			'[mid](mid.md)',
			'🎉',
		]);
		expect(p0.querySelectorAll('.ttr-char').filter((el) => !el.hasClass('ttr-synthetic')).map((el) => el.textContent).join('')).toBe('Start prose end.');
		// Sentence button after leading gap uses inline marker rather than overlapping the leading gap.
		expect(p0.querySelectorAll('.ttr-sentence-btn')[0]?.hasClass('ttr-sentence-btn-inline')).toBe(true);

		const readonlyPara = docEl.querySelectorAll('.ttr-doc-readonly').find((el) => el.hasClass('ttr-doc-paragraph'));
		expect(readonlyPara).toBeDefined();
		expect(readonlyPara?.hasClass('ttr-doc-pending-source')).toBe(false);
		expect(readonlyPara?.querySelectorAll('.ttr-char')).toHaveLength(0);

		const listItems = docEl.querySelectorAll('.ttr-doc-list-item');
		expect(listItems).toHaveLength(2);
		expect(listItems[0]?.hasClass('ttr-doc-list-item-readonly')).toBe(true);
		expect(listItems[0]?.textContent).toBe('[Read-only bullet](ro.md)');
		expect(listItems[1]?.querySelectorAll('.ttr-doc-readonly-inline').map((el) => el.textContent)).toEqual(['📌']);
		expect(listItems[1]?.querySelectorAll('.ttr-char').map((el) => el.textContent).join('')).toBe('Typeable bullet');

		expect(renderedGaps.every((call) => call.sourcePath === 'folder/note.md')).toBe(true);
	});

	it('preserves retained correct and wrong feedback outside the active edit interval while clearing backspaced characters', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });

		const md = 'First sentence. Second sentence.';
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const main = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const surfaceChunks = main.document().map((item) => ({
			...item,
			lines: item.lines.map((line) => ({
				...line,
				charStates: Array.from(line.text, (_ch, idx) => (idx === 17 ? 'wrong' : idx >= 16 ? 'correct' : 'pending')),
			})),
		}));

		const host: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => main,
			level: () => 1,
			matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null,
			renderChunkOrigin: () => {},
			pace: () => 40,
			afterRender: () => {},
			sourceMarkdown: (path) => (path === 'note.md' ? md : undefined),
			documentSurface: () => surfaceChunks,
			activeCanonicalPosition: () => {
				const snap = main.snapshot();
				const item = main.document()[snap.chunkIndex];
				const line = item?.lines[snap.lineIndex];
				const starts = item ? lineStartOffsets(item.chunk.text, item.lines) : null;
				const lineStart = starts?.[snap.lineIndex];
				if (!line || lineStart === undefined) return null;
				const cursorCp = Array.from(line.typed.slice(0, line.cursor)).length;
				return { chunkIndex: snap.chunkIndex, offset: lineStart + utf16OffsetForCodePoints(line.text, cursorCp) };
			},
		};

		const root = new TestElement('div', doc);
		const stage = new LineStage(host);
		stage.mount(root as unknown as HTMLElement);
		stage.render();

		const charClassAt = (idx: number): { correct: boolean; wrong: boolean; pending: boolean } => {
			const span = root.querySelectorAll('.ttr-char')[idx]!;
			return {
				correct: span.hasClass('ttr-correct'),
				wrong: span.hasClass('ttr-wrong'),
				pending: span.hasClass('ttr-pending'),
			};
		};

		expect(charClassAt(0)).toEqual({ correct: false, wrong: false, pending: true });
		expect(charClassAt(16)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(17)).toEqual({ correct: false, wrong: true, pending: false });

		stage.typed('Fx');
		expect(charClassAt(0)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(1)).toEqual({ correct: false, wrong: true, pending: false });
		expect(charClassAt(2)).toEqual({ correct: false, wrong: false, pending: true });
		expect(charClassAt(16)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(17)).toEqual({ correct: false, wrong: true, pending: false });

		stage.typed('F');
		expect(charClassAt(0)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(1)).toEqual({ correct: false, wrong: false, pending: true });
		expect(charClassAt(16)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(17)).toEqual({ correct: false, wrong: true, pending: false });

		stage.typed('');
		expect(charClassAt(0)).toEqual({ correct: false, wrong: false, pending: true });
		expect(charClassAt(16)).toEqual({ correct: true, wrong: false, pending: false });
		expect(charClassAt(17)).toEqual({ correct: false, wrong: true, pending: false });
	});

	it('clears backspaced characters across surface line boundaries without overwriting prior or later retained feedback', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });

		const md = 'One two three four five. Six seven eight. Nine ten eleven twelve.';
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const main = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const built = buildInlineDocument(main.document(), new Map([['note.md', md]]));
		if (built.status !== 'ready') throw new Error('Expected ready inline document');
		const secondMarker = built.markers[1]!;
		const focusedContent = focusedAttemptContent(chunks, main.document(), secondMarker);
		if (!focusedContent) throw new Error('Expected focused attempt content at second sentence');
		const focused = createLineSession(
			focusedContent.chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const firstSentenceOffset = focusedContent.startOffset;
		const thirdSentenceOffset = md.indexOf('Nine ten eleven twelve.');
		const surfaceChunks = main.document().map((item) => {
			const starts = lineStartOffsets(item.chunk.text, item.lines)!;
			return {
				...item,
				lines: item.lines.map((line, lineIdx) => {
					const lineStart = starts[lineIdx]!;
					return {
						...line,
						charStates: Array.from(line.text, (_ch, idx) => {
							const offset = lineStart + idx;
							if (offset < firstSentenceOffset) return 'correct';
							if (offset >= thirdSentenceOffset) return offset === thirdSentenceOffset + 1 ? 'wrong' : 'correct';
							return 'pending';
						}),
					};
				}),
			};
		});
		expect(surfaceChunks[0]!.lines.length).toBeGreaterThan(1);

		const host: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => focused,
			level: () => 1,
			matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null,
			renderChunkOrigin: () => {},
			pace: () => 40,
			afterRender: () => {},
			sourceMarkdown: (path) => (path === 'note.md' ? md : undefined),
			documentSurface: () => surfaceChunks,
			activeCanonicalPosition: () => {
				const snap = focused.snapshot();
				const item = focused.document()[snap.chunkIndex];
				const line = item?.lines[snap.lineIndex];
				const starts = item ? lineStartOffsets(item.chunk.text, item.lines) : null;
				const lineStart = starts?.[snap.lineIndex];
				if (!line || lineStart === undefined) return null;
				const cursorCp = Array.from(line.typed.slice(0, line.cursor)).length;
				return {
					chunkIndex: focusedContent.firstChunkIndex + snap.chunkIndex,
					offset: (snap.chunkIndex === 0 ? focusedContent.startOffset : 0) + lineStart + utf16OffsetForCodePoints(line.text, cursorCp),
				};
			},
		};

		const root = new TestElement('div', doc);
		const stage = new LineStage(host);
		stage.mount(root as unknown as HTMLElement);
		stage.render();

		const charSpan = (offset: number): TestElement => root.querySelectorAll('.ttr-char')[offset]!;

		stage.typed('Six seven eight. ');
		expect(charSpan(0).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(firstSentenceOffset).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(thirdSentenceOffset - 1).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(thirdSentenceOffset).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(thirdSentenceOffset + 1).hasClass('ttr-wrong')).toBe(true);

		stage.typed('Six seven eight.');
		expect(charSpan(thirdSentenceOffset - 1).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(thirdSentenceOffset).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(thirdSentenceOffset + 1).hasClass('ttr-wrong')).toBe(true);

		stage.typed('');
		expect(charSpan(0).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(firstSentenceOffset).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(thirdSentenceOffset).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(thirdSentenceOffset + 1).hasClass('ttr-wrong')).toBe(true);
	});

	it('clears a pre-existing restored partial on backspace without touching retained feedback after it', () => {
		const doc = { activeElement: null as TestElement | null };
		vi.stubGlobal('window', { getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) });

		const md = 'Congestion control. Next sentence.';
		const chunks = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'note.md');
		const main = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		main.typed('Congestion');
		const nextOffset = md.indexOf('Next sentence.');
		const surfaceChunks = main.document().map((item) => ({
			...item,
			lines: item.lines.map((line) => ({
				...line,
				charStates: Array.from(line.text, (_ch, idx) => (idx < 10 || idx >= nextOffset ? 'correct' : 'pending')),
			})),
		}));

		const host: StageHost = {
			settings: () => ({ ...DEFAULT_SETTINGS, inputPosition: 'inline', lineLayout: 'words', level: 1 }),
			session: () => main,
			level: () => 1,
			matchOptions: () => DEFAULT_MATCH_OPTIONS,
			column: () => null,
			renderChunkOrigin: () => {},
			pace: () => 40,
			afterRender: () => {},
			sourceMarkdown: (path) => (path === 'note.md' ? md : undefined),
			documentSurface: () => surfaceChunks,
			activeCanonicalPosition: () => {
				const snap = main.snapshot();
				const item = main.document()[snap.chunkIndex];
				const line = item?.lines[snap.lineIndex];
				const starts = item ? lineStartOffsets(item.chunk.text, item.lines) : null;
				const lineStart = starts?.[snap.lineIndex];
				if (!line || lineStart === undefined) return null;
				const cursorCp = Array.from(line.typed.slice(0, line.cursor)).length;
				return { chunkIndex: snap.chunkIndex, offset: lineStart + utf16OffsetForCodePoints(line.text, cursorCp) };
			},
		};

		const root = new TestElement('div', doc);
		const stage = new LineStage(host);
		stage.mount(root as unknown as HTMLElement);
		stage.render();

		const charSpan = (idx: number): TestElement => root.querySelectorAll('.ttr-char')[idx]!;
		expect(charSpan(9).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(10).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(nextOffset).hasClass('ttr-correct')).toBe(true);

		stage.typed('Congestio');
		expect(charSpan(8).hasClass('ttr-correct')).toBe(true);
		expect(charSpan(9).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(nextOffset).hasClass('ttr-correct')).toBe(true);

		stage.typed('');
		expect(charSpan(0).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(9).hasClass('ttr-pending')).toBe(true);
		expect(charSpan(nextOffset).hasClass('ttr-correct')).toBe(true);
	});
});
