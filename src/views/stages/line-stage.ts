import { Component, setIcon } from 'obsidian';
import { lineCells } from '../../core/chunk/lines';
import { syntheticStructuralJoinOffsets } from '../../core/chunk/chunk';
import { evaluateLine } from '../../core/match/match';
import type { CharState } from '../../core/match/match';
import { MIN_LINE_CELLS, lineCapacity } from '../../core/settings';

import type { PluginSettings } from '../../core/settings';
import type { LineLayout } from '../../core/types';
import type { LineDocumentChunk, LineDocumentLine, LineSession, LineSnapshot } from '../../modes/line/session';
import type { TypingSession } from '../../modes/types';
import { labelWithHiddenText } from '../a11y';
import { lineStartOffsets } from '../../modes/line/focused-attempt';
import { buildInlineDocument } from './inline-document';
import { isTypeableInlineBlock, sentenceButtonLabel } from './inline-controls';
import type {
	InlineCharStyle,
	InlineDocumentBlock,
	InlineDocumentAnchor,
	InlineDocumentResult,
	InlineInputSegment,
	InlineTextSlice,
} from './inline-document';
import type { Stage, StageHost } from './stage';

/** Cells a space takes: one character plus the 0.5em of word spacing (`--ttr-word-space` in styles.css). */
const SPACE_CELLS = 1.5;

const PROBE_CHARS = 64;
const MAX_LAYOUT_PENALTY = 3;
const TEXT_INDEX_CACHE_SIZE = 8;

interface TextIndex {
	chars: string[];
	/** UTF-16 boundaries, including the end-of-line caret. */
	offsets: number[];
	charIndexAt: Map<number, number>;
}

function firstOffsetAtLeast(offsets: readonly number[], target: number): number {
	let start = 0;
	let end = offsets.length;
	while (start < end) {
		const mid = start + Math.floor((end - start) / 2);
		if (offsets[mid]! < target) start = mid + 1;
		else end = mid;
	}
	return start;
}


interface InlineLineDom {
	row: HTMLElement;
	prompt: HTMLElement;
	spans: HTMLElement[];
	text: string;
	states: CharState[];
	status: LineDocumentLine['status'];
	typed: string;
	cursor: number;
}

interface InlineSegDom extends InlineLineDom {
	lineId: string;
	charStart: number;
	charEnd: number;
	styleKey: string;
	anchorKey: string;
}

interface SegmentSentenceMarker {
	anchor: InlineDocumentAnchor;
	localCharStart: number;
	isGutter: boolean;
}

interface SourceRenderState {
	blocks: Map<string, HTMLElement>;
	readonlyBlocks: Map<string, HTMLElement>;
	listItems: Map<string, HTMLElement>;
	segments: Map<string, InlineSegDom>;
	prefixes: Map<string, HTMLElement>;
	gaps: Map<string, HTMLElement>;
	origins: Map<string, HTMLElement>;
	component: Component;
}

function listItemGroupKey(blockKey: string, seg: InlineInputSegment): string {
	const primarySlice = seg.slices.find((slice) => !slice.synthetic) ?? seg.slices[0];
	const pieceId = seg.pieceId ?? primarySlice?.pieceId;
	const occ = seg.blockOccurrence ?? primarySlice?.blockOccurrence;
	if (pieceId !== undefined && occ !== undefined) return `${blockKey}:item:${pieceId}:${occ}`;
	if (occ !== undefined) return `${blockKey}:item:occ:${occ}`;
	if (pieceId !== undefined) return `${blockKey}:item:piece:${pieceId}`;
	return `${blockKey}:seg:${seg.key}`;
}

function isLineSession(session: TypingSession | null): session is LineSession {
	return session !== null && session.style === 'lines';
}

/** Inline line-practice surface with one mounted input and a source-aware document when available. */
export class LineStage implements Stage {
	readonly layoutKeys: readonly (keyof PluginSettings)[] = ['lineLayout'];

	private linesEl: HTMLElement | null = null;
	private probe: HTMLElement | null = null;
	private probeChar: HTMLElement | null = null;
	private promptSpans: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	/** The typed text drawn over the real input, so a typed space shows as a dot like the prompt's. */
	private typedEl: HTMLElement | null = null;
	private renderedKey = '';
	/** Identifies the layout the session currently has, so an unchanged one is not applied again. */
	private layoutKey = '';
	private layoutCapacity = 0;
	private lastCells = 0;
	/** Characters taken off the width when a line was still found to wrap (a fallback font, say). */
	private layoutPenalty = 0;
	/** Inline Copy can use a width-based session layout to prevent grouped Words rows from wrapping. */
	private inlineWidthFallback = false;
	private relayoutPending = false;
	private inlineLines = new Map<string, InlineLineDom>();
	private inlineOrigins = new Map<number, HTMLElement>();
	private inlineMode = false;
	private inlineOverflowCheckPending = false;
	private followInlineCaret = true;
	private inlineFallbackReason: string | null = null;
	private inlineFallbackNotified = false;
	private sourceDoc: InlineDocumentResult | null = null;
	private projectionDoc: InlineDocumentResult | null = null;
	private sourceSurfaceChunks: readonly LineDocumentChunk[] = [];
	private sourceState: SourceRenderState | null = null;
	private activeSegKey: string | null = null;
	private activePrefix = '';
	private readonly textIndexes = new Map<string, TextIndex>();
	private liveEdit: { chunkIndex: number; lineId: string; startOffset: number; typedEndOffset: number } | null = null;
	private inlineCaretSpan: HTMLElement | null = null;
	private inlineCaretPrompt: HTMLElement | null = null;
	private activeSentenceId: string | null = null;

	constructor(private readonly host: StageHost) {}

	mount(host: HTMLElement): void {
		this.linesEl = host.createDiv({ cls: 'ttr-lines' });
		// An invisible prompt-styled line, used only to measure the width of a character and the room for lines.
		this.probe = host.createDiv({ cls: 'ttr-prompt ttr-probe', attr: { 'aria-hidden': 'true' } });
		this.probeChar = this.probe.createSpan({ text: 'x'.repeat(PROBE_CHARS) });
	}

	destroy(): void {
		this.relayoutPending = true;
		this.liveEdit = null;
		this.textIndexes.clear();
		this.sourceState?.component.unload();
		this.sourceState = null;
	}

	private textIndex(text: string): TextIndex {
		const cached = this.textIndexes.get(text);
		if (cached) return cached;
		const chars = Array.from(text);
		const offsets = [0];
		let offset = 0;
		const charIndexAt = new Map([[0, 0]]);
		for (let index = 0; index < chars.length; index++) {
			offset += chars[index]!.length;
			offsets.push(offset);
			charIndexAt.set(offset, index + 1);
		}
		const result = { chars, offsets, charIndexAt };
		if (this.textIndexes.size >= TEXT_INDEX_CACHE_SIZE) {
			const oldest = this.textIndexes.keys().next().value;
			if (oldest !== undefined) this.textIndexes.delete(oldest);
		}
		this.textIndexes.set(text, result);
		return result;
	}

	private line(): LineSession | null {
		const session = this.host.session();
		return isLineSession(session) ? session : null;
	}

	ownsInput(target: EventTarget | null): boolean {
		return target !== null && target === this.input;
	}

	handleBackspaceAtStart(): boolean {
		if (this.sourceDoc?.status !== 'ready' || !this.input || this.input.value !== '' || this.activePrefix === '') return false;
		const session = this.line();
		if (!session) return false;
		const snap = session.snapshot();
		if (snap.phase === 'finished' || snap.phase === 'paused') return false;
		const match = this.host.matchOptions();
		if (!match.backspace && !match.stopOnError) return false;
		const active = session.document()[snap.chunkIndex]?.lines[snap.lineIndex];
		if (!active) return false;
		const chars = Array.from(active.inputValue ?? '');
		if (chars.length === 0) return false;
		chars.pop();
		const before = this.snapshotKey(snap);
		session.typed(chars.join(''));
		const nextSnap = session.snapshot();
		if (this.snapshotKey(nextSnap) !== before) {
			this.followInlineCaret = true;
			this.render();
		} else {
			this.updateInlineInput(session, nextSnap);
		}
		return true;
	}

	setComposing(on: boolean): void {
		// While an input method is composing, show the input's own text: the drawn copy only knows finished characters.
		if (on) this.input?.addClass('ttr-composing');
		else this.input?.removeClass('ttr-composing');
	}

	focus(): void {
		if (this.line()?.snapshot().phase === 'paused') return;
		this.input?.focus();
	}

	/** Keep the mounted Inline document while moving its active typing projection. */
	prepareSentenceJump(): void {
		this.followInlineCaret = true;
	}

	private indexedDocument: InlineDocumentResult | null = null;
	private readonly markersById = new Map<string, InlineDocumentAnchor>();
	private readonly rangesByLine = new Map<string, Array<{ anchor: InlineDocumentAnchor; range: InlineDocumentAnchor['ranges'][number] }>>();
	private readonly markerButtons = new Map<string, HTMLButtonElement>();

	private indexSentenceMarkers(built: Extract<InlineDocumentResult, { status: 'ready' }>): void {
		if (this.indexedDocument === built) return;
		this.indexedDocument = built;
		this.markersById.clear();
		this.rangesByLine.clear();
		for (const anchor of built.markers) {
			this.markersById.set(anchor.id, anchor);
			for (const range of anchor.ranges) {
				const entries = this.rangesByLine.get(range.lineId) ?? [];
				entries.push({ anchor, range });
				this.rangesByLine.set(range.lineId, entries);
			}
		}
	}

	private refreshSentenceMarkers(lineId: string): void {
		const anchors = new Set(this.rangesByLine.get(lineId)?.map(({ anchor }) => anchor));
		for (const anchor of anchors) {
			const button = this.markerButtons.get(anchor.id);
			if (button) this.updateSentenceMarker(button, anchor);
		}
	}

	// ---- input -------------------------------------------------------------------------------

	/** Identifies which line is active, so a change means the line rows must be rebuilt. */
	private snapshotKey(snap: LineSnapshot): string {
		return `${snap.phase}:${snap.chunk?.id ?? ''}:${snap.chunkIndex}:${snap.lineIndex}`;
	}

	tick(): void {
		// Nothing in this style moves with the clock.
	}

	syncIfStale(): void {
		const snap = this.line()?.snapshot();
		if (snap && this.snapshotKey(snap) !== this.renderedKey && snap.phase !== 'finished') this.render();
	}

	// ---- line layout -------------------------------------------------------------------------

	/** Monospace cells that fit across a prompt line right now, or null if the pane is not measurable. */
	private measureCells(): number | null {
		const probe = this.probe;
		const char = this.probeChar;
		if (!probe || !char || !probe.isConnected) return null;
		const charWidth = char.getBoundingClientRect().width / PROBE_CHARS;
		const style = window.getComputedStyle(probe);
		const room = probe.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		if (!(charWidth > 0) || !(room > 0)) return null;
		return Math.floor(room / charWidth);
	}

	private desiredLayout(): LineLayout | null {
		const settings = this.host.settings();
		// The full-width column must be in place before the room is measured.
		this.host.column()?.toggleClass('ttr-fit', settings.lineLayout === 'fit' && this.host.session() !== null);
		if (settings.lineLayout === 'words' && !(this.inlineMode && this.inlineWidthFallback)) return { kind: 'words' };
		const cells = this.measureCells();
		if (cells === null) return null;
		if (cells !== this.lastCells) {
			this.lastCells = cells;
			this.layoutPenalty = 0;
		}
		const capacity = Math.max(MIN_LINE_CELLS, lineCapacity(cells, settings) - this.layoutPenalty);
		this.layoutCapacity = capacity;
		return { kind: 'width', maxCells: capacity, spaceCells: SPACE_CELLS };
	}

	/** Give the session the layout the pane calls for. True if the lines changed. */
	private applyLayout(): boolean {
		const session = this.line();
		if (!session) return false;
		const layout = this.desiredLayout();
		if (!layout) return false;
		const key = JSON.stringify(layout);
		if (key === this.layoutKey) return false;
		this.layoutKey = key;
		this.sourceDoc = null;
		session.setLineLayout(layout);
		this.host.setDocumentSurfaceLayout?.(layout);
		return true;
	}

	relayout(settingsChanged: boolean): boolean {
		if (settingsChanged) {
			this.layoutPenalty = 0;
			this.inlineWidthFallback = false;
			this.inlineOverflowCheckPending = true;
			this.sourceDoc = null;
		}
		this.retryInlineWordsWhenWider();
		const recut = this.applyLayout();
		if (recut || (this.inlineMode && this.inlineOverflowCheckPending)) {
			this.render();
			return true;
		}
		return false;
	}

	scheduleRelayout(): void {
		if (this.relayoutPending || !this.line()) return;
		this.relayoutPending = true;
		window.requestAnimationFrame(() => {
			this.relayoutPending = false;
			const session = this.line();
			if (!session || session.snapshot().phase === 'finished') return;
			if (this.inlineMode) this.inlineOverflowCheckPending = true;
			this.retryInlineWordsWhenWider();
			if (this.applyLayout() || (this.inlineMode && this.inlineOverflowCheckPending)) this.render();
		});
	}

	/** Retry the saved Words layout after a fallback pane has gained measurable width. */
	private retryInlineWordsWhenWider(): void {
		if (!this.inlineMode || !this.inlineWidthFallback || this.host.settings().lineLayout !== 'words') return;
		const cells = this.measureCells();
		if (cells === null || cells <= this.lastCells) return;
		this.lastCells = cells;
		this.layoutPenalty = 0;
		this.inlineWidthFallback = false;
		this.layoutKey = '';
	}

	/**
	 * If a line that should fit still wraps (a fallback font, an emoji), take a character off the
	 * width and cut again, up to three times, so text never spills past the right end.
	 */
	private guardOverflow(): void {
		const probe = this.probe;
		if (!probe || this.layoutKey === '' || (!this.inlineMode && this.layoutKey.includes('"words"')) || this.layoutPenalty >= MAX_LAYOUT_PENALTY) return;
		const single = probe.getBoundingClientRect().height;
		if (!(single > 0)) return;
		const rows: HTMLElement[] = this.linesEl ? Array.from(this.linesEl.querySelectorAll<HTMLElement>('.ttr-prompt')) : [];
		const wrapped = rows.some((row) => {
			if (window.getComputedStyle(row).display === 'inline') return false;
			if (row.closest('.ttr-doc-list-item') && !row.closest('.ttr-inline-active')) return false;
			const limit = row.dataset.heading === '1'
				? parseFloat(window.getComputedStyle(row).lineHeight) || single * 2
				: single;
			if (row.getBoundingClientRect().height <= limit * 1.5) return false;
			const cells = Number(row.dataset.cells);
			// A lone token wider than the pane cannot be fixed by cutting the session into more lines.
			return cells <= this.layoutCapacity || (this.inlineMode && row.textContent?.includes(' '));
		});
		if (!wrapped) return;
		if (this.inlineMode && this.host.settings().lineLayout === 'words') this.inlineWidthFallback = true;
		this.layoutPenalty += 1;
		this.layoutKey = '';
		this.sourceDoc = null;
		if (this.inlineMode) this.inlineOverflowCheckPending = true;
		if (this.applyLayout()) this.render();
	}

	// ---- drawing -----------------------------------------------------------------------------

	typed(value: string): void {
		const session = this.line();
		if (!session) return;
		const before = this.snapshotKey(session.snapshot());
		const fullValue = this.sourceDoc?.status === 'ready' ? `${this.activePrefix}${value}` : value;
		session.typed(fullValue);
		const snap = session.snapshot();
		if (snap.phase === 'finished') return;
		if (this.snapshotKey(snap) !== before) {
			this.followInlineCaret = true;
			this.render();
		} else {
			this.updateInlineInput(session, snap);
		}
	}

	render(): void {
		const session = this.line();
		const linesEl = this.linesEl;
		if (!session || !linesEl) return;
		const snap = session.snapshot();
		const settings = this.host.settings();
		this.renderedKey = this.snapshotKey(snap);
		this.host.column()?.toggleClass('ttr-fit', settings.lineLayout === 'fit');

		// The source-aware renderer exposes answer text. Fade and Hint therefore use
		// the established masked Inline surface, which keeps the real input in place.
		if (this.host.level() !== 1) {
			this.liveEdit = null;
			this.sourceDoc = null;
			this.projectionDoc = null;
			this.sourceSurfaceChunks = [];
			this.renderInline(session.document(), snap);
			return;
		}

		const activeChunks = session.document();
		const surfaceChunks = this.host.documentSurface?.() ?? activeChunks;
		const built = this.resolveSourceDocument(surfaceChunks);
		if (built?.status === 'fallback') {
			this.triggerInlineFallback(built.reason, false);
			this.liveEdit = null;
			this.sourceDoc = null;
			this.projectionDoc = null;
			this.sourceSurfaceChunks = [];
			this.renderInline(activeChunks, snap);
			return;
		}
		if (built?.status === 'ready') {
			this.sourceDoc = built;
			const projectionSources = surfaceChunks === activeChunks ? null : this.sourceMarkdownByChunks(activeChunks);
			this.projectionDoc = surfaceChunks === activeChunks
				? built
				: projectionSources ? buildInlineDocument(activeChunks, projectionSources) : null;
			this.sourceSurfaceChunks = surfaceChunks;
			this.renderSourceInline(built, surfaceChunks, snap);
			return;
		}

		this.liveEdit = null;
		this.sourceDoc = null;
		this.projectionDoc = null;
		this.sourceSurfaceChunks = [];
		this.renderInline(activeChunks, snap);
	}

	private resetInlineDocument(): void {
		if (!this.inlineMode) return;
		this.inlineMode = false;
		this.inlineLines.clear();
		this.inlineOrigins.clear();
		this.sourceDoc = null;
		this.projectionDoc = null;
		this.sourceSurfaceChunks = [];
		this.sourceState?.component.unload();
		this.sourceState = null;
		this.activeSegKey = null;
		this.activePrefix = '';
		this.liveEdit = null;
		this.clearInlineCaret();
		this.activeSentenceId = null;
		this.linesEl?.removeClass('ttr-inline-doc');
		this.input = null;
		this.typedEl = null;
	}

	private resolveSourceDocument(chunks: readonly LineDocumentChunk[]): InlineDocumentResult | null {
		if (this.sourceDoc) return this.sourceDoc;
		const sourceByPath = this.sourceMarkdownByChunks(chunks);
		return sourceByPath ? buildInlineDocument(chunks, sourceByPath) : null;
	}

	private sourceMarkdownByChunks(chunks: readonly LineDocumentChunk[]): Map<string, string> | null {
		const hasSource = chunks.some((item) => this.host.sourceMarkdown?.(item.chunk.notePath) !== undefined);
		const hasProvenance = chunks.some((item) => item.chunk.provenance !== undefined);
		if (!hasSource && !hasProvenance) return null;

		const sourceByPath = new Map<string, string>();
		for (const item of chunks) {
			if (sourceByPath.has(item.chunk.notePath)) continue;
			const md = this.host.sourceMarkdown?.(item.chunk.notePath);
			if (md !== undefined) sourceByPath.set(item.chunk.notePath, md);
		}
		return sourceByPath;
	}

	private triggerInlineFallback(reason: string, rerender = true): void {
		this.inlineFallbackReason = reason;
		if (!this.inlineFallbackNotified) {
			this.inlineFallbackNotified = true;
			this.host.onInlineFallback?.(reason);
		}
		this.resetInlineDocument();
		if (rerender) this.render();
	}

	/**
	 * Render a read-only Inline Copy document into `host` from session-local presentation state,
	 * without creating an input, caret, or moving focus.
	 */
	renderInlineReview(host: HTMLElement, chunks: readonly LineDocumentChunk[], component?: Component): void {
		host.empty();
		const docEl = host.createDiv({ cls: 'ttr-lines ttr-inline-doc' });
		const built = this.resolveSourceDocumentForReview(chunks);
		if (built && built.status === 'ready') {
			const owned = component ?? new Component();
			if (!component) owned.load();
			const state: SourceRenderState = {
				blocks: new Map(),
				readonlyBlocks: new Map(),
				listItems: new Map(),
				segments: new Map(),
				prefixes: new Map(),
				gaps: new Map(),
				origins: new Map(),
				component: owned,
			};
			this.syncSourceDocument(docEl, built, chunks, state, false, false);
			return;
		}
		this.syncInlineDocument(docEl, chunks, new Map(), new Map());
	}

	private resolveSourceDocumentForReview(chunks: readonly LineDocumentChunk[]): InlineDocumentResult | null {
		if (!this.host.sourceMarkdown) return null;
		const sourceByPath = new Map<string, string>();
		for (const item of chunks) {
			if (sourceByPath.has(item.chunk.notePath)) continue;
			const md = this.host.sourceMarkdown(item.chunk.notePath);
			if (md !== undefined) sourceByPath.set(item.chunk.notePath, md);
		}
		if (sourceByPath.size === 0) return null;
		return buildInlineDocument(chunks, sourceByPath);
	}

	private renderSourceInline(
		built: Extract<InlineDocumentResult, { status: 'ready' }>,
		chunks: readonly LineDocumentChunk[],
		snap: LineSnapshot,
	): void {
		const host = this.linesEl;
		if (!host) return;
		if (!this.inlineMode || !this.sourceState) {
			this.inlineOverflowCheckPending = true;
			host.empty();
			host.addClass('ttr-inline-doc');
			this.inlineLines.clear();
			this.inlineOrigins.clear();
			this.sourceState?.component.unload();
			const component = new Component();
			component.load();
			this.sourceState = {
				blocks: new Map(),
				readonlyBlocks: new Map(),
				listItems: new Map(),
				segments: new Map(),
				prefixes: new Map(),
				gaps: new Map(),
				origins: new Map(),
				component,
			};
			this.input = null;
			this.inlineMode = true;
		}

		this.clearActiveSentenceDecoration();
		this.indexSentenceMarkers(built);
		this.syncSourceDocument(host, built, chunks, this.sourceState, true);
		this.markerButtons.clear();
		host.querySelectorAll<HTMLButtonElement>('.ttr-sentence-btn').forEach((button) => {
			const id = button.dataset.sentenceAnchorId;
			if (id) this.markerButtons.set(id, button);
		});
		if (!this.input) {
			this.input = host.createEl('input', {
				cls: 'ttr-input ttr-inline-input',
				attr: { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' },
			});
			labelWithHiddenText(this.input, 'Type the active line');
		}
		if (this.input.parentElement !== host) host.appendChild(this.input);
		this.liveEdit = null;
		this.updateInlineInput(this.line(), snap);
		this.host.afterRender();
		if (snap.phase !== 'paused' && !this.input.disabled && this.input.ownerDocument.activeElement !== this.input) this.input.focus({ preventScroll: true });
		if (this.followInlineCaret) {
			this.followInlineCaret = false;
			this.scrollInlineCaret();
		}
		if (this.inlineOverflowCheckPending) {
			this.inlineOverflowCheckPending = false;
			this.guardOverflow();
		}
	}

	private renderInline(chunks: readonly LineDocumentChunk[], snap: LineSnapshot): void {
		const host = this.linesEl;
		if (!host) return;
		if (!this.inlineMode || this.sourceState) {
			this.inlineOverflowCheckPending = true;
			host.empty();
			host.addClass('ttr-inline-doc');
			this.inlineLines.clear();
			this.inlineOrigins.clear();
			this.sourceState?.component.unload();
			this.sourceState = null;
			this.input = null;
			this.inlineMode = true;
		}

		this.syncInlineDocument(host, chunks, this.inlineLines, this.inlineOrigins);
		if (!this.input) {
			this.input = host.createEl('input', {
				cls: 'ttr-input ttr-inline-input',
				attr: { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' },
			});
			labelWithHiddenText(this.input, 'Type the active line');
		}
		if (this.input.parentElement !== host) host.appendChild(this.input);
		this.liveEdit = null;
		this.updateInlineInput(this.line(), snap);
		this.host.afterRender();
		if (snap.phase !== 'paused' && this.input?.ownerDocument.activeElement !== this.input) this.input?.focus({ preventScroll: true });
		if (this.followInlineCaret) {
			this.followInlineCaret = false;
			this.scrollInlineCaret();
		}
		if (this.inlineOverflowCheckPending) {
			this.inlineOverflowCheckPending = false;
			this.guardOverflow();
		}
	}

	/** Update the active line and caret without walking or reconciling the rest of the document. */
	private updateInlineInput(session: LineSession | null, snap: LineSnapshot): void {
		const item = session?.document()[snap.chunkIndex];
		const active = item?.lines[snap.lineIndex] ?? null;

		if (!this.input) {
			return;
		}
		const input = this.input;
		const correction = this.host.correctionCaret?.();
		if (correction && this.sourceDoc?.status === 'ready' && this.sourceState) {
			const seg = this.sourceDoc.segmentsByLineId.get(correction.lineId)?.find(({ charStart, charEnd }) =>
				correction.charIndex >= charStart && correction.charIndex < charEnd);
			const dom = seg ? this.sourceState.segments.get(seg.key) : undefined;
			if (seg && dom) {
				if (this.activeSegKey && this.activeSegKey !== seg.key) {
					this.sourceState.segments.get(this.activeSegKey)?.row.removeClass('ttr-inline-active');
				}
				this.activeSegKey = seg.key;
				dom.row.addClass('ttr-inline-active');
				this.setInlineCaret(dom, correction.charIndex - seg.charStart);
				this.updateActiveSentenceAt(correction.lineId, correction.charIndex);
				this.liveEdit = null;
				this.activePrefix = '';
				input.value = '';
				input.disabled = false;
				return;
			}
		}
		if (this.host.inCorrectionReview?.()) {
			this.clearInlineCaret();
			this.clearActiveSentenceDecoration();
			input.value = '';
			input.disabled = true;
			return;
		}
		if (active && this.sourceDoc?.status === 'ready' && this.sourceState && this.projectionDoc?.status === 'ready') {
			const typedChars = Array.from(active.typed);
			const cursorCodePoints = active.cursor;
			const typedStart = Math.max(0, cursorCodePoints - typedChars.length);
			const activeIndex = this.textIndex(active.text);
			const projectionStarts = item ? lineStartOffsets(item.chunk.text, item.lines) : null;
			const lineStart = projectionStarts?.[snap.lineIndex] ?? 0;
			const auto = new Set(active.autoConsumedOffsets ?? []);
			const synthetic = item ? syntheticStructuralJoinOffsets(item.chunk) : new Set<number>();
			const typedPrefix = (end: number): string => {
				let result = '';
				for (let index = 0; index < Math.min(Math.max(0, end - typedStart), typedChars.length); index++) {
					const lineCharIndex = typedStart + index;
					const offset = lineStart + (activeIndex.offsets[lineCharIndex] ?? active.text.length);
					if (!auto.has(offset) && !synthetic.has(offset)) result += typedChars[index] ?? '';
				}
				return result;
			};
			const projectionSegments = this.projectionDoc.segmentsByLineId.get(active.id) ?? [];
			const projectionSeg = this.activeSegmentFor(projectionSegments, cursorCodePoints);
			if (!projectionSeg) {
				if (input.value !== (active.inputValue ?? '')) input.value = active.inputValue ?? '';
				input.disabled = snap.phase === 'paused';
				this.clearInlineCaret();
				return;
			}
			const rawValue = Array.from(active.inputValue ?? '');
			const typedBeforeSegment = typedPrefix(projectionSeg.charStart);
			const expectedPrefix = active.text.slice(0, activeIndex.offsets[typedStart] ?? active.text.length);
			const segTyped = rawValue.slice(Array.from(typedBeforeSegment).length).join('');
			this.activePrefix = expectedPrefix + typedBeforeSegment;
			const canonical = this.host.activeCanonicalPosition?.(snap) ?? null;
			if (!canonical) {
				this.liveEdit = null;
				this.activeSegKey = projectionSeg.key;
				for (const seg of projectionSegments) {
					const dom = this.sourceState.segments.get(seg.key);
					if (dom) this.updateSourceSegmentProgress(dom, active, seg, seg.key === projectionSeg.key);
				}
				const segDom = this.sourceState.segments.get(projectionSeg.key);
				if (segDom) this.setInlineCaret(segDom, Math.max(0, cursorCodePoints - projectionSeg.charStart));
				else this.clearInlineCaret();
				this.updateActiveSentenceAt(active.id, cursorCodePoints);
				this.refreshSentenceMarkers(active.id);
				if (input.value !== segTyped) input.value = segTyped;
				input.disabled = snap.phase === 'paused';
				if (input.ownerDocument.activeElement === input && !input.classList.contains('ttr-composing')) {
					const cursor = segTyped.length;
					input.setSelectionRange(cursor, cursor);
				}
				return;
			}
			const surfaceChunk = canonical ? this.sourceSurfaceChunks[canonical.chunkIndex] : undefined;
			const starts = surfaceChunk ? lineStartOffsets(surfaceChunk.chunk.text, surfaceChunk.lines) : null;
			const surfaceLineIndex = starts?.findIndex((start, index) => {
				const line = surfaceChunk?.lines[index];
				return line !== undefined && start !== undefined && canonical !== null &&
					canonical.offset >= start && canonical.offset <= start + line.text.length;
			}) ?? -1;
			const surfaceLine = surfaceChunk?.lines[surfaceLineIndex];
			const surfaceLineStart = starts?.[surfaceLineIndex];
			const lineOffset = canonical && surfaceLineStart !== undefined ? canonical.offset - surfaceLineStart : -1;
			const lineCharOffset = surfaceLine && lineOffset >= 0
				? this.textIndex(surfaceLine.text).charIndexAt.get(lineOffset) ?? -1
				: -1;
			const surfaceSegments = surfaceLine ? this.sourceDoc.segmentsByLineId.get(surfaceLine.id) ?? [] : [];
			const surfaceSeg = surfaceSegments.find((seg, index) =>
				lineCharOffset >= seg.charStart && (lineCharOffset < seg.charEnd || index === surfaceSegments.length - 1 && lineCharOffset === seg.charEnd));
			const segDom = surfaceSeg ? this.sourceState.segments.get(surfaceSeg.key) : undefined;
			if (surfaceChunk && starts && surfaceLine && surfaceLineStart !== undefined && surfaceSeg && segDom && lineCharOffset >= surfaceSeg.charStart) {
				const localOffset = Math.min(segDom.spans.length, lineCharOffset - surfaceSeg.charStart);
				this.setInlineCaret(segDom, localOffset);
				const activeTypedStartUtf16 = activeIndex.offsets[typedStart] ?? active.text.length;
				const activeTypedEndUtf16 = activeIndex.offsets[cursorCodePoints] ?? active.text.length;
				const activeStartOffset = canonical.offset - (activeTypedEndUtf16 - activeTypedStartUtf16);
				const activeTypedEndOffset = canonical.offset;
				const prev = this.liveEdit;
				const prevTypedEndOffset = prev &&
					prev.chunkIndex === canonical.chunkIndex &&
					prev.lineId === active.id &&
					prev.startOffset === activeStartOffset
					? prev.typedEndOffset
					: activeTypedEndOffset;
				this.updateCanonicalCharacterFeedback(active, activeIndex, activeStartOffset, activeTypedStartUtf16, activeTypedEndOffset, prevTypedEndOffset, surfaceChunk, starts);
				this.liveEdit = {
					chunkIndex: canonical.chunkIndex,
					lineId: active.id,
					startOffset: activeStartOffset,
					typedEndOffset: activeTypedEndOffset,
				};
				this.updateActiveSentenceAt(surfaceLine.id, lineCharOffset);
				if (this.activeSegKey && this.activeSegKey !== surfaceSeg.key) {
					this.sourceState.segments.get(this.activeSegKey)?.row.removeClass('ttr-inline-active');
				}
				this.activeSegKey = surfaceSeg.key;
				for (const seg of surfaceSegments) this.sourceState.segments.get(seg.key)?.row.toggleClass('ttr-inline-active', seg.key === surfaceSeg.key);
			} else {
				this.liveEdit = null;
				this.clearInlineCaret();
				this.updateActiveSentenceAt('', -1);
			}
			if (input.value !== segTyped) input.value = segTyped;
			input.disabled = snap.phase === 'paused';
			if (input.ownerDocument.activeElement === input && !input.classList.contains('ttr-composing')) {
				const selection = segTyped.length;
				input.setSelectionRange(selection, selection);
			}
			return;
		}
		if (active) {
			this.activeSegKey = null;
			this.activePrefix = '';
			const rendered = this.inlineLines.get(active.id);
			if (rendered) this.updateInlineProgress(rendered, active);
			if (rendered) this.setInlineCaret(rendered, active.cursor);
			if (input.value !== (active.inputValue ?? '')) input.value = active.inputValue ?? '';
			input.disabled = snap.phase === 'paused';
			if (input.ownerDocument.activeElement === input && !input.classList.contains('ttr-composing')) {
				input.setSelectionRange(input.value.length, input.value.length);
			}
		} else {
			this.clearInlineCaret();
			this.clearActiveSentenceDecoration();
			input.value = '';
			input.disabled = snap.phase === 'finished';
		}
	}

	private clearInlineCaret(): void {
		this.inlineCaretSpan?.removeClass('ttr-inline-caret-before');
		this.inlineCaretPrompt?.removeClass('ttr-inline-caret-end');
		this.inlineCaretSpan = null;
		this.inlineCaretPrompt = null;
	}

	private isSentenceComplete(anchor: InlineDocumentAnchor): boolean {
		const accepted = this.host.isSentenceComplete?.(anchor);
		if (accepted !== undefined) return accepted;
		const surface = this.host.documentSurface?.();
		if (!surface || anchor.ranges.length === 0) return false;
		return anchor.ranges.every((range) => {
			const line = surface[range.chunkIndex]?.lines.find((item) => item.id === range.lineId);
			if (!line || range.lineCharEnd <= range.lineCharStart) return false;
			const states = line.charStates.slice(range.lineCharStart, range.lineCharEnd);
			return states.length === range.lineCharEnd - range.lineCharStart && states.every((state) => state === 'correct');
		});
	}

	private clearActiveSentenceDecoration(): void {
		if (this.activeSentenceId && this.sourceDoc?.status === 'ready') {
			const previous = this.markersById.get(this.activeSentenceId);
			if (previous) this.toggleSentenceDecoration(previous, false);
		}
		this.activeSentenceId = null;
	}

	private updateActiveSentenceAt(lineId: string, charOffset: number): void {
		if (this.sourceDoc?.status !== 'ready' || !this.sourceState) return;
		const candidates = this.rangesByLine.get(lineId) ?? [];
		let active: InlineDocumentAnchor | null = null;
		let last: InlineDocumentAnchor | null = null;
		let lastEnd = -1;
		let previous: InlineDocumentAnchor | null = null;
		let previousEnd = -1;
		for (const { anchor, range } of candidates) {
			const end = range.lineCharEnd;
			if (charOffset >= range.lineCharStart && charOffset < end) {
				active = anchor;
				break;
			}
			if (end > lastEnd) {
				last = anchor;
				lastEnd = end;
			}
			if (end < charOffset && end > previousEnd) {
				previous = anchor;
				previousEnd = end;
			}
		}
		active ??= charOffset === lastEnd ? last : previous;
		if (active?.id === this.activeSentenceId) return;
		this.clearActiveSentenceDecoration();
		if (!active) return;
		this.toggleSentenceDecoration(active, true);
		this.activeSentenceId = active.id;
	}

	private toggleSentenceDecoration(anchor: InlineDocumentAnchor, on: boolean): void {
		for (const range of anchor.ranges) {
			const dom = this.sourceState?.segments.get(range.segmentKey);
			if (!dom) continue;
			for (let index = range.segmentCharStart; index < range.segmentCharEnd; index++) {
				dom.spans[index]?.toggleClass('ttr-inline-sentence-active', on);
			}
		}
	}

	private updateCanonicalCharacterFeedback(
		active: LineDocumentLine,
		activeIndex: TextIndex,
		activeStartOffset: number,
		activeTypedStartUtf16: number,
		activeTypedEndOffset: number,
		prevTypedEndOffset: number,
		surfaceChunk: LineDocumentChunk,
		surfaceStarts: readonly number[],
	): void {
		const sourceDoc = this.sourceDoc;
		const updateEndOffset = Math.max(activeTypedEndOffset, prevTypedEndOffset);
		if (updateEndOffset <= activeStartOffset || sourceDoc?.status !== 'ready') return;
		for (let lineIdx = 0; lineIdx < surfaceChunk.lines.length; lineIdx++) {
			const line = surfaceChunk.lines[lineIdx];
			const lineStart = surfaceStarts[lineIdx];
			if (!line || lineStart === undefined) continue;
			const lineEnd = lineStart + line.text.length;
			if (lineEnd <= activeStartOffset || lineStart >= updateEndOffset) continue;
			this.refreshSentenceMarkers(line.id);
			const segments = sourceDoc.segmentsByLineId.get(line.id) ?? [];
			if (segments.length === 0) continue;
			const surfaceIndex = this.textIndex(line.text);
			const from = firstOffsetAtLeast(surfaceIndex.offsets, activeStartOffset - lineStart);
			const to = firstOffsetAtLeast(surfaceIndex.offsets, updateEndOffset - lineStart);
			for (const segment of segments) {
				const dom = this.sourceState?.segments.get(segment.key);
				if (!dom) continue;
				const start = Math.max(from, segment.charStart);
				const end = Math.min(to, segment.charStart + dom.spans.length);
				for (let index = start; index < end; index++) {
					const charOffset = lineStart + surfaceIndex.offsets[index]!;
					const local = index - segment.charStart;
					if (charOffset >= activeTypedEndOffset) {
						this.setSourceCharacterState(dom, local, 'pending');
						continue;
					}
					const activeChar = activeIndex.charIndexAt.get(activeTypedStartUtf16 + charOffset - activeStartOffset);
					if (activeChar === undefined || surfaceIndex.chars[index] !== activeIndex.chars[activeChar]) continue;
					this.setSourceCharacterState(dom, local, active.charStates[activeChar] ?? 'pending');
				}
			}
		}
	}

	private setInlineCaret(line: Pick<InlineLineDom, 'prompt' | 'spans'>, index: number): void {
		const span = line.spans[index];
		if (span ? this.inlineCaretSpan === span : this.inlineCaretPrompt === line.prompt) return;
		this.clearInlineCaret();
		if (span) {
			span.addClass('ttr-inline-caret-before');
			this.inlineCaretSpan = span;
		} else {
			line.prompt.addClass('ttr-inline-caret-end');
			this.inlineCaretPrompt = line.prompt;
		}
	}

	private activeSegmentFor(segments: readonly InlineInputSegment[], typedCodePoints: number): InlineInputSegment | null {
		if (segments.length === 0) return null;
		for (const seg of segments) {
			if (typedCodePoints < seg.charEnd) return seg;
		}
		return segments[segments.length - 1] ?? null;
	}

	private syncSourceDocument(
		host: HTMLElement,
		built: Extract<InlineDocumentResult, { status: 'ready' }>,
		chunks: readonly LineDocumentChunk[],
		state: SourceRenderState,
		allowFallback: boolean,
		interactiveMarkers = true,
	): void {
		const lineLookup = new Map<string, LineDocumentLine>();
		const firstChunkByNote = new Map<string, LineDocumentChunk>();
		for (const item of chunks) {
			if (!firstChunkByNote.has(item.chunk.notePath)) firstChunkByNote.set(item.chunk.notePath, item);
			for (const line of item.lines) lineLookup.set(line.id, line);
		}

		const ordered: HTMLElement[] = [];
		const wantedBlocks = new Set<string>();
		const wantedReadonly = new Set<string>();
		const wantedListItems = new Set<string>();
		const wantedSegs = new Set<string>();
		const wantedPrefixes = new Set<string>();
		const wantedGaps = new Set<string>();
		const wantedOrigins = new Set<string>();

		const showNoteOrigins = built.sections.length > 1;
		for (const section of built.sections) {
			if (showNoteOrigins) {
				const firstChunk = firstChunkByNote.get(section.notePath);
				if (firstChunk) {
					let originEl = state.origins.get(section.notePath);
					if (!originEl) {
						originEl = host.createDiv({ cls: 'ttr-inline-origin' });
						this.host.renderChunkOrigin(originEl, firstChunk.chunk);
						state.origins.set(section.notePath, originEl);
					}
					ordered.push(originEl);
					wantedOrigins.add(section.notePath);
				}
			}

			for (const block of section.blocks) {
				const segments: readonly InlineInputSegment[] = block.kind === 'fallback' ? block.segments : (block.segments ?? []);
				const isTypeable = isTypeableInlineBlock(block);
				if (!isTypeable) {
					let roEl = state.readonlyBlocks.get(block.key);
					if (!roEl) {
						roEl = this.createReadonlyBlock(host, block, state.component, allowFallback);
						state.readonlyBlocks.set(block.key, roEl);
					}
					const isReadonlyOnly =
						(block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'list') && Boolean(block.readonlyOnly);
					if (!isReadonlyOnly && (block.kind === 'paragraph' || (block.kind === 'list' && this.host.settings().includeLists))) {
						roEl.addClass('ttr-doc-pending-source');
					}
					ordered.push(roEl);
					wantedReadonly.add(block.key);
					continue;
				}

				let blockEl = state.blocks.get(block.key);
				if (!blockEl) {
					blockEl = block.kind === 'heading'
						? host.createEl(`h${block.level}`, { cls: `ttr-doc-block ttr-doc-heading ttr-doc-h${block.level}` })
						: block.kind === 'paragraph'
							? host.createEl('p', { cls: 'ttr-doc-block ttr-doc-paragraph' })
							: block.kind === 'list'
								? host.createEl(/^\s*\d+[.)]/m.test(block.rawMarkdown) ? 'ol' : 'ul', { cls: 'ttr-doc-block ttr-doc-list' })
							: block.kind === 'code'
								? host.createEl('pre', { cls: 'ttr-doc-block ttr-doc-code' })
								: host.createDiv({ cls: `ttr-doc-block ${block.kind === 'fallback' ? 'ttr-doc-fallback' : 'ttr-doc-code'}` });
					state.blocks.set(block.key, blockEl);
				}
				if (block.kind === 'fallback') {
					blockEl.dataset.reducedFidelity = 'true';
					blockEl.setAttribute('aria-label', 'Practice text shown without exact Markdown source mapping');
				}
				const hasInlineGaps =
					segments.some((seg) => seg.trailingGap !== undefined || seg.leadingGap !== undefined) ||
					(block.kind === 'paragraph' && (block.leadingPrefixParts?.some((part) => part.kind === 'gap') ?? false));
				blockEl.toggleClass('ttr-doc-has-gaps', hasInlineGaps);

				const listItems = block.kind === 'list' ? block.items : undefined;
				const listGroups = block.kind === 'list' && !listItems ? this.groupListSegments(block.key, segments, lineLookup) : null;
				const gutterSegKeys = listItems
					? new Set(listItems.map((item) => item.segments[0]?.key).filter((key): key is string => key !== undefined))
					: listGroups
					? new Set(listGroups.map((group) => group.segments[0]?.key).filter((key): key is string => key !== undefined))
					: null;

				const segByKey = new Map(segments.map((seg) => [seg.key, seg]));
				const markersBySeg = new Map<string, SegmentSentenceMarker[]>();
				const firstSegKey = segments[0]?.key;
				for (const anchor of interactiveMarkers ? (block.markers ?? []) : []) {
					const firstRange = anchor.ranges[0];
					if (!firstRange) continue;
					const list = markersBySeg.get(firstRange.segmentKey) ?? [];
					const targetSeg = segByKey.get(firstRange.segmentKey);
					list.push({
						anchor,
						localCharStart: firstRange.segmentCharStart,
						isGutter: firstRange.segmentCharStart === 0 && !targetSeg?.leadingGap && (
							gutterSegKeys
								? gutterSegKeys.has(firstRange.segmentKey)
								: (!hasInlineGaps || firstRange.segmentKey === firstSegKey)
						),
					});
					markersBySeg.set(firstRange.segmentKey, list);
				}

				const blockChildren: HTMLElement[] = [];
				const ensurePrefixTextEl = (prefixKey: string, text: string): HTMLElement => {
					let prefix = state.prefixes.get(prefixKey);
					if (!prefix) {
						prefix = blockEl.createSpan({ cls: 'ttr-inline-leading-pending' });
						state.prefixes.set(prefixKey, prefix);
					}
					if (prefix.dataset.text !== text) {
						prefix.empty();
						for (const char of text) {
							const cls = char === ' ' ? 'ttr-char ttr-space ttr-pending' : 'ttr-char ttr-pending';
							prefix.createSpan({ cls, text: char });
						}
						prefix.dataset.text = text;
					}
					wantedPrefixes.add(prefixKey);
					return prefix;
				};

				if (block.kind === 'paragraph' && block.leadingPrefixParts && block.leadingPrefixParts.length > 0) {
					for (let idx = 0; idx < block.leadingPrefixParts.length; idx++) {
						const part = block.leadingPrefixParts[idx]!;
						if (part.kind === 'text') {
							blockChildren.push(ensurePrefixTextEl(`${block.key}:text:${idx}`, part.text));
						} else {
							const gapKey = `${block.key}:prefix-gap:${idx}`;
							wantedGaps.add(gapKey);
							let gapEl = state.gaps.get(gapKey);
							if (!gapEl) {
								gapEl = blockEl.createSpan({ cls: 'ttr-doc-readonly-inline' });
								this.renderReadonlyMarkdown(part.gap.rawMarkdown, gapEl, part.gap.notePath, state.component, allowFallback);
								state.gaps.set(gapKey, gapEl);
							}
							blockChildren.push(gapEl);
						}
					}
				} else if (block.kind === 'paragraph' && block.leadingText) {
					blockChildren.push(ensurePrefixTextEl(block.key, block.leadingText));
				}
				const renderSegmentNodes = (parentEl: HTMLElement, seg: InlineInputSegment, out: HTMLElement[]): void => {
					const line = lineLookup.get(seg.lineId);
					if (!line) return;
					if (seg.leadingGap) {
						const leadingKey = `${seg.key}:leading`;
						wantedGaps.add(leadingKey);
						let gapEl = state.gaps.get(leadingKey);
						if (!gapEl) {
							gapEl = parentEl.createSpan({ cls: 'ttr-doc-readonly-inline' });
							this.renderReadonlyMarkdown(seg.leadingGap.rawMarkdown, gapEl, seg.leadingGap.notePath, state.component, allowFallback);
							state.gaps.set(leadingKey, gapEl);
						}
						out.push(gapEl);
					}
					wantedSegs.add(seg.key);
					let segDom = state.segments.get(seg.key);
					if (!segDom) {
						const rowCls = hasInlineGaps || block.kind === 'list'
							? 'ttr-inline-line ttr-inline-seg ttr-line'
							: 'ttr-inline-line ttr-line';
						const row = parentEl.createSpan({ cls: rowCls });
						const prompt = row.createSpan({ cls: 'ttr-prompt' });
						if (block.kind === 'heading') prompt.dataset.heading = '1';
						segDom = {
							row,
							prompt,
							spans: [],
							text: '',
							states: [],
							status: 'pending',
							typed: '',
							cursor: 0,
							lineId: seg.lineId,
							charStart: seg.charStart,
							charEnd: seg.charEnd,
							styleKey: '',
							anchorKey: '',
						};
						state.segments.set(seg.key, segDom);
					}
					const lineSegs = built.segmentsByLineId.get(line.id) ?? [seg];
					const activeSeg = line.status === 'active'
						? this.activeSegmentFor(lineSegs, Array.from(line.typed).length)
						: null;
					this.updateSourceSegment(segDom, line, seg, activeSeg?.key === seg.key, host, markersBySeg.get(seg.key) ?? []);
					segDom.row.toggleClass('ttr-hard-break-after', Boolean(seg.hardBreakAfter));
					out.push(segDom.row);

					if (seg.trailingGap) {
						wantedGaps.add(seg.key);
						let gapEl = state.gaps.get(seg.key);
						if (!gapEl) {
							gapEl = parentEl.createSpan({ cls: 'ttr-doc-readonly-inline' });
							this.renderReadonlyMarkdown(seg.trailingGap.rawMarkdown, gapEl, seg.trailingGap.notePath, state.component, allowFallback);
							state.gaps.set(seg.key, gapEl);
						}
						out.push(gapEl);
					}
				};

				if (listItems) {
					for (const item of listItems) {
						wantedListItems.add(item.key);
						let liEl = state.listItems.get(item.key);
						if (item.segments.length === 0) {
							if (!liEl) {
								liEl = blockEl.createEl('li', { cls: 'ttr-doc-list-item ttr-doc-list-item-readonly' });
								this.renderReadonlyMarkdown(item.rawBody, liEl, block.notePath, state.component, allowFallback);
								state.listItems.set(item.key, liEl);
							}
							blockChildren.push(liEl);
							continue;
						}
						if (!liEl) {
							liEl = blockEl.createEl('li', { cls: 'ttr-doc-list-item' });
							state.listItems.set(item.key, liEl);
						}
						const liChildren: HTMLElement[] = [];
						for (const seg of item.segments) {
							renderSegmentNodes(liEl, seg, liChildren);
						}
						this.reconcileChildren(liEl, liChildren);
						blockChildren.push(liEl);
					}
				} else if (listGroups) {
					for (const group of listGroups) {
						wantedListItems.add(group.key);
						let liEl = state.listItems.get(group.key);
						if (!liEl) {
							liEl = blockEl.createEl('li', { cls: 'ttr-doc-list-item' });
							state.listItems.set(group.key, liEl);
						}
						const liChildren: HTMLElement[] = [];
						for (const seg of group.segments) {
							renderSegmentNodes(liEl, seg, liChildren);
						}
						this.reconcileChildren(liEl, liChildren);
						blockChildren.push(liEl);
					}
				} else {
					for (const seg of segments) {
						renderSegmentNodes(blockEl, seg, blockChildren);
					}
				}
				this.reconcileChildren(blockEl, blockChildren);
				ordered.push(blockEl);
				wantedBlocks.add(block.key);
			}
		}

		for (const [key, segDom] of state.segments) {
			if (!wantedSegs.has(key)) {
				segDom.row.remove();
				state.segments.delete(key);
			}
		}
		for (const [key, prefix] of state.prefixes) {
			if (!wantedPrefixes.has(key)) {
				prefix.remove();
				state.prefixes.delete(key);
			}
		}
		for (const [key, gapEl] of state.gaps) {
			if (!wantedGaps.has(key)) {
				gapEl.remove();
				state.gaps.delete(key);
			}
		}
		for (const [key, liEl] of state.listItems) {
			if (!wantedListItems.has(key)) {
				liEl.remove();
				state.listItems.delete(key);
			}
		}
		for (const [key, blockEl] of state.blocks) {
			if (!wantedBlocks.has(key)) {
				blockEl.remove();
				state.blocks.delete(key);
			}
		}
		for (const [key, roEl] of state.readonlyBlocks) {
			if (!wantedReadonly.has(key)) {
				roEl.remove();
				state.readonlyBlocks.delete(key);
			}
		}
		for (const [path, originEl] of state.origins) {
			if (!wantedOrigins.has(path)) {
				originEl.remove();
				state.origins.delete(path);
			}
		}
		this.reconcileChildren(host, ordered);
	}

	private groupListSegments(
		blockKey: string,
		segments: readonly InlineInputSegment[],
		lineLookup: ReadonlyMap<string, LineDocumentLine>,
	): Array<{ key: string; segments: InlineInputSegment[] }> {
		const groups = new Map<string, InlineInputSegment[]>();
		for (const seg of segments) {
			if (!lineLookup.has(seg.lineId)) continue;
			const key = listItemGroupKey(blockKey, seg);
			const existing = groups.get(key);
			if (existing) existing.push(seg);
			else groups.set(key, [seg]);
		}
		return [...groups.entries()].map(([key, itemSegs]) => ({ key, segments: itemSegs }));
	}

	private reconcileChildren(parent: HTMLElement, ordered: readonly HTMLElement[]): void {
		let cursor: ChildNode | null = parent.firstChild;
		for (const node of ordered) {
			if (node === cursor) cursor = cursor.nextSibling;
			else parent.insertBefore(node, cursor);
		}
	}

	private createReadonlyBlock(
		host: HTMLElement,
		block: InlineDocumentBlock,
		component: Component,
		allowFallback: boolean,
	): HTMLElement {
		if (block.kind === 'hr') {
			return host.createEl('hr', { cls: 'ttr-doc-block ttr-doc-hr' });
		}
		if (block.kind === 'code' && block.isQuery) {
			const wrap = host.createDiv({ cls: 'ttr-doc-block ttr-doc-readonly ttr-doc-query' });
			const pre = wrap.createEl('pre', { cls: 'ttr-doc-query-pre' });
			pre.createEl('code', {
				cls: block.language ? `language-${block.language}` : undefined,
				text: block.codeBody ?? block.rawMarkdown,
			});
			return wrap;
		}
		const cls = block.kind === 'heading'
			? `ttr-doc-block ttr-doc-readonly ttr-doc-heading ttr-doc-h${block.level}`
			: `ttr-doc-block ttr-doc-readonly ttr-doc-${block.kind}`;
		const el = host.createDiv({ cls });
		this.renderReadonlyMarkdown(block.rawMarkdown, el, block.notePath, component, allowFallback);
		return el;
	}

	private renderReadonlyMarkdown(
		markdown: string,
		el: HTMLElement,
		notePath: string,
		component: Component,
		allowFallback: boolean,
	): void {
		if (!this.host.renderMarkdown) {
			el.setText(markdown);
			return;
		}
		void this.host.renderMarkdown(markdown, el, notePath, component).catch((error: unknown) => {
			console.error('[type-to-remember] could not render read-only block', error);
			if (allowFallback && this.inlineFallbackReason === null && this.inlineMode) {
				this.triggerInlineFallback('A read-only block could not be rendered inline');
			} else {
				el.setText(markdown);
			}
		});
	}

	private sliceStyleKey(slices: readonly InlineTextSlice[]): string {
		return slices
			.map((s) => `${s.text.length}:${s.synthetic ? 's' : ''}${s.style.strong ? 'b' : ''}${s.style.em ? 'i' : ''}${s.style.del ? 'd' : ''}${s.style.mark ? 'm' : ''}${s.style.link ? 'l' : ''}`)
			.join('|');
	}

	private styleClasses(char: string, style: InlineCharStyle, synthetic?: boolean): string {
		const cls = ['ttr-char'];
		if (char === ' ') cls.push('ttr-space');
		if (synthetic) cls.push('ttr-synthetic');
		if (style.strong) cls.push('ttr-style-strong');
		if (style.em) cls.push('ttr-style-em');
		if (style.del) cls.push('ttr-style-del');
		if (style.mark) cls.push('ttr-style-mark');
		if (style.link) cls.push('ttr-style-link');
		return cls.join(' ');
	}

	private updateSourceSegment(
		dom: InlineSegDom,
		line: LineDocumentLine,
		seg: InlineInputSegment,
		isActiveSeg: boolean,
		viewport: HTMLElement,
		markers: readonly SegmentSentenceMarker[],
	): void {
		const segText = seg.slices.map((s) => s.text).join('');
		const styleKey = this.sliceStyleKey(seg.slices);
		const anchorKey = markers.map((m) => `${m.anchor.id}@${m.localCharStart}:${m.isGutter ? 'g' : 'i'}`).join('|');
		const textChanged = dom.text !== segText || dom.styleKey !== styleKey || dom.anchorKey !== anchorKey;
		const statesMatch = dom.spans.every((_span, localIndex) => dom.states[localIndex] === (line.charStates[seg.charStart + localIndex] ?? 'pending'));
		if (!textChanged && statesMatch && dom.status === line.status && dom.typed === line.typed && dom.cursor === line.cursor) {
			this.updateSentenceMarkerStates(dom);
			return;
		}
		if (textChanged) {
			dom.prompt.empty();
			dom.spans = [];
			const markersByChar = new Map<number, SegmentSentenceMarker[]>();
			for (const marker of markers) {
				const list = markersByChar.get(marker.localCharStart) ?? [];
				list.push(marker);
				markersByChar.set(marker.localCharStart, list);
			}
			let localIndex = 0;
			for (const slice of seg.slices) {
				for (const char of slice.text) {
					const markersHere = markersByChar.get(localIndex);
					if (markersHere) {
						for (const marker of markersHere) {
							const anchorEl = dom.prompt.createSpan({
								cls: `ttr-sentence-anchor ${marker.isGutter ? 'ttr-sentence-anchor-gutter' : 'ttr-sentence-anchor-inline'}`,
							});
							const label = sentenceButtonLabel(marker.anchor.text);
							const btn = anchorEl.createEl('button', {
								cls: `ttr-sentence-btn ${marker.isGutter ? 'ttr-sentence-btn-gutter' : 'ttr-sentence-btn-inline'}`,
								attr: {
									type: 'button',
									'aria-label': label,
									title: label,
								},
							});
							btn.dataset.sentenceAnchorId = marker.anchor.id;
							if (marker.anchor.kind === 'source') {
								btn.dataset.blockOccurrence = String(marker.anchor.blockOccurrence);
								btn.dataset.sourceStart = String(marker.anchor.sourceStart);
								btn.dataset.sourceEnd = String(marker.anchor.sourceEnd);
							} else {
								btn.dataset.pieceId = marker.anchor.pieceId;
								btn.dataset.extractionOrder = String(marker.anchor.extractionOrder);
								btn.dataset.pieceLocalStart = String(marker.anchor.localStart);
							}
							setIcon(btn, 'chevron-right');
							btn.addEventListener('click', (ev) => {
								ev.stopPropagation();
								if (!btn.disabled) this.host.onActivateSentence?.(marker.anchor);
							});
						}
					}
					const charSpan = dom.prompt.createSpan({
						cls: this.styleClasses(char, slice.style, slice.synthetic),
						text: char,
					});
					dom.spans.push(charSpan);
					localIndex += 1;
				}
			}
			dom.text = segText;
			dom.styleKey = styleKey;
			dom.anchorKey = anchorKey;
			dom.states = [];
			dom.prompt.dataset.cells = String(lineCells(segText, SPACE_CELLS));
			dom.row.setCssProps({ '--ttr-line-chars': String(lineCells(segText, SPACE_CELLS)) });
		}
		dom.charStart = seg.charStart;
		dom.charEnd = seg.charEnd;
		for (let i = 0; i < dom.spans.length; i++) {
			this.updateSourceCharacter(dom, line, seg.charStart + i, i);
		}
		this.updateSentenceMarkerStates(dom);
		const typedCp = Array.from(line.typed).length;
		const isDone = line.status === 'completed' || (line.status === 'active' && !isActiveSeg && typedCp >= seg.charEnd);
		dom.row.toggleClass('ttr-inline-active', isActiveSeg);
		dom.row.toggleClass('ttr-inline-done', isDone);
		dom.status = line.status;
		if (dom.row.dataset.lineId !== line.id) dom.row.dataset.lineId = line.id;
		dom.typed = line.typed;
		dom.cursor = line.cursor;
	}

	private updateSentenceMarker(button: HTMLButtonElement, anchor: InlineDocumentAnchor): void {
		const complete = this.isSentenceComplete(anchor);
		const correctable = complete && (this.host.canCorrectSentence?.(anchor) ?? false);
		const disabled = complete && !correctable;
		if (button.disabled !== disabled) button.disabled = disabled;
		const label = correctable ? `Correct errors: ${anchor.text}` : sentenceButtonLabel(anchor.text);
		if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
		if (button.getAttribute('title') !== label) button.setAttribute('title', label);
		if (button.classList.contains('ttr-sentence-correctable') !== correctable) {
			button.toggleClass('ttr-sentence-correctable', correctable);
		}
	}

	private updateSentenceMarkerStates(dom: InlineSegDom): void {
		dom.prompt.querySelectorAll<HTMLButtonElement>('.ttr-sentence-btn').forEach((button) => {
			const id = button.dataset.sentenceAnchorId;
			const anchor = id && this.sourceDoc?.status === 'ready'
				? this.markersById.get(id)
				: undefined;
			if (anchor) this.updateSentenceMarker(button, anchor);
		});
	}

	private updateSourceSegmentProgress(
		dom: InlineSegDom,
		line: LineDocumentLine,
		seg: InlineInputSegment,
		isActiveSeg: boolean,
	): void {
		const previous = Array.from(dom.typed);
		const next = Array.from(line.typed);
		let firstChanged = 0;
		while (firstChanged < previous.length && previous[firstChanged] === next[firstChanged]) firstChanged++;
		const fromLocal = Math.max(0, firstChanged - seg.charStart);
		const toLocal = Math.min(dom.spans.length, Math.max(previous.length, next.length) - seg.charStart);
		for (let local = fromLocal; local < toLocal; local++) {
			this.updateSourceCharacter(dom, line, seg.charStart + local, local);
		}
		const isDone = line.status === 'completed' || (line.status === 'active' && !isActiveSeg && next.length >= seg.charEnd);
		dom.row.toggleClass('ttr-inline-active', isActiveSeg);
		dom.row.toggleClass('ttr-inline-done', isDone);
		dom.status = line.status;
		dom.typed = line.typed;
		dom.cursor = line.cursor;
	}

	private updateSourceCharacter(dom: InlineSegDom, line: LineDocumentLine, lineCharIndex: number, localIndex: number): void {
		this.setSourceCharacterState(dom, localIndex, line.charStates[lineCharIndex] ?? 'pending');
	}

	private setSourceCharacterState(dom: InlineSegDom, localIndex: number, state: CharState): void {
		const span = dom.spans[localIndex];
		if (!span) return;
		if (dom.states[localIndex] === state) return;
		span.toggleClass('ttr-correct', state === 'correct');
		span.toggleClass('ttr-wrong', state === 'wrong');
		span.toggleClass('ttr-pending', state === 'pending');
		dom.states[localIndex] = state;
	}

	private syncInlineDocument(
		host: HTMLElement,
		chunks: readonly LineDocumentChunk[],
		inlineLines: Map<string, InlineLineDom>,
		inlineOrigins: Map<number, HTMLElement>,
	): LineDocumentLine | null {
		const notePaths = new Set(chunks.map(({ chunk }) => chunk.notePath));
		const ordered: HTMLElement[] = [];
		const wantedLines = new Set<string>();
		const wantedOrigins = new Set<number>();
		let previousOrigin = '';
		let active: LineDocumentLine | null = null;

		for (const { chunk, chunkIndex, lines } of chunks) {
			const origin = JSON.stringify([chunk.notePath, chunk.headingPath]);
			if (origin !== previousOrigin && (notePaths.size > 1 || chunk.headingPath.length > 0)) {
				let label = inlineOrigins.get(chunkIndex);
				if (!label) {
					label = host.createDiv({ cls: 'ttr-inline-origin' });
					this.host.renderChunkOrigin(label, chunk);
					inlineOrigins.set(chunkIndex, label);
				}
				ordered.push(label);
				wantedOrigins.add(chunkIndex);
			}
			previousOrigin = origin;

			for (const line of lines) {
				wantedLines.add(line.id);
				let rendered = inlineLines.get(line.id);
				if (!rendered) {
					const row = host.createDiv({ cls: 'ttr-inline-line ttr-line' });
					const prompt = row.createDiv({ cls: 'ttr-prompt' });
					rendered = { row, prompt, spans: [], text: '', states: [], status: 'pending', typed: '', cursor: 0 };
					inlineLines.set(line.id, rendered);
				}
				this.updateInlineLine(rendered, line);
				ordered.push(rendered.row);
				if (line.status === 'active') active = line;
			}
		}

		for (const [id, rendered] of inlineLines) {
			if (!wantedLines.has(id)) {
				rendered.row.remove();
				inlineLines.delete(id);
			}
		}
		for (const [index, label] of inlineOrigins) {
			if (!wantedOrigins.has(index)) {
				label.remove();
				inlineOrigins.delete(index);
			}
		}

		// Reorder only when line layout changes. On ordinary input the existing document nodes stay put.
		let cursor: ChildNode | null = host.firstChild;
		for (const node of ordered) {
			if (node === cursor) cursor = cursor.nextSibling;
			else host.insertBefore(node, cursor);
		}
		return active;
	}

	private updateInlineLine(rendered: InlineLineDom, line: LineDocumentLine): void {
		if (rendered.text === line.text && rendered.status === line.status && rendered.typed === line.typed && rendered.cursor === line.cursor) {
			return;
		}
		const chars = Array.from(line.text);
		const textChanged = rendered.text !== line.text;
		if (textChanged) {
			rendered.prompt.empty();
			rendered.spans = chars.map((char) => rendered.prompt.createSpan({
				cls: char === ' ' ? 'ttr-char ttr-space' : 'ttr-char',
				text: char,
			}));
			rendered.text = line.text;
			rendered.states = [];
		}
		for (let index = 0; index < rendered.spans.length; index++) {
			const span = rendered.spans[index];
			if (!span) continue;
			this.updateInlineCharacter(rendered, line, index);
		}
		if (rendered.status !== line.status) {
			rendered.row.toggleClass('ttr-inline-active', line.status === 'active');
			rendered.row.toggleClass('ttr-inline-done', line.status === 'completed');
			rendered.status = line.status;
		}
		if (rendered.row.dataset.lineId !== line.id) rendered.row.dataset.lineId = line.id;
		if (textChanged) {
			rendered.prompt.dataset.cells = String(lineCells(line.text, SPACE_CELLS));
			rendered.row.setCssProps({ '--ttr-line-chars': String(lineCells(line.text, SPACE_CELLS)) });
		}
		rendered.typed = line.typed;
		rendered.cursor = line.cursor;
	}

	private updateInlineProgress(rendered: InlineLineDom, line: LineDocumentLine): void {
		const previous = Array.from(rendered.typed);
		const next = Array.from(line.typed);
		let firstChanged = 0;
		while (firstChanged < previous.length && previous[firstChanged] === next[firstChanged]) firstChanged++;
		for (let index = firstChanged; index < Math.max(previous.length, next.length); index++) {
			this.updateInlineCharacter(rendered, line, index);
		}
		if (rendered.status !== line.status) {
			rendered.row.toggleClass('ttr-inline-active', line.status === 'active');
			rendered.row.toggleClass('ttr-inline-done', line.status === 'completed');
			rendered.status = line.status;
		}
		rendered.typed = line.typed;
		rendered.cursor = line.cursor;
	}

	private updateInlineCharacter(rendered: InlineLineDom, line: LineDocumentLine, index: number): void {
		const span = rendered.spans[index];
		if (!span) return;
		const state = line.charStates[index] ?? 'pending';
		if (rendered.states[index] === state) return;
		span.toggleClass('ttr-correct', state === 'correct');
		span.toggleClass('ttr-wrong', state === 'wrong');
		span.toggleClass('ttr-pending', state === 'pending');
		rendered.states[index] = state;
	}

	private scrollInlineCaret(): void {
		const viewport = this.linesEl;
		const input = this.input;
		const row = input?.parentElement;
		if (!viewport || !row || !viewport.classList.contains('ttr-inline-doc')) return;
		const view = viewport.getBoundingClientRect();
		const caret = row.getBoundingClientRect();
		const margin = Math.min(64, view.height * 0.2);
		if (caret.top < view.top + margin) viewport.scrollTop -= view.top + margin - caret.top;
		else if (caret.bottom > view.bottom - margin) viewport.scrollTop += caret.bottom - (view.bottom - margin);
	}

	private updateActiveLine(snap: LineSnapshot): void {
		const line = snap.lines[snap.lineIndex];
		if (line === undefined) return;
		const level = this.host.level();
		const states = evaluateLine(line, snap.typed, this.host.matchOptions());
		this.promptSpans.forEach((span, i) => {
			const state = states[i] ?? 'pending';
			span.toggleClass('ttr-correct', state === 'correct');
			span.toggleClass('ttr-wrong', state === 'wrong');
			span.toggleClass('ttr-pending', state === 'pending');
			// Fade: letters you have typed correctly fade away; a mistake stays in view.
			span.toggleClass('ttr-faded', level === 2 && state === 'correct');
		});
		this.renderTyped(snap.typed, states);
	}

	/** Draw what has been typed over the input: a space is a dot, and a mistake is in the error colour. */
	private renderTyped(typed: string, states: readonly string[]): void {
		const el = this.typedEl;
		if (!el) return;
		el.empty();
		Array.from(typed).forEach((ch, i) => {
			const cls = ['ttr-char', states[i] === 'wrong' ? 'ttr-wrong' : 'ttr-correct'];
			if (ch === ' ') cls.push('ttr-space');
			el.createSpan({ cls: cls.join(' '), text: ch });
		});
	}
}
