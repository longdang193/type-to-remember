import { ItemView, Notice } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { isPractisable, totalWords } from '../core/chunk/chunk';
import { textCells } from '../core/chunk/lines';
import { renamedPath } from '../core/picker/rename';
import { isSelectionSpec, resolveSelection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { count, noteName } from '../core/stats/format';
import { DEFAULT_MATCH_OPTIONS } from '../core/defaults';
import { evaluateLine } from '../core/match/match';
import {
	MIN_LINE_CELLS,
	dayStartMinutes,
	lineCapacity,
	toExtractOptions,
	toMatchOptions,
	toPreset,
	toThresholds,
} from '../core/settings';
import type { InputPosition, PluginSettings } from '../core/settings';
import type { Chunk, LineLayout, MatchOptions, Preset, SessionSummary } from '../core/types';
import { createLineSession } from '../modes/line/session';
import { clockSeconds, formatPercent, formatTime, progressText } from '../modes/line/display';
import type { LineSession, LineSessionDeps, LineSnapshot } from '../modes/line/session';
import type { NoteChunks } from '../obsidian/note-chunks';
import type { SessionLog } from '../storage/session-log';
import type { SettingsStore } from '../storage/settings-store';
import { hintText } from '../core/chunk/hint';
import type { LevelSuggestion } from '../core/schedule/levels';
import { LEVEL_LABELS } from '../core/settings';
import type { LineLevel } from '../core/settings';
import { labelWithHiddenText } from './a11y';
import { SessionBar } from './session-bar';

export const PRACTICE_VIEW_TYPE = 'type-to-remember-practice';

export interface PracticeServices {
	noteChunks: NoteChunks;
	log: SessionLog;
	deps: LineSessionDeps;
	settings: SettingsStore;
	/** Draw and start another random session (offered on the results screen of a random one). */
	anotherRandom?: () => void;
	/** A level suggestion after a single-note session. */
	suggestLevel?: (summary: SessionSummary) => Promise<LevelSuggestion | null>;
}

interface PracticeState {
	path?: string;
	/** Several notes or sections chosen in the picker. */
	selection?: SelectionSpec;
	/** A selection too large to keep in the workspace file. */
	selectionTooLarge?: boolean;
}

/** Larger selections are not saved in the tab, so the workspace file stays small. */
const MAX_SAVED_NOTES = 100;

const VISIBLE_BEFORE = 1;
const VISIBLE_AFTER = 4;
const MIN_LIVE_WPM_SECONDS = 2;
const PROBE_CHARS = 64;
const MAX_LAYOUT_PENALTY = 3;

/** Practice tab for line-by-line mode. Read-only: it never writes to a note. */
export class PracticeView extends ItemView {
	private path: string | null = null;
	private selection: SelectionSpec | null = null;
	private session: LineSession | null = null;
	private saved = false;
	private composing = false;
	/** The typed text drawn over the real input, so a typed space shows as a dot like the prompt's. */
	private typedEl: HTMLElement | null = null;
	private startToken = 0;
	/** The recall level this session runs at; fixed when it starts. */
	private level: LineLevel = 1;
	private applyingOwnChange = false;
	private matchOptions: MatchOptions = DEFAULT_MATCH_OPTIONS;
	private preset: Preset = { kind: 'none' };

	private bar: SessionBar | null = null;
	private body: HTMLElement | null = null;
	private linesEl: HTMLElement | null = null;
	private overlayEl: HTMLElement | null = null;
	private timeEl: HTMLElement | null = null;
	private wpmEl: HTMLElement | null = null;
	private accEl: HTMLElement | null = null;
	private progressEl: HTMLElement | null = null;
	private promptSpans: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	private renderedKey = '';
	private renderedInputPosition: InputPosition = 'under';
	private column: HTMLElement | null = null;
	private probe: HTMLElement | null = null;
	private probeChar: HTMLElement | null = null;
	/** Identifies the layout the session currently has, so an unchanged one is not applied again. */
	private layoutKey = '';
	private layoutCapacity = 0;
	private lastCells = 0;
	/** Characters taken off the width when a line was still found to wrap (a fallback font, say). */
	private layoutPenalty = 0;
	private relayoutPending = false;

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
		const entries = this.selection?.entries ?? [];
		if (entries.length > 1) return `Type: ${count(entries.length, 'note')}`;
		const entry = entries[0];
		if (entry) {
			const heading = entry.headings?.length === 1 ? entry.headings[0]?.slice(-1)[0] : undefined;
			return `Type: ${noteName(entry.path)}${heading ? ` > ${heading}` : ''}`;
		}
		const name = this.path?.split('/').pop()?.replace(/\.md$/, '');
		return name ? `Type: ${name}` : 'Type to remember';
	}

	getIcon(): string {
		return 'keyboard';
	}

	getState(): Record<string, unknown> {
		if (this.selection) {
			return this.selection.entries.length <= MAX_SAVED_NOTES ? { selection: this.selection } : { selectionTooLarge: true };
		}
		return { path: this.path };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const saved = state as PracticeState | null;
		if (saved && isSelectionSpec(saved.selection)) {
			this.selection = saved.selection;
			this.path = null;
			await this.start();
		} else if (saved?.selectionTooLarge) {
			this.renderMessage(
				'This selection was not saved',
				'Large selections are not kept when Obsidian restarts. Choose your notes in the picker again.',
			);
		} else if (typeof saved?.path === 'string') {
			this.path = saved.path;
			this.selection = null;
			await this.start();
		}
		await super.setState(state, result);
	}

	onOpen(): Promise<void> {
		this.contentEl.addClass('ttr-practice', 'ttr-ui');
		const column = this.contentEl.createDiv({ cls: 'ttr-column' });
		this.column = column;
		const barHost = column.createDiv({ cls: 'ttr-bar-host' });
		this.body = column.createDiv({ cls: 'ttr-body' });
		this.bar = new SessionBar(barHost, { onChange: (patch) => void this.applyBarChange(patch) });
		this.refreshBar();

		this.register(this.services.settings.subscribe(() => this.onSettingsChanged()));
		// A running session keeps going when its note is renamed or moved.
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.followRename(oldPath, file.path)));
		this.registerDomEvent(this.contentEl, 'input', (ev) => this.onInput(ev));
		this.registerDomEvent(this.contentEl, 'keydown', (ev) => this.onKeydown(ev));
		this.registerDomEvent(this.contentEl, 'compositionstart', () => {
			this.composing = true;
			// While an input method is composing, show the input's own text: the drawn copy only knows finished characters.
			this.input?.addClass('ttr-composing');
		});
		this.registerDomEvent(this.contentEl, 'compositionend', (ev) => {
			this.composing = false;
			this.input?.removeClass('ttr-composing');
			this.onInput(ev);
		});
		this.registerDomEvent(this.contentEl, 'click', (ev) => {
			if (!(ev.target instanceof HTMLButtonElement)) this.focusInput();
		});
		// Lines are cut to the width of the pane, so cut them again when it changes (window, sidebars, zoom, font).
		const observer = new ResizeObserver(() => this.scheduleRelayout());
		observer.observe(this.contentEl);
		observer.observe(column);
		this.register(() => observer.disconnect());
		this.registerEvent(this.app.workspace.on('css-change', () => this.scheduleRelayout()));
		this.registerInterval(window.setInterval(() => this.onTick(), 250));
		return Promise.resolve();
	}

	/** True while someone is part-way through typing, so a new session would cut it short. */
	isMidSession(): boolean {
		const snap = this.session?.snapshot();
		return snap?.phase === 'typing' || snap?.phase === 'paused';
	}

	async onClose(): Promise<void> {
		// A session left open when the tab closes still counts what was typed.
		this.startToken++;
		await this.finalise();
	}

	// ---- settings and the bar ----------------------------------------------------------------

	private refreshBar(): void {
		const phase = this.session?.snapshot().phase;
		this.bar?.update(this.services.settings.get(), phase !== 'typing');
	}

	/** A bar change applies to a fresh session: whatever was typed is saved first. */
	private async applyBarChange(patch: Partial<PluginSettings>): Promise<void> {
		// A layout change keeps the running session: just cut and draw the lines again.
		if (Object.keys(patch).every((key) => key === 'inputPosition' || key === 'lineLayout')) {
			this.applyingOwnChange = true;
			const layoutSaved = this.services.settings.update(patch);
			this.applyingOwnChange = false;
			layoutSaved.catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
			this.layoutPenalty = 0;
			this.applyLayout();
			this.renderLines();
			return;
		}
		await this.finalise();
		this.applyingOwnChange = true;
		const saved = this.services.settings.update(patch);
		this.applyingOwnChange = false;
		saved.catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
		await this.start();
	}

	/** Settings changed elsewhere (the settings tab, another practice tab). */
	private onSettingsChanged(): void {
		if (this.applyingOwnChange) return;
		const phase = this.session?.snapshot().phase;
		if (!this.session || phase === 'ready') void this.start();
		else {
			this.layoutPenalty = 0;
			const recut = this.applyLayout();
			if (recut || this.services.settings.get().inputPosition !== this.renderedInputPosition) this.renderLines();
			else this.refreshBar();
		}
	}

	private followRename(from: string, to: string): void {
		if (this.path) this.path = renamedPath(this.path, from, to) ?? this.path;
		if (this.selection) {
			this.selection = {
				entries: this.selection.entries.map((entry) => ({ ...entry, path: renamedPath(entry.path, from, to) ?? entry.path })),
			};
		}
	}

	/** Load the chunks for a picker selection, noting any notes that had to be skipped. */
	private async chunksForSelection(settings: PluginSettings, token: number): Promise<Chunk[] | null> {
		const spec = this.selection;
		if (!spec) return null;
		const options = toExtractOptions(settings);
		const byPath = new Map<string, Chunk[] | undefined>();
		const paths = spec.entries.map((entry) => entry.path);
		if (paths.length > 20) this.renderMessage('Loading notes', `Preparing ${count(paths.length, 'note')}\u2026`);
		const BATCH = 16;
		for (let i = 0; i < paths.length; i += BATCH) {
			await Promise.all(
				paths.slice(i, i + BATCH).map(async (path) => {
					const file = this.app.vault.getFileByPath(path);
					byPath.set(path, file ? await this.services.noteChunks.chunksFor(file, options) : undefined);
				}),
			);
			if (token !== this.startToken) return null;
		}
		const resolved = resolveSelection(spec, byPath, undefined, settings.minNoteWords);
		if (resolved.skipped.length > 0) {
			const by = (reason: string): number => resolved.skipped.filter((s) => s.reason === reason).length;
			const parts = [
				by('missing') > 0 ? `${by('missing')} missing` : '',
				by('tooShort') > 0 ? `${by('tooShort')} too short` : '',
				by('noMatch') > 0 ? `${by('noMatch')} with no matching section` : '',
			].filter((part) => part !== '');
			new Notice(`Skipped ${count(resolved.skipped.length, 'note')}: ${parts.join(', ')}.`);
		}
		return resolved.chunks;
	}

	// ---- session lifecycle -------------------------------------------------------------------

	private async start(): Promise<void> {
		const token = ++this.startToken;
		await this.finalise();
		if (token !== this.startToken) return;
		this.session = null;
		this.saved = false;
		this.renderedKey = '';
		this.bar?.expand();
		this.refreshBar();

		const settings = this.services.settings.get();
		let chunks: Chunk[];
		if (this.selection) {
			const picked = await this.chunksForSelection(settings, token);
			if (!picked || token !== this.startToken) return;
			chunks = picked;
			if (chunks.length === 0) {
				this.renderMessage('Nothing to practise', 'None of the chosen notes can be practised right now. They may be missing, too short, or have no matching section.');
				return;
			}
		} else {
			const file = this.path ? this.app.vault.getFileByPath(this.path) : null;
			if (!file) {
				this.renderMessage('This note no longer exists', 'It may have been renamed, moved or deleted.');
				return;
			}
			chunks = await this.services.noteChunks.chunksFor(file, toExtractOptions(settings));
			if (token !== this.startToken) return;
		}
		if (!this.selection && !isPractisable(chunks, settings.minNoteWords)) {
			this.renderMessage(
				'Not enough text to practise',
				`With these options the note has ${totalWords(chunks)} typeable words; at least ${settings.minNoteWords} are needed. Try turning on more content above.`,
			);
			return;
		}
		this.matchOptions = toMatchOptions(settings);
		this.preset = toPreset(settings.preset);
		this.level = settings.level;
		this.session = createLineSession(
			chunks,
			{
				preset: this.preset,
				match: this.matchOptions,
				thresholds: toThresholds(settings),
				dayStartsAt: dayStartMinutes(settings),
				source: this.selection?.source === 'random' ? 'random' : (this.selection?.entries.length ?? 0) > 1 ? 'multi' : 'note',
				layout: { kind: 'words' },
				level: this.level,
			},
			this.services.deps,
		);
		this.renderShell();
		this.layoutKey = '';
		this.layoutPenalty = 0;
		this.applyLayout();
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
		if (snap.phase === 'typing' && !before.startsWith('typing')) this.bar?.collapse();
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
		} else if (ev.key === 'Tab' && ev.target === this.input) {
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
		// The timer only counts time you can see: a hidden tab or window pauses a running session.
		if (session.snapshot().phase === 'typing' && (document.hidden || !this.contentEl.isShown())) {
			session.pause();
			this.renderLines();
		}
		session.tick();
		if (session.snapshot().phase === 'finished') this.showResults();
		else this.updateStats();
	}

	// ---- rendering ---------------------------------------------------------------------------

	private renderMessage(title: string, detail: string): void {
		if (!this.body) return;
		this.column?.removeClass('ttr-fit');
		this.body.empty();
		const box = this.body.createDiv({ cls: 'ttr-message' });
		box.createEl('h3', { text: title });
		box.createEl('p', { text: detail });
	}

	private renderShell(): void {
		if (!this.body) return;
		this.body.empty();
		const stats = this.body.createDiv({ cls: 'ttr-stats' });
		this.timeEl = stats.createSpan({ cls: 'ttr-stat' });
		this.wpmEl = stats.createSpan({ cls: 'ttr-stat' });
		this.accEl = stats.createSpan({ cls: 'ttr-stat' });
		this.progressEl = stats.createSpan({ cls: 'ttr-stat ttr-stat-progress' });
		this.linesEl = this.body.createDiv({ cls: 'ttr-lines' });
		// An invisible prompt-styled line, used only to measure the width of a character and the room for lines.
		this.probe = this.body.createDiv({ cls: 'ttr-prompt ttr-probe', attr: { 'aria-hidden': 'true' } });
		this.probeChar = this.probe.createSpan({ text: 'x'.repeat(PROBE_CHARS) });
		this.overlayEl = this.body.createDiv({ cls: 'ttr-overlay ttr-hidden' });
		this.body.createDiv({ cls: 'ttr-foot', text: 'Esc pauses. Tab restarts the chunk.' });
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
		const settings = this.services.settings.get();
		// The full-width column must be in place before the room is measured.
		this.column?.toggleClass('ttr-fit', settings.lineLayout === 'fit' && this.session !== null);
		if (settings.lineLayout === 'words') return { kind: 'words' };
		const cells = this.measureCells();
		if (cells === null) return null;
		if (cells !== this.lastCells) {
			this.lastCells = cells;
			this.layoutPenalty = 0;
		}
		const capacity = Math.max(MIN_LINE_CELLS, lineCapacity(cells, settings) - this.layoutPenalty);
		this.layoutCapacity = capacity;
		return { kind: 'width', maxCells: capacity };
	}

	/** Give the session the layout the pane calls for. True if the lines changed. */
	private applyLayout(): boolean {
		const session = this.session;
		if (!session) return false;
		const layout = this.desiredLayout();
		if (!layout) return false;
		const key = JSON.stringify(layout);
		if (key === this.layoutKey) return false;
		this.layoutKey = key;
		session.setLineLayout(layout);
		return true;
	}

	private scheduleRelayout(): void {
		if (this.relayoutPending || !this.session) return;
		this.relayoutPending = true;
		window.requestAnimationFrame(() => {
			this.relayoutPending = false;
			if (this.session && this.session.snapshot().phase !== 'finished' && this.applyLayout()) this.renderLines();
		});
	}

	/**
	 * If a line that should fit still wraps (a fallback font, an emoji), take a character off the
	 * width and cut again, up to three times, so text never spills past the right end.
	 */
	private guardOverflow(): void {
		const probe = this.probe;
		if (!probe || this.layoutKey === '' || this.layoutKey.includes('"words"') || this.layoutPenalty >= MAX_LAYOUT_PENALTY) return;
		const single = probe.getBoundingClientRect().height;
		if (!(single > 0)) return;
		const rows: HTMLElement[] = this.linesEl ? Array.from(this.linesEl.querySelectorAll<HTMLElement>('.ttr-prompt')) : [];
		const wrapped = rows.some(
			(row) => Number(row.dataset.cells) <= this.layoutCapacity && row.getBoundingClientRect().height > single * 1.5,
		);
		if (!wrapped) return;
		this.layoutPenalty += 1;
		this.layoutKey = '';
		if (this.applyLayout()) this.renderLines();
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
		const position = this.services.settings.get().inputPosition;
		this.renderedInputPosition = position;
		this.column?.toggleClass('ttr-fit', this.services.settings.get().lineLayout === 'fit');
		linesEl.empty();
		this.promptSpans = [];
		this.input = null;
		this.typedEl = null;
		let activeChars = 0;
		let activeRow: HTMLElement | null = null;

		if (snap.chunk && (this.coversSeveralNotes() || snap.chunk.headingPath.length > 0)) {
			// Where the chunk comes from: the note (a link to it) and its folder, then the section.
			const where = linesEl.createDiv({ cls: 'ttr-path' });
			if (this.coversSeveralNotes()) {
				this.renderNoteLink(where, snap.chunk.notePath);
				if (snap.chunk.headingPath.length > 0) where.createSpan({ cls: 'ttr-path-sep', text: '\u203a' });
			}
			if (snap.chunk.headingPath.length > 0) where.createSpan({ text: snap.chunk.headingPath.join(' > ') });
		}

		snap.lines.forEach((line, index) => {
			const distance = index - snap.lineIndex;
			if (distance < -VISIBLE_BEFORE || distance > VISIBLE_AFTER) return;
			// Fade: a line you have finished is gone, so you cannot look back at it.
			if (this.level === 2 && distance < 0) return;
			const row = linesEl.createDiv({ cls: 'ttr-line' });
			if (distance < 0) row.addClass('ttr-line-done');
			if (distance > 0) row.addClass('ttr-line-next', `ttr-ahead-${distance}`);
			const prompt = row.createDiv({ cls: 'ttr-prompt' });
			prompt.dataset.cells = String(textCells(line));
			// Hint: only the first letter of each word shows. The hint is exactly as wide as the line.
			const chars = Array.from(this.level === 3 ? hintText(line) : line);
			// Every character is its own span so spaces can be drawn as centre dots. The text stays a real space.
			const spans = chars.map((ch) => prompt.createSpan({ cls: ch === ' ' ? 'ttr-char ttr-space' : 'ttr-char', text: ch }));
			if (distance !== 0) return;
			row.addClass('ttr-line-active');
			activeChars = textCells(line);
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
				attr: {
					type: 'text',
					spellcheck: 'false',
					autocomplete: 'off',
					autocapitalize: 'off',
				},
			});
			this.typedEl = wrap.createDiv({ cls: 'ttr-typed', attr: { 'aria-hidden': 'true' } });
			labelWithHiddenText(this.input, 'Type the active line');
			this.input.value = snap.typed;
			this.input.disabled = snap.phase === 'paused';
		}

		this.updateActiveLine(snap);
		this.renderOverlay(snap);
		this.refreshBar();
		if (snap.phase !== 'paused') this.focusInput();
		this.guardOverflow();
	}

	private updateActiveLine(snap: LineSnapshot): void {
		const line = snap.lines[snap.lineIndex];
		if (line === undefined) return;
		const states = evaluateLine(line, snap.typed, this.matchOptions);
		this.promptSpans.forEach((span, i) => {
			const state = states[i] ?? 'pending';
			span.toggleClass('ttr-correct', state === 'correct');
			span.toggleClass('ttr-wrong', state === 'wrong');
			span.toggleClass('ttr-pending', state === 'pending');
			// Fade: letters you have typed correctly fade away; a mistake stays in view.
			span.toggleClass('ttr-faded', this.level === 2 && state === 'correct');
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
		this.timeEl?.setText(formatTime(clockSeconds(this.preset, snap.activeSeconds)));
		// The first seconds give wild WPM figures, so show a dash until there is enough time.
		this.wpmEl?.setText(snap.activeSeconds < MIN_LIVE_WPM_SECONDS ? '– wpm' : `${Math.round(snap.netWpm)} wpm`);
		this.accEl?.setText(formatPercent(snap.accuracy));
		this.progressEl?.setText(progressText(this.preset, snap));
		if (this.snapshotKey(snap) !== this.renderedKey && snap.phase !== 'finished') this.renderLines();
	}

	private focusInput(): void {
		if (this.session?.snapshot().phase === 'paused') return;
		this.input?.focus();
	}

	private showResults(): void {
		const session = this.session;
		const body = this.body;
		if (!session || !body) return;
		session.finish();
		const snap = session.snapshot();
		const summary = session.toSummary();
		void this.finalise();
		this.bar?.expand();
		this.refreshBar();

		this.column?.removeClass('ttr-fit');
		body.empty();
		const results = body.createDiv({ cls: 'ttr-results' });
		results.createEl('h2', { text: 'Session complete' });
		if (!summary) {
			results.createEl('p', { text: 'Nothing was typed, so nothing was saved.' });
		} else {
			this.renderSummary(results, summary, snap);
		}
		const actions = results.createDiv({ cls: 'ttr-actions' });
		const another = this.selection?.source === 'random' ? this.services.anotherRandom : undefined;
		if (another) actions.createEl('button', { text: 'Another one', cls: 'mod-cta' }).addEventListener('click', () => another());
		actions.createEl('button', { text: 'Practise again', cls: another ? '' : 'mod-cta' }).addEventListener('click', () => {
			void this.start();
		});
		actions.createEl('button', { text: 'Close' }).addEventListener('click', () => this.leaf.detach());
		if (summary) void this.offerLevelSuggestion(results, summary);
	}

	/** After the session is saved, suggest a different recall level if the history says so. Never forced. */
	private async offerLevelSuggestion(results: HTMLElement, summary: SessionSummary): Promise<void> {
		const suggest = this.services.suggestLevel;
		if (!suggest) return;
		await this.finalise();
		const suggestion = await suggest(summary);
		if (!suggestion || !results.isConnected) return;
		const level = suggestion.level as LineLevel;
		const box = results.createDiv({ cls: 'ttr-suggestion' });
		box.createSpan({ text: suggestion.reason });
		const apply = box.createEl('button', { text: `Switch to ${LEVEL_LABELS[level]}` });
		apply.addEventListener('click', () => {
			apply.disabled = true;
			this.services.settings.update({ level }).catch((error: unknown) => console.error('[type-to-remember] could not save the level', error));
			box.setText(`Next session starts at ${LEVEL_LABELS[level]}.`);
		});
	}

	/** A random draw, due chunks or a ticked selection can mix notes, so each chunk says which note it is from. */
	private coversSeveralNotes(): boolean {
		const spec = this.selection;
		return spec !== null && (spec.source === 'random' || spec.entries.length > 1);
	}

	/** The note's name as a link that opens it, with its folder beside it. */
	private renderNoteLink(host: HTMLElement, path: string): void {
		const name = (path.split('/').pop() ?? path).replace(/\.md$/, '');
		const link = host.createEl('button', { cls: 'ttr-link', text: name, attr: { title: path } });
		link.addEventListener('click', () => {
			const file = this.app.vault.getFileByPath(path);
			if (file) void this.app.workspace.getLeaf('tab').openFile(file);
			else new Notice('That note no longer exists.');
		});
		const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
		if (folder !== '') host.createSpan({ cls: 'ttr-path-folder', text: folder });
	}

	/** After a session over several notes: which notes the chunks came from. */
	private renderSources(column: HTMLElement, summary: SessionSummary): void {
		const byNote = new Map<string, number>();
		for (const chunk of summary.chunks) byNote.set(chunk.notePath, (byNote.get(chunk.notePath) ?? 0) + 1);
		if (byNote.size === 0) return;
		const box = column.createDiv({ cls: 'ttr-weak' });
		box.createEl('h4', { text: 'From these notes' });
		for (const [path, chunks] of byNote) {
			const row = box.createDiv({ cls: 'ttr-source-row' });
			this.renderNoteLink(row, path);
			row.createSpan({ cls: 'ttr-path-folder', text: `${chunks} ${chunks === 1 ? 'chunk' : 'chunks'}` });
		}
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

		if (this.coversSeveralNotes()) this.renderSources(column, summary);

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
