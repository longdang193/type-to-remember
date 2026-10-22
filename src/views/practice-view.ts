import { ItemView, Notice } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { isPractisable, totalWords } from '../core/chunk/chunk';
import {
	DEFAULT_DAY_STARTS_AT,
	DEFAULT_MATCH_OPTIONS,
	DEFAULT_THRESHOLDS,
	MIN_NOTE_WORDS,
} from '../core/defaults';
import { evaluateLine } from '../core/match/match';
import type { Chunk, SessionSummary } from '../core/types';
import { createLineSession } from '../modes/line/session';
import type { LineSession, LineSessionConfig, LineSessionDeps, LineSnapshot } from '../modes/line/session';
import type { NoteChunks } from '../obsidian/note-chunks';
import type { SessionLog } from '../storage/session-log';

export const PRACTICE_VIEW_TYPE = 'type-to-remember-practice';

export interface PracticeServices {
	noteChunks: NoteChunks;
	log: SessionLog;
	deps: LineSessionDeps;
}

interface PracticeState {
	path?: string;
}

const SESSION_CONFIG: LineSessionConfig = {
	preset: { kind: 'none' },
	match: DEFAULT_MATCH_OPTIONS,
	thresholds: DEFAULT_THRESHOLDS,
	dayStartsAt: DEFAULT_DAY_STARTS_AT,
	source: 'note',
};

const VISIBLE_BEFORE = 1;
const VISIBLE_AFTER = 2;

const MIN_LIVE_WPM_SECONDS = 2;

/** One decimal, rounded down, so a single mistake never reads as 100%. */
function formatPercent(value: number): string {
	return `${Math.floor(value * 1000) / 10}%`;
}

function formatTime(seconds: number): string {
	const whole = Math.floor(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Practice tab for line-by-line mode. Read-only: it never writes to a note. */
export class PracticeView extends ItemView {
	private path: string | null = null;
	private chunks: Chunk[] = [];
	private session: LineSession | null = null;
	private saved = false;
	private composing = false;

	private statsEl: HTMLElement | null = null;
	private linesEl: HTMLElement | null = null;
	private overlayEl: HTMLElement | null = null;
	private timeEl: HTMLElement | null = null;
	private wpmEl: HTMLElement | null = null;
	private accEl: HTMLElement | null = null;
	private progressEl: HTMLElement | null = null;
	private promptSpans: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	private renderedKey = '';

	constructor(
		leaf: WorkspaceLeaf,
		private readonly services: PracticeServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return PRACTICE_VIEW_TYPE;
	}

	getDisplayText(): string {
		const name = this.path?.split('/').pop()?.replace(/\.md$/, '');
		return name ? `Type: ${name}` : 'Type to remember';
	}

	getIcon(): string {
		return 'keyboard';
	}

	getState(): Record<string, unknown> {
		return { path: this.path };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const path = (state as PracticeState | null)?.path;
		if (typeof path === 'string') {
			this.path = path;
			await this.start();
		}
		await super.setState(state, result);
	}

	onOpen(): Promise<void> {
		this.contentEl.addClass('ttr-practice');
		this.registerDomEvent(this.contentEl, 'input', (ev) => this.onInput(ev));
		this.registerDomEvent(this.contentEl, 'keydown', (ev) => this.onKeydown(ev));
		this.registerDomEvent(this.contentEl, 'compositionstart', () => {
			this.composing = true;
		});
		this.registerDomEvent(this.contentEl, 'compositionend', (ev) => {
			this.composing = false;
			this.onInput(ev);
		});
		this.registerDomEvent(this.contentEl, 'click', () => this.focusInput());
		this.registerInterval(window.setInterval(() => this.onTick(), 250));
		return Promise.resolve();
	}

	async onClose(): Promise<void> {
		// A session left open when the tab closes still counts what was typed.
		await this.finalise();
	}

	// ---- session lifecycle -------------------------------------------------------------------

	private async start(): Promise<void> {
		await this.finalise();
		this.session = null;
		this.saved = false;
		this.renderedKey = '';
		const file = this.path ? this.app.vault.getFileByPath(this.path) : null;
		if (!file) {
			this.renderMessage('This note no longer exists', 'It may have been renamed, moved or deleted.');
			return;
		}
		this.chunks = await this.services.noteChunks.chunksFor(file);
		if (!isPractisable(this.chunks)) {
			this.renderMessage(
				'Not enough text to practise',
				`This note has ${totalWords(this.chunks)} typeable words; at least ${MIN_NOTE_WORDS} are needed.`,
			);
			return;
		}
		this.session = createLineSession(this.chunks, SESSION_CONFIG, this.services.deps);
		this.renderShell();
		this.renderLines();
		this.updateStats();
	}

	private async finalise(): Promise<void> {
		const session = this.session;
		if (!session || this.saved) return;
		session.finish();
		this.saved = true;
		const summary = session.toSummary();
		if (!summary) return;
		try {
			await this.services.log.append(summary);
		} catch (error) {
			console.error('[type-to-remember] could not save session', error);
			new Notice('Type to remember could not save this session.');
			this.saved = false;
		}
	}

	// ---- events ------------------------------------------------------------------------------

	private onInput(ev: Event): void {
		const session = this.session;
		const target = ev.target;
		if (!session || !(target instanceof HTMLInputElement) || target !== this.input) return;
		if (this.composing || (ev as InputEvent).isComposing) return;
		const before = this.snapshotKey(session.snapshot());
		session.typed(target.value);
		const snap = session.snapshot();
		if (snap.phase === 'finished') {
			this.showResults();
			return;
		}
		if (this.snapshotKey(snap) !== before) {
			this.renderLines();
		} else {
			if (target.value !== snap.typed) target.value = snap.typed;
			this.updateActiveLine(snap);
		}
		this.updateStats();
	}

	private onKeydown(ev: KeyboardEvent): void {
		const session = this.session;
		if (!session) return;
		if (ev.target !== this.input && !(ev.target instanceof HTMLButtonElement)) return;
		if (ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
		const snap = session.snapshot();
		if (snap.phase === 'finished') return;

		if (ev.key === 'Escape') {
			ev.preventDefault();
			ev.stopPropagation();
			if (snap.phase === 'paused') session.resume();
			else session.pause();
			this.renderLines();
			this.updateStats();
		} else if (ev.key === 'Tab') {
			ev.preventDefault();
			ev.stopPropagation();
			session.restartChunk();
			this.renderLines();
			this.updateStats();
		}
	}

	private onTick(): void {
		const session = this.session;
		if (!session) return;
		session.tick();
		if (session.snapshot().phase === 'finished') this.showResults();
		else this.updateStats();
	}

	// ---- rendering ---------------------------------------------------------------------------

	private renderMessage(title: string, detail: string): void {
		this.contentEl.empty();
		const box = this.contentEl.createDiv({ cls: 'ttr-message' });
		box.createEl('h3', { text: title });
		box.createEl('p', { text: detail });
	}

	private renderShell(): void {
		this.contentEl.empty();
		const column = this.contentEl.createDiv({ cls: 'ttr-column' });
		this.statsEl = column.createDiv({ cls: 'ttr-stats' });
		this.timeEl = this.statsEl.createSpan({ cls: 'ttr-stat' });
		this.wpmEl = this.statsEl.createSpan({ cls: 'ttr-stat' });
		this.accEl = this.statsEl.createSpan({ cls: 'ttr-stat' });
		this.progressEl = this.statsEl.createSpan({ cls: 'ttr-stat ttr-stat-progress' });
		this.linesEl = column.createDiv({ cls: 'ttr-lines' });
		this.overlayEl = column.createDiv({ cls: 'ttr-overlay ttr-hidden' });
		column.createDiv({ cls: 'ttr-foot', text: 'Esc pauses. Tab restarts the chunk.' });
	}

	/** Identifies which line is active, so a change means the line rows must be rebuilt. */
	private snapshotKey(snap: LineSnapshot): string {
		return `${snap.phase}:${snap.chunk?.id ?? ''}:${snap.chunksDone}:${snap.lineIndex}`;
	}

	private renderLines(): void {
		const session = this.session;
		const linesEl = this.linesEl;
		if (!session || !linesEl) return;
		const snap = session.snapshot();
		this.renderedKey = this.snapshotKey(snap);
		linesEl.empty();
		this.promptSpans = [];
		this.input = null;

		if (snap.chunk && snap.chunk.headingPath.length > 0) {
			linesEl.createDiv({ cls: 'ttr-path', text: snap.chunk.headingPath.join(' > ') });
		}

		snap.lines.forEach((line, index) => {
			const distance = index - snap.lineIndex;
			if (distance < -VISIBLE_BEFORE || distance > VISIBLE_AFTER) return;
			const row = linesEl.createDiv({ cls: 'ttr-line' });
			if (distance < 0) row.addClass('ttr-line-done');
			if (distance > 0) row.addClass('ttr-line-next');
			const prompt = row.createDiv({ cls: 'ttr-prompt' });
			if (distance !== 0) {
				prompt.setText(line);
				return;
			}
			row.addClass('ttr-line-active');
			for (const ch of Array.from(line)) {
				this.promptSpans.push(prompt.createSpan({ cls: 'ttr-char ttr-pending', text: ch }));
			}
			this.input = row.createEl('input', {
				cls: 'ttr-input',
				attr: {
					type: 'text',
					spellcheck: 'false',
					autocomplete: 'off',
					autocapitalize: 'off',
					'aria-label': 'Type the line above',
				},
			});
			this.input.value = snap.typed;
			this.input.disabled = snap.phase === 'paused';
		});

		this.updateActiveLine(snap);
		this.renderOverlay(snap);
		if (snap.phase !== 'paused') this.focusInput();
	}

	private updateActiveLine(snap: LineSnapshot): void {
		const line = snap.lines[snap.lineIndex];
		if (line === undefined) return;
		const states = evaluateLine(line, snap.typed, DEFAULT_MATCH_OPTIONS);
		this.promptSpans.forEach((span, i) => {
			const state = states[i] ?? 'pending';
			span.toggleClass('ttr-correct', state === 'correct');
			span.toggleClass('ttr-wrong', state === 'wrong');
			span.toggleClass('ttr-pending', state === 'pending');
		});
	}

	private renderOverlay(snap: LineSnapshot): void {
		const overlay = this.overlayEl;
		if (!overlay) return;
		overlay.empty();
		overlay.toggleClass('ttr-hidden', snap.phase !== 'paused');
		if (snap.phase !== 'paused') return;
		overlay.createEl('p', { text: 'Paused. The timer is stopped.' });
		const actions = overlay.createDiv({ cls: 'ttr-actions' });
		actions.createEl('button', { text: 'Resume', cls: 'mod-cta' }).addEventListener('click', () => {
			this.session?.resume();
			this.renderLines();
		});
		actions.createEl('button', { text: 'Finish session' }).addEventListener('click', () => {
			this.session?.finish();
			this.showResults();
		});
	}

	private updateStats(): void {
		const session = this.session;
		if (!session) return;
		const snap = session.snapshot();
		this.timeEl?.setText(formatTime(snap.activeSeconds));
		// The first seconds give wild WPM figures, so show a dash until there is enough time.
		this.wpmEl?.setText(snap.activeSeconds < MIN_LIVE_WPM_SECONDS ? '\u2013 wpm' : `${Math.round(snap.netWpm)} wpm`);
		this.accEl?.setText(formatPercent(snap.accuracy));
		this.progressEl?.setText(
			`Chunk ${Math.min(snap.chunksDone + 1, snap.chunkCount)} of ${snap.chunkCount}`,
		);
		if (this.snapshotKey(snap) !== this.renderedKey && snap.phase !== 'finished') this.renderLines();
	}

	private focusInput(): void {
		if (this.session?.snapshot().phase === 'paused') return;
		this.input?.focus();
	}

	private showResults(): void {
		const session = this.session;
		if (!session) return;
		session.finish();
		const snap = session.snapshot();
		const summary = session.toSummary();
		void this.finalise();

		this.contentEl.empty();
		const column = this.contentEl.createDiv({ cls: 'ttr-column ttr-results' });
		column.createEl('h2', { text: 'Session complete' });
		if (!summary) {
			column.createEl('p', { text: 'Nothing was typed, so nothing was saved.' });
		} else {
			this.renderSummary(column, summary, snap);
		}
		const actions = column.createDiv({ cls: 'ttr-actions' });
		actions.createEl('button', { text: 'Practise again', cls: 'mod-cta' }).addEventListener('click', () => {
			void this.start();
		});
		actions.createEl('button', { text: 'Close' }).addEventListener('click', () => this.leaf.detach());
	}

	private renderSummary(column: HTMLElement, summary: SessionSummary, snap: LineSnapshot): void {
		const grid = column.createDiv({ cls: 'ttr-grid' });
		const stat = (label: string, value: string): void => {
			const cell = grid.createDiv({ cls: 'ttr-cell' });
			cell.createDiv({ cls: 'ttr-cell-value', text: value });
			cell.createDiv({ cls: 'ttr-cell-label', text: label });
		};
		stat('Net wpm', String(Math.round(summary.netWpm)));
		stat('Raw wpm', String(Math.round(summary.rawWpm)));
		stat('Accuracy', formatPercent(summary.accuracy));
		stat('Time', formatTime(summary.activeSeconds));
		stat('Chunks', `${snap.chunksDone} of ${snap.chunkCount}`);
		stat('Mistakes', String(summary.chunks.reduce((sum, c) => sum + c.errors, 0)));

		if (summary.weakWords?.length) {
			const weak = column.createDiv({ cls: 'ttr-weak' });
			weak.createEl('h4', { text: 'Most mistyped words' });
			weak.createEl('p', { text: summary.weakWords.map((w) => `${w.word} (${w.errors})`).join(', ') });
		}
		column.createEl('p', {
			cls: 'ttr-note',
			text: summary.qualifies
				? 'Saved. This session counts towards your streak.'
				: 'Saved. Too short or too inaccurate to count towards your streak.',
		});
		column.createEl('p', {
			cls: 'ttr-note',
			text: 'Copying with the text in view builds typing fluency; it is not a test of recall.',
		});
	}
}
