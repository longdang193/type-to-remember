import { lineCells } from '../../core/chunk/lines';
import { hintText } from '../../core/chunk/hint';
import { evaluateLine } from '../../core/match/match';
import type { CharState } from '../../core/match/match';
import { MIN_LINE_CELLS, lineCapacity } from '../../core/settings';

import type { InputPosition, PluginSettings } from '../../core/settings';
import type { LineLayout } from '../../core/types';
import type { LineDocumentChunk, LineDocumentLine, LineSession, LineSnapshot } from '../../modes/line/session';
import type { TypingSession } from '../../modes/types';
import { labelWithHiddenText } from '../a11y';
import type { Stage, StageHost } from './stage';

/** Cells a space takes: one character plus the 0.5em of word spacing (`--ttr-word-space` in styles.css). */
const SPACE_CELLS = 1.5;

const VISIBLE_BEFORE = 1;
const VISIBLE_AFTER = 4;
const PROBE_CHARS = 64;
const MAX_LAYOUT_PENALTY = 3;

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

function isLineSession(session: TypingSession | null): session is LineSession {
	return session !== null && session.style === 'lines';
}

/**
 * The line style: a few lines of the prompt, the active one with a typing line directly under it (or
 * below all of them). Lines fill the pane and are cut again when it changes.
 */
export class LineStage implements Stage {
	readonly layoutKeys: readonly (keyof PluginSettings)[] = ['inputPosition', 'lineLayout'];

	private linesEl: HTMLElement | null = null;
	private probe: HTMLElement | null = null;
	private probeChar: HTMLElement | null = null;
	private promptSpans: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	/** The typed text drawn over the real input, so a typed space shows as a dot like the prompt's. */
	private typedEl: HTMLElement | null = null;
	private renderedKey = '';
	private renderedInputPosition: InputPosition = 'under';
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

	constructor(private readonly host: StageHost) {}

	mount(host: HTMLElement): void {
		this.linesEl = host.createDiv({ cls: 'ttr-lines' });
		// An invisible prompt-styled line, used only to measure the width of a character and the room for lines.
		this.probe = host.createDiv({ cls: 'ttr-prompt ttr-probe', attr: { 'aria-hidden': 'true' } });
		this.probeChar = this.probe.createSpan({ text: 'x'.repeat(PROBE_CHARS) });
	}

	destroy(): void {
		this.relayoutPending = true;
	}

	private line(): LineSession | null {
		const session = this.host.session();
		return isLineSession(session) ? session : null;
	}

	ownsInput(target: EventTarget | null): boolean {
		return target !== null && target === this.input;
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

	// ---- input -------------------------------------------------------------------------------

	/** Identifies which line is active, so a change means the line rows must be rebuilt. */
	private snapshotKey(snap: LineSnapshot): string {
		return `${snap.phase}:${snap.chunk?.id ?? ''}:${snap.chunksDone}:${snap.lineIndex}`;
	}

	private effectiveInputPosition(): InputPosition {
		const settings = this.host.settings();
		return settings.inputPosition === 'inline' && this.host.level() !== 1 ? 'under' : settings.inputPosition;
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
		session.setLineLayout(layout);
		return true;
	}

	relayout(settingsChanged: boolean): boolean {
		if (settingsChanged) {
			this.layoutPenalty = 0;
			this.inlineWidthFallback = false;
			this.inlineOverflowCheckPending = true;
		}
		this.retryInlineWordsWhenWider();
		const recut = this.applyLayout();
		if (recut || this.effectiveInputPosition() !== this.renderedInputPosition || (this.inlineMode && this.inlineOverflowCheckPending)) {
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
			if (row.getBoundingClientRect().height <= single * 1.5) return false;
			const cells = Number(row.dataset.cells);
			// A lone token wider than the pane cannot be fixed by cutting the session into more lines.
			return cells <= this.layoutCapacity || (this.inlineMode && row.textContent?.includes(' '));
		});
		if (!wrapped) return;
		if (this.inlineMode && this.host.settings().lineLayout === 'words') this.inlineWidthFallback = true;
		this.layoutPenalty += 1;
		this.layoutKey = '';
		if (this.inlineMode) this.inlineOverflowCheckPending = true;
		if (this.applyLayout()) this.render();
	}

	// ---- drawing -----------------------------------------------------------------------------

	typed(value: string): void {
		const session = this.line();
		if (!session) return;
		const before = this.snapshotKey(session.snapshot());
		session.typed(value);
		const snap = session.snapshot();
		if (snap.phase === 'finished') return;
		if (this.snapshotKey(snap) !== before) {
			this.followInlineCaret = true;
			this.render();
		} else if (this.effectiveInputPosition() === 'inline') {
			this.updateInlineInput(session, snap);
		} else {
			if (this.input && this.input.value !== snap.typed) this.input.value = snap.typed;
			this.updateActiveLine(snap);
		}
	}

	render(): void {
		const session = this.line();
		const linesEl = this.linesEl;
		if (!session || !linesEl) return;
		const snap = session.snapshot();
		const settings = this.host.settings();
		this.renderedKey = this.snapshotKey(snap);
		const position = this.effectiveInputPosition();
		this.renderedInputPosition = position;
		this.host.column()?.toggleClass('ttr-fit', settings.lineLayout === 'fit');
		if (position === 'inline') {
			this.renderInline(session.document(), snap);
			return;
		}
		this.resetInlineDocument();
		linesEl.empty();
		this.promptSpans = [];
		this.input = null;
		this.typedEl = null;
		let activeChars = 0;
		let activeRow: HTMLElement | null = null;
		const level = this.host.level();

		if (snap.chunk) this.host.renderChunkOrigin(linesEl, snap.chunk);

		snap.lines.forEach((line, index) => {
			const distance = index - snap.lineIndex;
			if (distance < -VISIBLE_BEFORE || distance > VISIBLE_AFTER) return;
			// Fade: a line you have finished is gone, so you cannot look back at it.
			if (level === 2 && distance < 0) return;
			const row = linesEl.createDiv({ cls: 'ttr-line' });
			if (distance < 0) row.addClass('ttr-line-done');
			if (distance > 0) row.addClass('ttr-line-next', `ttr-ahead-${distance}`);
			const prompt = row.createDiv({ cls: 'ttr-prompt' });
			prompt.dataset.cells = String(lineCells(line, SPACE_CELLS));
			// Hint: only the first letter of each word shows. The hint is exactly as wide as the line.
			const chars = Array.from(level === 3 ? hintText(line) : line);
			// Every character is its own span so spaces can be drawn as centre dots. The text stays a real space.
			const spans = chars.map((ch) => prompt.createSpan({ cls: ch === ' ' ? 'ttr-char ttr-space' : 'ttr-char', text: ch }));
			if (distance !== 0) return;
			row.addClass('ttr-line-active');
			activeChars = lineCells(line, SPACE_CELLS);
			activeRow = row;
			for (const span of spans) {
				span.addClass('ttr-pending');
				this.promptSpans.push(span);
			}
		});

		// The typing line goes under the active prompt line, or in a dock below all the lines.
		// Either way it is exactly as wide as the active prompt line, in characters.
		const host = position === 'below' ? linesEl.createDiv({ cls: 'ttr-input-dock' }) : activeRow;
		if (host) {
			host.setCssProps({ '--ttr-line-chars': String(activeChars) });
			const wrap = host.createDiv({ cls: 'ttr-input-wrap' });
			this.input = wrap.createEl('input', {
				cls: 'ttr-input',
				attr: { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' },
			});
			this.typedEl = wrap.createDiv({ cls: 'ttr-typed', attr: { 'aria-hidden': 'true' } });
			labelWithHiddenText(this.input, 'Type the active line');
			this.input.value = snap.typed;
			this.input.disabled = snap.phase === 'paused';
		}

		this.updateActiveLine(snap);
		this.host.afterRender();
		if (snap.phase !== 'paused') this.focus();
		this.guardOverflow();
	}

	private resetInlineDocument(): void {
		if (!this.inlineMode) return;
		this.inlineMode = false;
		this.inlineLines.clear();
		this.inlineOrigins.clear();
		this.linesEl?.removeClass('ttr-inline-doc');
		this.input = null;
		this.typedEl = null;
	}

	/**
	 * Render a read-only Inline Copy document into `host` from session-local presentation state,
	 * without creating an input, caret, or moving focus.
	 */
	renderInlineReview(host: HTMLElement, chunks: readonly LineDocumentChunk[]): void {
		host.empty();
		const docEl = host.createDiv({ cls: 'ttr-lines ttr-inline-doc' });
		this.syncInlineDocument(docEl, chunks, new Map(), new Map());
	}

	private renderInline(chunks: readonly LineDocumentChunk[], snap: LineSnapshot): void {
		const host = this.linesEl;
		if (!host) return;
		if (!this.inlineMode) {
			this.inlineOverflowCheckPending = true;
			host.empty();
			host.addClass('ttr-inline-doc');
			this.inlineLines.clear();
			this.inlineOrigins.clear();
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
		const host = this.linesEl;
		if (!host) return;
		const active = session?.document()[snap.chunksDone]?.lines[snap.lineIndex] ?? null;

		if (!this.input) {
			return;
		}
		const input = this.input;
		if (active) {
			const rendered = this.inlineLines.get(active.id);
			const row = rendered?.row;
			if (row && input.parentElement !== row) {
				const hadFocus = input.ownerDocument.activeElement === input;
				row.appendChild(input);
				if (hadFocus) input.focus({ preventScroll: true });
			}
			if (rendered) this.updateInlineProgress(rendered, active);
			if (input.value !== active.typed) input.value = active.typed;
			const prompt = rendered?.prompt;
			if (prompt) prompt.setCssProps({ '--ttr-inline-scroll': `${input.scrollLeft}px` });
			input.disabled = snap.phase === 'paused';
			if (input.ownerDocument.activeElement === input && !input.classList.contains('ttr-composing')) {
				input.setSelectionRange(active.cursor, active.cursor);
			}
		}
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
