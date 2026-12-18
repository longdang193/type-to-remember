import { Component, ItemView, MarkdownRenderer, Notice } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
import {
	CHECKPOINT_PIPELINE_KEY,
	fingerprintMarkdown,
	freezeCheckpointSummary,
	restoreCheckpointState,
} from '../core/checkpoint';
import type {
	AttemptCheckpoint,
	CheckpointDocumentProgress,
	CheckpointDocumentRange,
	CheckpointChunkMetrics,
	CheckpointConfig,
	FrozenCheckpointSummary,
	RestoredCheckpointState,
} from '../core/checkpoint';
import { isPractisable, totalWords } from '../core/chunk/chunk';
import type { ExtractedChunk } from '../core/chunk/chunk';
import { drillChunks } from '../core/keys/drill';
import { renamedPath } from '../core/picker/rename';
import { isSelectionSpec, resolveSelection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { count, noteName } from '../core/stats/format';
import { DEFAULT_MATCH_OPTIONS } from '../core/defaults';
import { dayStartMinutes, toExtractOptions, toMatchOptions, toPreset, toThresholds } from '../core/settings';
import type { PluginSettings, TypingStyle } from '../core/settings';
import type { Chunk, MatchOptions, Preset, SessionSummary } from '../core/types';
import { createTypingSession } from '../modes/factory';
import { clockSeconds, formatPercent, formatTime, progressText } from '../modes/line/display';
import type { LineDocumentChunk, LineDocumentLine, LineSession, LineSessionDeps } from '../modes/line/session';
import { lineStartOffsets, utf16OffsetForCodePoints } from '../modes/line/focused-attempt';
import type { FocusedAttemptContent } from '../modes/line/focused-attempt';
import type { TypingSession, TypingSnapshot } from '../modes/types';
import type { NoteChunks } from '../obsidian/note-chunks';
import type { CheckpointStore, CheckpointTimerHost } from '../storage/checkpoint-store';
import { CheckpointWriter } from '../storage/checkpoint-store';
import type { SessionLog } from '../storage/session-log';
import type { SettingsStore } from '../storage/settings-store';
import type { LevelSuggestion } from '../core/schedule/levels';
import { LEVEL_LABELS } from '../core/settings';
import type { LineLevel } from '../core/settings';
import { SessionBar } from './session-bar';
import { createStage } from './stages';
import { LineStage } from './stages/line-stage';
import type { InlineDocumentAnchor, InlineFallbackAnchor } from './stages/inline-document';
import { buildInlineDocument } from './stages/inline-document';
import { charsMatch } from '../core/match/match';
import type { Stage, StageHost } from './stages/stage';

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
	/** Speed of the race's pace marker: your setting, or your average from earlier races. */
	racePace?: () => Promise<number>;
	/** Device-local whole-note Inline Copy checkpoint persistence. */
	checkpoints?: CheckpointStore;
	/** Optional timer host for checkpoint autosave coalescing (useful in tests). */
	checkpointTimers?: CheckpointTimerHost;
}

interface PracticeState {
	path?: string;
	/** Several notes or sections chosen in the picker. */
	selection?: SelectionSpec;
	/** A selection too large to keep in the workspace file. */
	selectionTooLarge?: boolean;
	/** A key drill: the words to type, which belong to no note. */
	drill?: { words: string[] };
}

/** Larger selections are not saved in the tab, so the workspace file stays small. */
const MAX_SAVED_NOTES = 100;

const MIN_LIVE_WPM_SECONDS = 2;

const activeCheckpointOwners = new WeakMap<CheckpointStore, Map<string, PracticeView>>();

interface ActiveCheckpointSession {
	store: CheckpointStore;
	notePath: string;
	markdownFingerprint: string;
	config: CheckpointConfig;
	writer: CheckpointWriter | null;
}

interface PendingIncompatibleCheckpoint {
	store: CheckpointStore;
	notePath: string;
	attemptId?: string;
	confirmDiscard: boolean;
}

interface PendingFrozenFinalization {
	store: CheckpointStore;
	notePath: string;
	attemptId: string;
	frozen: FrozenCheckpointSummary;
}

function singleWholeNotePath(spec: SelectionSpec | null): string | null {
	if (!spec || spec.source === 'random' || spec.entries.length !== 1) return null;
	const entry = spec.entries[0];
	if (!entry || (entry.headings && entry.headings.length > 0) || (entry.chunkIds && entry.chunkIds.length > 0)) return null;
	return entry.path;
}

export function wholeNotePathFromState(state: unknown): string | null {
	if (typeof state !== 'object' || state === null) return null;
	const saved = state as PracticeState;
	if (saved.drill || saved.selectionTooLarge) return null;
	if (typeof saved.path === 'string') return saved.path;
	if (isSelectionSpec(saved.selection)) return singleWholeNotePath(saved.selection);
	return null;
}

function isLineSession(session: TypingSession | null): session is LineSession {
	return session !== null && session.style === 'lines';
}

function isExactCodeChunk(chunk: Chunk | null | undefined): boolean {
	const pieces = (chunk as Partial<ExtractedChunk> | null | undefined)?.pieces;
	return pieces?.some((piece) => piece.sourceBlock?.kind === 'code' && piece.sourceBlock.codeMode === 'exact') ?? false;
}

/** Practice tab. The frame (options bar, stats, pause, results, saving) is shared; the stage draws the prompt and reads input in the chosen typing style. Read-only: it never writes to a note. */
export class PracticeView extends ItemView {
	private path: string | null = null;
	private selection: SelectionSpec | null = null;
	/** Words of a key drill, when this tab is one. */
	private drill: string[] | null = null;
	private session: TypingSession | null = null;
	private originalChunks: Chunk[] = [];
	private focusedAttempt: { main: LineSession; content: FocusedAttemptContent } | null = null;
	private documentProgress: CheckpointDocumentProgress | null = null;
	private readonly restoredUneditedRanges = new Set<string>();
	private readonly documentMetrics = new Map<string, CheckpointChunkMetrics | undefined>();
	private mainClockExcludedMs = 0;
	private mainClockFrozenAt: number | null = null;
	private mainClockLastValue: number | null = null;
	private stage: Stage | null = null;
	private saved = false;
	private resultsShown = false;
	private reviewOpen = false;
	private composing = false;
	private startToken = 0;
	/** The recall level this session runs at; fixed when it starts. */
	private level: LineLevel = 1;
	private applyingOwnChange = false;
	private matchOptions: MatchOptions = DEFAULT_MATCH_OPTIONS;
	private preset: Preset = { kind: 'none' };
	private paceWpm = 40;
	private sourceByPath = new Map<string, string>();
	private inlineDocuments = new WeakMap<LineSession, { layout: number; document: ReturnType<typeof buildInlineDocument> }>();
	private inlineFallbackReason: string | null = null;
	private inlineFallbackNotified = false;
	private reviewComponent: Component | null = null;
	private activeCheckpoint: ActiveCheckpointSession | null = null;
	private ownedCheckpointKey: { store: CheckpointStore; notePath: string } | null = null;
	private pendingResumeChoice = false;
	private confirmStartOver = false;
	private pendingIncompatible: PendingIncompatibleCheckpoint | null = null;
	private pendingFrozenFinalization: PendingFrozenFinalization | null = null;
	private frozenFinalSummary: FrozenCheckpointSummary | null = null;
	private checkpointBannerMessage: { text: string; kind: 'warning' | 'info' } | null = null;
	private checkpointBannerHost: HTMLElement | null = null;
	private saveStatusHost: HTMLElement | null = null;
	private finaliseInFlight: Promise<void> | null = null;
	private skipCheckpointLoadOnce = false;
	private closed = false;

	private bar: SessionBar | null = null;
	private body: HTMLElement | null = null;
	private overlayEl: HTMLElement | null = null;
	private timeEl: HTMLElement | null = null;
	private wpmEl: HTMLElement | null = null;
	private accEl: HTMLElement | null = null;
	private progressEl: HTMLElement | null = null;
	private restartChunkButton: HTMLButtonElement | null = null;
	private column: HTMLElement | null = null;

	/** What a stage may ask of this view. */
	private readonly stageHost: StageHost = {
		settings: () => this.services.settings.get(),
		session: () => this.session,
		level: () => this.level,
		matchOptions: () => this.matchOptions,
		column: () => this.column,
		pace: () => this.paceWpm,
		renderChunkOrigin: (host, chunk) => this.renderChunkOrigin(host, chunk),
		sourceMarkdown: (notePath) => this.sourceByPath.get(notePath),
		documentSurface: () => this.documentSurface(),
		setDocumentSurfaceLayout: (layout) => this.focusedAttempt?.main.setLineLayout(layout),
		activeCanonicalPosition: () => this.activeCanonicalPosition(),
		renderMarkdown: (markdown, el, sourcePath, component) => MarkdownRenderer.render(this.app, markdown, el, sourcePath, component),
		onInlineFallback: (reason) => {
			this.inlineFallbackReason = reason;
			if (!this.inlineFallbackNotified) {
				this.inlineFallbackNotified = true;
				new Notice(`Inline practice is using its local text view because source mapping is unavailable: ${reason}`);
			}
		},
		onActivateSentence: (anchor) => this.startFocusedAttempt(anchor),
		isSentenceComplete: (anchor) => {
			const main = this.focusedAttempt?.main ?? (isLineSession(this.session) ? this.session : null);
			return main ? this.isAnchorComplete(main, anchor) : false;
		},
		afterRender: () => {
			const snap = this.session?.snapshot();
			if (snap) this.renderOverlay(snap);
			this.refreshBar();
		},
	};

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
		if (this.drill) return 'Type: key drill';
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
		if (this.drill) return { drill: { words: this.drill } };
		if (this.selection) {
			return this.selection.entries.length <= MAX_SAVED_NOTES ? { selection: this.selection } : { selectionTooLarge: true };
		}
		return { path: this.path };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const requestedWholeNote = wholeNotePathFromState(state);
		if (requestedWholeNote && this.isActiveForWholeNote(requestedWholeNote)) {
			this.focusActive();
			await super.setState(state, result);
			return;
		}
		const saved = state as PracticeState | null;
		const drillWords = saved?.drill?.words;
		if (Array.isArray(drillWords) && drillWords.length > 0 && drillWords.length <= 400 && drillWords.every((w) => typeof w === 'string')) {
			this.drill = drillWords;
			this.selection = null;
			this.path = null;
			await this.start();
		} else if (saved && isSelectionSpec(saved.selection)) {
			this.selection = saved.selection;
			this.drill = null;
			this.path = null;
			await this.start();
		} else if (saved?.selectionTooLarge) {
			await this.preserveBeforeRestart();
			this.renderMessage(
				'This selection was not saved',
				'Large selections are not kept when Obsidian restarts. Choose your notes in the picker again.',
			);
		} else if (typeof saved?.path === 'string') {
			this.path = saved.path;
			this.selection = null;
			this.drill = null;
			await this.start();
		}
		await super.setState(state, result);
	}

	onOpen(): Promise<void> {
		this.closed = false;
		this.contentEl.addClass('ttr-practice', 'ttr-ui');
		this.applySpaceMarker();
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
			this.stage?.setComposing(true);
		});
		this.registerDomEvent(this.contentEl, 'compositionend', (ev) => {
			this.composing = false;
			this.stage?.setComposing(false);
			this.onInput(ev);
		});
		this.registerDomEvent(this.contentEl, 'click', (ev) => {
			const target = ev.target;
			const insideButton = target instanceof HTMLButtonElement ||
				(target instanceof HTMLElement && typeof target.closest === 'function' && target.closest('button') !== null);
			if (this.session?.snapshot().phase !== 'finished' && !insideButton) {
				this.stage?.focus();
			}
		});
		// A stage may need to lay out again when the pane changes (window, sidebars, zoom, font).
		const observer = new ResizeObserver(() => this.stage?.scheduleRelayout());
		observer.observe(this.contentEl);
		observer.observe(column);
		this.register(() => observer.disconnect());
		this.registerEvent(this.app.workspace.on('css-change', () => this.stage?.scheduleRelayout()));
		this.registerInterval(window.setInterval(() => this.onTick(), 250));
		return Promise.resolve();
	}

	/** True while someone is part-way through typing, so a new session would cut it short. */
	isMidSession(): boolean {
		const snap = this.session?.snapshot();
		return snap?.phase === 'typing' || snap?.phase === 'paused';
	}

	/** True when this view already hosts an active (unfinished) whole-note session for `notePath`. */
	isActiveForWholeNote(notePath: string): boolean {
		const target = this.wholeNoteTarget();
		if (target !== notePath || !this.session) return false;
		return this.session.snapshot().phase !== 'finished';
	}

	focusActive(): void {
		this.stage?.focus();
	}

	async onClose(): Promise<void> {
		// Unfinished supported whole-note Inline Copy attempts are preserved in checkpoint storage, not finalized.
		this.closed = true;
		this.startToken++;
		this.resultsShown = false;
		this.reviewOpen = false;
		await this.preserveBeforeRestart();
		this.reviewComponent?.unload();
		this.reviewComponent = null;
		this.stage?.destroy();
	}

	// ---- settings and the bar ----------------------------------------------------------------

	private refreshBar(): void {
		const phase = this.session?.snapshot().phase;
		this.bar?.update(this.services.settings.get(), phase !== 'typing');
	}

	/** A bar change applies to a fresh session: whatever was typed is saved first. */
	private async applyBarChange(patch: Partial<PluginSettings>): Promise<void> {
		// Choices that only change how things look need nothing redrawn at all.
		if (Object.keys(patch).every((key) => key === 'spaceMarker')) {
			this.services.settings.update(patch).catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
			return;
		}
		// A layout change keeps the running session: the stage just lays out and draws again.
		const stage = this.stage;
		if (
			stage &&
			Object.keys(patch).every((key) => stage.layoutKeys.some((k) => k === key))
		) {
			this.applyingOwnChange = true;
			const layoutSaved = this.services.settings.update(patch);
			this.applyingOwnChange = false;
			layoutSaved.catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
			if (this.session?.snapshot().phase === 'finished') this.refreshBar();
			else if (!stage.relayout(true)) stage.render();
			return;
		}
		await this.preserveBeforeRestart();
		this.applyingOwnChange = true;
		const saved = this.services.settings.update(patch);
		this.applyingOwnChange = false;
		saved.catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
		await this.start();
	}

	/** Settings changed elsewhere (the settings tab, another practice tab). */
	/** Spaces are drawn as a dot or left plain: a class on the view, so changing it needs no redraw. */
	private applySpaceMarker(): void {
		this.contentEl.toggleClass('ttr-plain-spaces', this.services.settings.get().spaceMarker === 'space');
	}

	private onSettingsChanged(): void {
		if (this.closed) return;
		this.applySpaceMarker();
		if (this.applyingOwnChange) return;
		const phase = this.session?.snapshot().phase;
		if (!this.session || phase === 'ready') void this.start();
		else if (phase === 'finished') this.refreshBar();
		else if (!this.stage?.relayout(true)) this.refreshBar();
	}

	private followRename(from: string, to: string): void {
		if (this.path) this.path = renamedPath(this.path, from, to) ?? this.path;
		if (this.selection) {
			this.selection = {
				entries: this.selection.entries.map((entry) => ({ ...entry, path: renamedPath(entry.path, from, to) ?? entry.path })),
			};
		}
		const source = this.sourceByPath.get(from);
		if (source !== undefined) {
			this.sourceByPath.delete(from);
			this.sourceByPath.set(to, source);
			this.inlineDocuments = new WeakMap();
		}
		if (this.activeCheckpoint) {
			const nextPath = renamedPath(this.activeCheckpoint.notePath, from, to);
			if (nextPath && nextPath !== this.activeCheckpoint.notePath) {
				const oldPath = this.activeCheckpoint.notePath;
				const store = this.activeCheckpoint.store;
				this.activeCheckpoint.notePath = nextPath;
				if (this.ownedCheckpointKey?.store === store && this.ownedCheckpointKey.notePath === oldPath) {
					this.releaseCheckpointOwnership();
					this.claimCheckpointOwnership(store, nextPath);
				}
				const session = this.session;
				if (isLineSession(session)) {
					const attemptId = session.attemptId();
					const cp = this.checkpointForSession(session);
					if (cp && this.activeCheckpoint.writer) {
						this.activeCheckpoint.writer.update(cp, true);
						void this.activeCheckpoint.writer.flush().catch((err: unknown) => this.handleCheckpointWriteError(err));
					}
					void store.clear(oldPath, attemptId).catch((err: unknown) => console.error('[type-to-remember] could not clear renamed checkpoint', err));
				}
			}
		}
		if (this.pendingIncompatible) {
			const nextPath = renamedPath(this.pendingIncompatible.notePath, from, to);
			if (nextPath) this.pendingIncompatible.notePath = nextPath;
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

	private wholeNoteTarget(): string | null {
		if (this.drill) return null;
		if (this.path) return this.path;
		return singleWholeNotePath(this.selection);
	}

	private durableResumeLimitReason(settings: PluginSettings): string | null {
		if (this.drill) return 'Durable resume is unavailable for key drills.';
		if (this.selection?.source === 'random') return 'Durable resume is unavailable for random sessions.';
		if ((this.selection?.entries.length ?? 0) > 1) return 'Durable resume is unavailable for multi-note sessions.';
		if (this.wholeNoteTarget() === null) return 'Durable resume is unavailable for partial-note selections.';
		if (settings.typingStyle !== 'lines' || settings.level !== 1) {
			return 'Durable resume is unavailable outside whole-note Inline Copy.';
		}
		if (settings.preset !== 'none') {
			return 'Durable resume is unavailable for timed or word-limit presets.';
		}
		return null;
	}

	private getCheckpointOwner(store: CheckpointStore, notePath: string): PracticeView | undefined {
		return activeCheckpointOwners.get(store)?.get(notePath);
	}

	private claimCheckpointOwnership(store: CheckpointStore, notePath: string): void {
		let map = activeCheckpointOwners.get(store);
		if (!map) {
			map = new Map();
			activeCheckpointOwners.set(store, map);
		}
		map.set(notePath, this);
		this.ownedCheckpointKey = { store, notePath };
	}

	private releaseCheckpointOwnership(): void {
		if (!this.ownedCheckpointKey) return;
		const { store, notePath } = this.ownedCheckpointKey;
		const map = activeCheckpointOwners.get(store);
		if (map?.get(notePath) === this) map.delete(notePath);
		this.ownedCheckpointKey = null;
	}

	private checkpointTimerHost(): CheckpointTimerHost {
		if (this.services.checkpointTimers) return this.services.checkpointTimers;
		if (typeof window !== 'undefined' && typeof window.setTimeout === 'function' && typeof window.clearTimeout === 'function') {
			return {
				schedule: (callback, delay) => window.setTimeout(callback, delay),
				cancel: (timer) => window.clearTimeout(timer as number),
			};
		}
		return {
			schedule: () => 0,
			cancel: () => {},
		};
	}

	private createWriter(store: CheckpointStore): CheckpointWriter {
		return new CheckpointWriter(
			store,
			1000,
			100,
			this.checkpointTimerHost(),
			(error) => this.handleCheckpointWriteError(error),
		);
	}

	private handleCheckpointWriteError(error: unknown): void {
		console.error('[type-to-remember] could not save checkpoint', error);
		this.checkpointBannerMessage = {
			kind: 'warning',
			text: 'Could not save checkpoint progress to storage. Practice remains usable, and saves will retry.',
		};
		this.renderCheckpointBanner();
	}

	private async retryFrozenFinalization(
		store: CheckpointStore,
		notePath: string,
		attemptId: string,
		frozen: FrozenCheckpointSummary,
	): Promise<boolean> {
		try {
			await this.services.log.append(frozen.summary);
			await store.clear(notePath, attemptId);
			return true;
		} catch (error) {
			console.error('[type-to-remember] could not finish saving previous session', error);
			new Notice('Type to remember could not finish saving a previous session.');
			return false;
		}
	}

	private async preserveBeforeRestart(): Promise<void> {
		const cpMeta = this.activeCheckpoint;
		const session = this.session;
		if (!cpMeta) {
			if (this.session && !this.saved) await this.finalise(false);
			return;
		}
		const snap = session?.snapshot();
		if (isLineSession(session) && !this.saved && snap && snap.phase !== 'finished') {
			if (this.pendingResumeChoice) {
				await cpMeta.writer?.close(false);
			} else if (snap.phase === 'typing' || snap.phase === 'paused') {
				if (snap.phase === 'typing') session.pause();
				const cp = this.checkpointForSession(session);
				if (cp && cpMeta.writer) {
					try {
						cpMeta.writer.update(cp, true);
						await cpMeta.writer.close(true);
					} catch (error) {
						console.error('[type-to-remember] could not save checkpoint', error);
						new Notice('Type to remember could not save your progress checkpoint.');
					}
				} else {
					await cpMeta.writer?.close(false);
				}
			} else {
				await cpMeta.writer?.close(false);
			}
			cpMeta.writer = null;
			this.releaseCheckpointOwnership();
			this.activeCheckpoint = null;
			this.session = null;
			return;
		}
		await cpMeta.writer?.close(false);
		cpMeta.writer = null;
		this.releaseCheckpointOwnership();
		this.activeCheckpoint = null;
		this.session = null;
	}

	private scheduleCheckpointSave(boundary: boolean): void {
		const cpMeta = this.activeCheckpoint;
		if (!cpMeta?.writer || !isLineSession(this.session)) return;
		cpMeta.writer.updateFrom(() => {
			const current = this.session;
			return isLineSession(current) ? this.checkpointForSession(current) : null;
		}, boundary);
	}

	private saveCheckpointNow(): void {
		const cpMeta = this.activeCheckpoint;
		const session = this.session;
		if (!cpMeta?.writer || !isLineSession(session)) return;
		this.scheduleCheckpointSave(true);
		void cpMeta.writer.flush().catch((error: unknown) => this.handleCheckpointWriteError(error));
	}

	// ---- session lifecycle -------------------------------------------------------------------

	private async start(): Promise<void> {
		if (this.closed) return;
		const token = ++this.startToken;
		await this.preserveBeforeRestart();
		if (this.closed || token !== this.startToken) return;
		this.session = null;
		this.originalChunks = [];
		this.focusedAttempt = null;
		this.documentProgress = null;
		this.restoredUneditedRanges.clear();
		this.documentMetrics.clear();
		this.mainClockExcludedMs = 0;
		this.mainClockFrozenAt = null;
		this.mainClockLastValue = null;
		this.pendingResumeChoice = false;
		this.confirmStartOver = false;
		this.pendingIncompatible = null;
		this.pendingFrozenFinalization = null;
		this.frozenFinalSummary = null;
		this.checkpointBannerMessage = null;
		this.checkpointBannerHost = null;
		this.saveStatusHost = null;
		this.finaliseInFlight = null;
		this.stage?.destroy();
		this.stage = null;
		this.reviewComponent?.unload();
		this.reviewComponent = null;
		this.sourceByPath.clear();
		this.inlineDocuments = new WeakMap();
		this.inlineFallbackReason = null;
		this.inlineFallbackNotified = false;
		this.saved = false;
		this.resultsShown = false;
		this.reviewOpen = false;
		this.bar?.expand();
		this.refreshBar();

		const settings = this.services.settings.get();
		let chunks: Chunk[];
		if (this.drill) {
			chunks = drillChunks(this.drill);
		} else if (this.selection) {
			const picked = await this.chunksForSelection(settings, token);
			if (!picked || token !== this.startToken) return;
			chunks = picked;
			if (chunks.length === 0) {
				if (settings.includeTypeBlocks) {
					this.renderMessage('No Type Blocks found in this note.', 'Disable Type Block to practise normal document content.');
				} else {
					this.renderMessage('Nothing to practise', 'None of the chosen notes can be practised right now. They may be missing, too short, or have no matching section.');
				}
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
		if (!this.drill && settings.includeTypeBlocks && chunks.length === 0) {
			this.renderMessage('No Type Blocks found in this note.', 'Disable Type Block to practise normal document content.');
			return;
		}
		if (!settings.includeTypeBlocks && !this.selection && !this.drill && !isPractisable(chunks, settings.minNoteWords)) {
			this.renderMessage(
				'Not enough text to practise',
				`With these options the note has ${totalWords(chunks)} typeable words; at least ${settings.minNoteWords} are needed. Try turning on more content above.`,
			);
			return;
		}
		this.matchOptions = toMatchOptions(settings);
		this.preset = toPreset(settings.preset);
		this.level = settings.level;
		const style: TypingStyle = settings.typingStyle;
		if (style === 'lines' && this.level === 1 && !this.drill && typeof this.app.vault.cachedRead === 'function') {
			const paths = [...new Set(chunks.map((chunk) => chunk.notePath))];
			await Promise.all(
				paths.map(async (notePath) => {
					const file = this.app.vault.getFileByPath(notePath);
					if (file) this.sourceByPath.set(notePath, await this.app.vault.cachedRead(file));
				}),
			);
			if (token !== this.startToken) return;
		}
		if (style === 'race') {
			this.paceWpm = settings.racePaceWpm > 0 ? settings.racePaceWpm : ((await this.services.racePace?.()) ?? 40);
			if (token !== this.startToken) return;
		}

		const wholeNote = this.wholeNoteTarget();
		const limitReason = this.durableResumeLimitReason(settings);
		const rawMarkdown = wholeNote ? this.sourceByPath.get(wholeNote) : undefined;
		let restoredState: RestoredCheckpointState | undefined;
		const skipLoad = this.skipCheckpointLoadOnce;
		this.skipCheckpointLoadOnce = false;

		if (limitReason === null && wholeNote && this.services.checkpoints && rawMarkdown !== undefined) {
			const store = this.services.checkpoints;
			const existingOwner = this.getCheckpointOwner(store, wholeNote);
			if (existingOwner && existingOwner !== this) {
				void this.app.workspace?.revealLeaf?.(existingOwner.leaf);
				existingOwner.focusActive();
				this.renderMessage(
					'Already open in another practice tab',
					'This note already has an active practice view open. Switched focus to the existing view to protect its checkpoint.',
				);
				return;
			}
			this.claimCheckpointOwnership(store, wholeNote);
			const config: CheckpointConfig = {
				level: 1,
				preset: settings.preset,
				extraction: toExtractOptions(settings),
				matching: this.matchOptions,
				pipelineKey: CHECKPOINT_PIPELINE_KEY,
			};
			const markdownFingerprint = fingerprintMarkdown(rawMarkdown);
			let allowWriter = true;

			if (!skipLoad) {
				try {
					const loaded = await store.load(wholeNote, rawMarkdown, config);
					if (token !== this.startToken) {
						this.releaseCheckpointOwnership();
						return;
					}
					if (loaded.status === 'compatible') {
						if (loaded.checkpoint.frozenSummary) {
							const settled = await this.retryFrozenFinalization(
								store,
								wholeNote,
								loaded.checkpoint.attemptId,
								loaded.checkpoint.frozenSummary,
							);
							if (token !== this.startToken) {
								this.releaseCheckpointOwnership();
								return;
							}
							if (settled) {
								new Notice('Finished saving your previous completed session.');
							} else {
								allowWriter = false;
								this.pendingFrozenFinalization = {
									store,
									notePath: wholeNote,
									attemptId: loaded.checkpoint.attemptId,
									frozen: loaded.checkpoint.frozenSummary,
								};
								this.checkpointBannerMessage = {
									kind: 'warning',
									text: 'A previous completed session could not be saved yet. Retry saving before starting a new checkpoint.',
								};
							}
						} else {
							restoredState = restoreCheckpointState(loaded.checkpoint);
							this.pendingResumeChoice = true;
						}
					} else if (loaded.status === 'incompatible') {
						if (loaded.frozenSummary && loaded.attemptId) {
							const settled = await this.retryFrozenFinalization(
								store,
								wholeNote,
								loaded.attemptId,
								loaded.frozenSummary,
							);
							if (token !== this.startToken) {
								this.releaseCheckpointOwnership();
								return;
							}
							if (settled) {
								new Notice('Finished saving your previous completed session.');
							} else {
								allowWriter = false;
								this.pendingFrozenFinalization = {
									store,
									notePath: wholeNote,
									attemptId: loaded.attemptId,
									frozen: loaded.frozenSummary,
								};
								this.checkpointBannerMessage = {
									kind: 'warning',
									text: 'A previous completed session could not be saved yet. Retry saving before starting a new checkpoint.',
								};
							}
						} else {
							allowWriter = false;
							this.pendingIncompatible = {
								store,
								notePath: wholeNote,
								attemptId: loaded.attemptId,
								confirmDiscard: false,
							};
							this.checkpointBannerMessage = {
								kind: 'info',
								text: 'A previous checkpoint for this note does not match the current note text or practice rules and was not restored.',
							};
						}
					} else if (loaded.status === 'corrupt') {
						this.checkpointBannerMessage = {
							kind: 'warning',
							text: 'Previous checkpoint data could not be read; starting a fresh attempt.',
						};
					}
				} catch (error) {
					console.error('[type-to-remember] could not load checkpoint', error);
					if (token !== this.startToken) {
						this.releaseCheckpointOwnership();
						return;
					}
					this.checkpointBannerMessage = {
						kind: 'warning',
						text: 'Could not read checkpoint storage; starting a fresh attempt.',
					};
				}
			}

			const writer = allowWriter ? this.createWriter(store) : null;
			this.activeCheckpoint = { store, notePath: wholeNote, markdownFingerprint, config, writer };
		}
		this.documentProgress = restoredState?.documentProgress ?? null;
		this.restoredUneditedRanges.clear();
		for (const range of this.documentProgress?.ranges ?? []) this.restoredUneditedRanges.add(range.rangeId);
		for (const entry of restoredState?.characters ?? []) this.documentMetrics.set(entry.chunkId, entry.metrics);

		this.session = createTypingSession(
			style,
			chunks,
			{
				preset: this.preset,
				match: this.matchOptions,
				thresholds: toThresholds(settings),
				dayStartsAt: dayStartMinutes(settings),
				source: this.drill ? 'drill' : this.selection?.source === 'random' ? 'random' : (this.selection?.entries.length ?? 0) > 1 ? 'multi' : 'note',
				level: this.level,
				restore: restoredState,
			},
			{ ...this.services.deps, now: () => this.mainClockNow() },
		);
		this.originalChunks = chunks;
		const stage = createStage(style, this.stageHost);
		this.stage = stage;
		const stageEl = this.renderShell();
		stage.mount(stageEl);
		if (!stage.relayout(true)) stage.render();
		if (this.documentProgress && isLineSession(this.session)) {
			const main = this.session;
			const built = this.inlineDocument(main);
			const position = restoredState?.position;
			const positionalAnchor = built.status === 'ready' && position?.chunkId
				? built.markers.find((anchor) => this.anchorBounds(main, anchor).some((bound) =>
					this.originalChunks[bound.chunkIndex]?.id === position.chunkId &&
					position.characterOffset >= bound.startOffset && position.characterOffset <= bound.endOffset))
				: undefined;
			const hintedAnchor = this.documentProgress.activeSentenceId
				? this.findDocumentAnchor(this.documentProgress.activeSentenceId, main)
				: null;
			const positionIsPending = positionalAnchor !== undefined && !this.isAnchorComplete(main, positionalAnchor);
			const hintedAnchorIsPending = hintedAnchor !== null && !this.isAnchorComplete(main, hintedAnchor);
			const anchor = positionIsPending
				? positionalAnchor
				: positionalAnchor
					? this.firstPendingAnchor(main, null)
					: hintedAnchorIsPending
						? hintedAnchor
						: this.firstPendingAnchor(main, null);
			if (anchor) this.startFocusedAttempt(anchor, this.pendingResumeChoice);
		}
		this.updateStats();
	}

	private finalise(explicit = false): Promise<void> {
		if (this.finaliseInFlight) return this.finaliseInFlight;
		if (!this.session || this.saved) return Promise.resolve();
		const run = this.performFinalise(explicit);
		this.finaliseInFlight = run;
		return run.finally(() => {
			if (this.finaliseInFlight === run) this.finaliseInFlight = null;
		});
	}

	private async performFinalise(explicit: boolean): Promise<void> {
		const session = this.session;
		if (!session || this.saved) return;

		if (this.activeCheckpoint) {
			if (!explicit) return;
			session.finish();
			const cpMeta = this.activeCheckpoint;
				const rawSummary = session.toSummary();
				const summary = rawSummary && this.focusedAttempt
					? this.projectDocumentSummary(rawSummary)
					: rawSummary;
			if (!summary) {
				await cpMeta.writer?.close(false);
				cpMeta.writer = null;
				this.releaseCheckpointOwnership();
				this.activeCheckpoint = null;
				return;
			}
			const attemptId = isLineSession(session) ? session.attemptId() : summary.sessionId;
			const frozen = (this.frozenFinalSummary ??= freezeCheckpointSummary(summary, attemptId));

			if (cpMeta.writer && isLineSession(session)) {
				const baseCp = this.checkpointForSession(session);
				const writer = cpMeta.writer;
				cpMeta.writer = null;
				try {
					if (baseCp) {
						writer.update({ ...baseCp, frozenSummary: frozen }, true);
						await writer.close(true);
					} else {
						await writer.close(false);
					}
				} catch (error) {
					console.error('[type-to-remember] could not persist frozen checkpoint', error);
				}
			}

			try {
				await this.services.log.append(frozen.summary);
			} catch (error) {
				console.error('[type-to-remember] could not save session', error);
				new Notice('Type to remember could not save this session.');
				this.saved = false;
				this.renderSaveStatus('Could not save this session. Retry to persist your completed summary.', true);
				return;
			}

			try {
				await cpMeta.store.clear(cpMeta.notePath, frozen.sessionId);
			} catch (error) {
				console.error('[type-to-remember] could not clear finalized checkpoint', error);
				new Notice('Session saved, but could not clean up checkpoint files.');
				this.saved = false;
				this.renderSaveStatus('Session saved, but checkpoint cleanup failed. Retry to clean up checkpoint state.', true);
				return;
			}

			this.saved = true;
			this.releaseCheckpointOwnership();
			this.activeCheckpoint = null;
			this.renderSaveStatus(
				frozen.summary.qualifies
					? 'Saved. This session counts towards your streak.'
					: 'Saved. Too short or too inaccurate to count towards your streak.',
				false,
			);
			return;
		}

		session.finish();
		this.saved = true;
		const rawSummary = session.toSummary();
		const summary = rawSummary && this.focusedAttempt
			? this.projectDocumentSummary(rawSummary)
			: rawSummary;
		if (!summary) return;
		try {
			await this.services.log.append(summary);
			this.renderSaveStatus(
				summary.qualifies
					? 'Saved. This session counts towards your streak.'
					: 'Saved. Too short or too inaccurate to count towards your streak.',
				false,
			);
		} catch (error) {
			console.error('[type-to-remember] could not save session', error);
			new Notice('Type to remember could not save this session.');
			this.saved = false;
			this.renderSaveStatus('Could not save this session.', false);
		}
	}

	private mainClockNow(): number {
		if (this.mainClockFrozenAt !== null) return this.mainClockFrozenAt;
		const now = this.services.deps.now();
		this.mainClockLastValue = now - this.mainClockExcludedMs;
		return this.mainClockLastValue;
	}

	private resumeMainClock(): void {
		if (this.mainClockFrozenAt === null) return;
		this.mainClockExcludedMs = this.services.deps.now() - this.mainClockFrozenAt;
		this.mainClockFrozenAt = null;
	}

	private startFocusedAttempt(anchor: InlineDocumentAnchor, restoringCheckpointChoice = false): void {
		if (this.pendingResumeChoice && !restoringCheckpointChoice) return;
		const current = this.session;
		const main = this.focusedAttempt?.main ?? (isLineSession(current) ? current : null);
		if (!main || this.resultsShown) return;
		if (isLineSession(current) && !restoringCheckpointChoice) this.captureDocumentProgress(current);
		if (this.isAnchorComplete(main, anchor)) return;
		const target = this.anchorBounds(main, anchor)[0];
		if (!target || !main.activatePosition(target.chunkIndex, target.startOffset)) return;
		this.documentProgress ??= { activeSentenceId: null, ranges: [] };
		this.documentProgress.activeSentenceId = anchor.id;
		const content: FocusedAttemptContent = {
			chunks: this.originalChunks,
			firstChunkIndex: 0,
			firstChunkIsPartial: false,
			startOffset: 0,
		};
		this.focusedAttempt = { main, content };
		this.session = main;
		this.saved = false;
		this.resultsShown = false;
		if (this.stage instanceof LineStage) {
			this.stage.prepareSentenceJump();
			this.stage.render();
		} else {
			this.stage?.destroy();
			this.stage = createStage('lines', this.stageHost);
			const stageEl = this.renderShell();
			this.stage.mount(stageEl);
			if (!this.stage.relayout(true)) this.stage.render();
		}
		this.updateStats();
	}

	private documentSurface(): readonly LineDocumentChunk[] | null {
		const main = this.focusedAttempt?.main ?? (isLineSession(this.session) ? this.session : null);
		if (!main) return null;
		const canonical = main.document();
		const statesByChunk = new Map<number, Array<LineDocumentLine['charStates'][number]>>();
		for (let chunkIndex = 0; chunkIndex < canonical.length; chunkIndex++) {
			const chunk = canonical[chunkIndex]?.chunk;
			if (chunk) statesByChunk.set(chunkIndex, Array.from(chunk.text, () => 'pending'));
		}
		for (let chunkIndex = 0; chunkIndex < this.originalChunks.length; chunkIndex++) {
			const chunk = this.originalChunks[chunkIndex];
			const states = statesByChunk.get(chunkIndex);
			if (!chunk || !states) continue;
			let offset = 0;
			let charIndex = 0;
			for (const expected of chunk.text) {
				const state = this.documentCharacterState(chunk, offset, expected);
				if (state !== null) states[charIndex] = state;
				offset += expected.length;
				charIndex++;
			}
		}
		const current = this.session;
		if (isLineSession(current)) {
			for (const item of current.document()) {
				const chunkIndex: number = (this.focusedAttempt?.content.firstChunkIndex ?? 0) + item.chunkIndex;
				const sourceChunk: Chunk | undefined = this.originalChunks[chunkIndex];
				const states = statesByChunk.get(chunkIndex);
				const starts = lineStartOffsets(item.chunk.text, item.lines);
				if (!sourceChunk || !states || !starts) continue;
				const baseOffset: number = this.focusedAttempt && item.chunkIndex === 0 ? this.focusedAttempt.content.startOffset : 0;
				for (let lineIndex = 0; lineIndex < item.lines.length; lineIndex++) {
					const line = item.lines[lineIndex];
					const lineStart = starts[lineIndex];
					if (!line || lineStart === undefined) continue;
					const expected = Array.from(line.text);
					const typedRanges = line.typedRanges?.length
						? line.typedRanges
						: line.typed !== '' ? [{ start: 0, text: line.typed }] : [];
					const match = isExactCodeChunk(sourceChunk)
						? { ...this.matchOptions, punctuationStrict: true }
						: this.matchOptions;
					for (const range of typedRanges) {
						const actualCharacters = Array.from(range.text);
						const rangeEnd = Math.max(range.start + actualCharacters.length, range.end ?? 0);
						for (let lineCharIndex = range.start; lineCharIndex < rangeEnd; lineCharIndex++) {
							const canonicalOffset = baseOffset + lineStart + utf16OffsetForCodePoints(line.text, lineCharIndex);
							const actual = actualCharacters[lineCharIndex - range.start];
						const originalIndex = Array.from(sourceChunk.text.slice(0, canonicalOffset)).length;
							if (originalIndex >= states.length) continue;
							if ((line.autoConsumedOffsets ?? []).includes(canonicalOffset) || actual === undefined) states[originalIndex] = 'pending';
							else states[originalIndex] = charsMatch(expected[lineCharIndex] ?? '', actual, match) ? 'correct' : 'wrong';
						}
					}
				}
			}
		}
		return canonical.map((item, chunkIndex) => {
			const states = statesByChunk.get(chunkIndex);
			const starts = lineStartOffsets(item.chunk.text, item.lines);
			if (!states || !starts) return item;
			return {
				...item,
				lines: item.lines.map((line, lineIndex) => {
					const lineStart = starts[lineIndex];
					if (lineStart === undefined) return line;
					const chunkStartCp = Array.from(item.chunk.text.slice(0, lineStart)).length;
					const charStates = Array.from(line.text, (_character, index) => states[chunkStartCp + index] ?? 'pending');
					return { ...line, charStates };
				}),
			};
		});
	}

	private documentCharacterState(
		chunk: Chunk,
		offset: number,
		expected: string,
	): LineDocumentLine['charStates'][number] | null {
		const ranges = this.documentProgress?.ranges ?? [];
		let range = undefined as (typeof ranges)[number] | undefined;
		for (let index = ranges.length - 1; index >= 0; index--) {
			const candidate = ranges[index];
			if (candidate?.chunkId === chunk.id && offset >= candidate.startOffset && offset < candidate.endOffset) {
				range = candidate;
				break;
			}
		}
		if (!range) return null;
		if ((range.autoConsumedOffsets ?? []).includes(offset)) return 'pending';
		const rangeIndex = Array.from(chunk.text.slice(range.startOffset, offset)).length;
		const actual = Array.from(range.typed)[rangeIndex];
		if (actual === undefined) return 'pending';
		const match = isExactCodeChunk(chunk) ? { ...this.matchOptions, punctuationStrict: true } : this.matchOptions;
		return charsMatch(expected, actual, match) ? 'correct' : 'wrong';
	}

	private activeCanonicalPosition(): { chunkIndex: number; offset: number } | null {
		const current = this.session;
		if (!isLineSession(current)) return null;
		const snapshot = current.snapshot();
		const item = current.document()[snapshot.chunkIndex];
		const line = item?.lines[snapshot.lineIndex];
		if (!item || !line) return null;
		const starts = lineStartOffsets(item.chunk.text, item.lines);
		const lineStart = starts?.[snapshot.lineIndex];
		if (lineStart === undefined) return null;
		return {
			chunkIndex: item.chunkIndex,
			offset: lineStart + utf16OffsetForCodePoints(line.text, line.cursor),
		};
	}

	private checkpointForSession(session: LineSession): AttemptCheckpoint | null {
		const cpMeta = this.activeCheckpoint;
		const notePath = cpMeta?.notePath ?? this.wholeNoteTarget() ?? session.snapshot().chunk?.notePath;
		if (!notePath) return null;
		const rawMarkdown = this.sourceByPath.get(notePath) ?? '';
		const settings = this.services.settings.get();
		const meta = {
			notePath,
			markdownFingerprint: cpMeta?.markdownFingerprint ?? fingerprintMarkdown(rawMarkdown),
			config: cpMeta?.config ?? {
				level: 1 as const,
				preset: settings.preset,
				extraction: toExtractOptions(settings),
				matching: this.matchOptions,
				pipelineKey: CHECKPOINT_PIPELINE_KEY,
			},
		};
		if (!this.pendingResumeChoice) this.captureDocumentProgress(session, meta);
		const checkpoint = session.toCheckpoint(meta);
		if (!checkpoint || !this.documentProgress) return checkpoint;
		const sessionCharacters = checkpoint.characters;
		checkpoint.documentProgress = {
			activeSentenceId: this.documentProgress.activeSentenceId,
			ranges: this.documentProgress.ranges.map((range) => ({ ...range })),
		};
		for (const entry of checkpoint.characters) this.documentMetrics.set(entry.chunkId, entry.metrics);
		checkpoint.characters = this.originalChunks.map((chunk) => {
			const ranges = this.documentProgress!.ranges
				.filter((range) => range.chunkId === chunk.id)
				.sort((a, b) => a.startOffset - b.startOffset);
			let coveredCodePoints = 0;
			let typed = '';
			let completed = false;
			const autoConsumedOffsets = new Set<number>();
			const sourceChunkIndex = this.originalChunks.findIndex((source) => source.id === chunk.id);
			const projectionIndex = sourceChunkIndex - (this.focusedAttempt?.content.firstChunkIndex ?? 0);
			const sessionEntry = sessionCharacters[projectionIndex];
			const projectionStart = this.focusedAttempt && projectionIndex === 0 ? this.focusedAttempt.content.startOffset : 0;
			const projectionStartCp = Array.from(chunk.text.slice(0, projectionStart)).length;
			const sessionTyped = Array.from(sessionEntry?.typed ?? '');
			for (const range of ranges) {
				const start = Array.from(chunk.text.slice(0, range.startOffset)).length;
				if (start > coveredCodePoints) {
					const gap = Array.from(chunk.text).slice(coveredCodePoints, start);
					const gapIsTypedWhitespace = gap.every((character, index) => {
						const canonicalIndex = coveredCodePoints + index;
						const sessionIndex = canonicalIndex - projectionStartCp;
						return /^\s$/u.test(character) && sessionIndex >= 0 && sessionTyped[sessionIndex] === character;
					});
					if (!gapIsTypedWhitespace) break;
					typed += gap.join('');
					coveredCodePoints = start;
				}
				const skip = Math.max(0, coveredCodePoints - start);
				const actual = Array.from(range.typed);
				if (skip < actual.length) {
					typed += actual.slice(skip).join('');
					for (const autoOffset of range.autoConsumedOffsets ?? []) {
						if (autoOffset >= range.startOffset && autoOffset < range.endOffset) autoConsumedOffsets.add(autoOffset);
					}
				}
				coveredCodePoints = Math.max(coveredCodePoints, start + actual.length);
				completed ||= range.completed && coveredCodePoints >= Array.from(chunk.text).length;
			}
			return {
				chunkId: chunk.id,
				text: chunk.text,
				typed,
				autoConsumedOffsets: [...autoConsumedOffsets].sort((a, b) => a - b),
				completed,
				metrics: this.documentMetrics.get(chunk.id),
			};
		});
		if (this.focusedAttempt) {
			const position = checkpoint.position;
			const index = Math.min(this.originalChunks.length - 1, this.focusedAttempt.content.firstChunkIndex + position.chunkIndex);
			const chunk = this.originalChunks[index];
			if (chunk) {
				checkpoint.position = {
					chunkIndex: index,
					chunkId: chunk.id,
					characterOffset: position.characterOffset + (position.chunkIndex === 0 ? this.focusedAttempt.content.startOffset : 0),
				};
			}
		}
		return checkpoint;
	}

	private captureDocumentProgress(
		session: LineSession,
		meta?: { notePath: string; markdownFingerprint: string; config: CheckpointConfig },
	): void {
		const cpMeta = this.activeCheckpoint;
		const notePath = meta?.notePath ?? cpMeta?.notePath ?? this.wholeNoteTarget() ?? session.snapshot().chunk?.notePath;
		if (!notePath) return;
		const settings = this.services.settings.get();
		const checkpoint = session.toCheckpoint(meta ?? {
			notePath,
			markdownFingerprint: cpMeta?.markdownFingerprint ?? fingerprintMarkdown(this.sourceByPath.get(notePath) ?? ''),
			config: cpMeta?.config ?? {
				level: 1,
				preset: settings.preset,
				extraction: toExtractOptions(settings),
				matching: this.matchOptions,
				pipelineKey: CHECKPOINT_PIPELINE_KEY,
			},
		});
		if (!checkpoint) return;
		const content = this.focusedAttempt?.content;
		const baseIndex = content?.firstChunkIndex ?? 0;
		this.documentProgress ??= { activeSentenceId: null, ranges: [] };
		const main = this.focusedAttempt?.main ?? session;
		const built = this.inlineDocument(main);
		if (built.status !== 'ready') {
			for (let index = 0; !this.focusedAttempt && index < checkpoint.characters.length; index++) {
				const entry = checkpoint.characters[index];
				const sourceChunk = this.originalChunks[baseIndex + index];
				if (!entry || !sourceChunk) continue;
				const startOffset = content && index === 0 ? content.startOffset : 0;
				this.upsertDocumentRange({
					rangeId: `${sourceChunk.id}:${startOffset}:${sourceChunk.text.length}`,
					chunkId: sourceChunk.id,
					startOffset,
					endOffset: sourceChunk.text.length,
					typed: entry.typed,
					autoConsumedOffsets: (entry.autoConsumedOffsets ?? []).map((offset) => offset + startOffset),
					completed: entry.completed,
				});
			}
			return;
		}
		for (const anchor of built.markers) {
			const boundsList = this.anchorBounds(main, anchor);
			const isActiveAnchor = this.focusedAttempt !== null && this.documentProgress.activeSentenceId === anchor.id;
			for (const [rangeIndex, bounds] of boundsList.entries()) {
				const sourceChunk = this.originalChunks[bounds.chunkIndex];
				if (!sourceChunk) continue;
				const lineRange = anchor.ranges[rangeIndex];
				const item = main.document()[bounds.chunkIndex];
				const line = lineRange ? item?.lines[lineRange.lineIndex] : undefined;
				const lineStart = item && lineRange ? lineStartOffsets(item.chunk.text, item.lines)?.[lineRange.lineIndex] : undefined;
				if (!line || lineStart === undefined) continue;
				const startCp = Array.from(sourceChunk.text.slice(lineStart, bounds.startOffset)).length;
				const endCp = Array.from(sourceChunk.text.slice(lineStart, bounds.endOffset)).length;
				const typedRanges = line.typedRanges?.length
					? line.typedRanges
					: line.typed !== '' ? [{ start: 0, text: line.typed, end: Array.from(line.typed).length }] : [];
				const liveRange = typedRanges.find((range) =>
					range.start <= startCp && Math.max(range.start + Array.from(range.text).length, range.end ?? 0) > startCp);
				const rangeTyped = liveRange
					? Array.from(liveRange.text).slice(startCp - liveRange.start, endCp - liveRange.start).join('')
					: '';
				const rangeId = `${sourceChunk.id}:${bounds.startOffset}:${bounds.endOffset}`;
				if (liveRange !== undefined) this.restoredUneditedRanges.delete(rangeId);
				const priorRange = [...this.documentProgress.ranges].reverse().find((range) => range.rangeId === rangeId);
				const autoConsumedOffsets = (line.autoConsumedOffsets ?? [])
					.filter((offset) => offset >= bounds.startOffset && offset < bounds.endOffset);
				const rangeEdited = liveRange !== undefined;
				const preserveUneditedRestore = !rangeEdited && this.restoredUneditedRanges.has(rangeId);
				const clearedPrior = !preserveUneditedRestore && priorRange !== undefined && priorRange.typed !== '' && rangeTyped === '';
				const isActiveRange = isActiveAnchor && !preserveUneditedRestore;
				const hasInput = isActiveRange || rangeEdited || clearedPrior ||
					rangeTyped !== '' && (!priorRange || priorRange.typed !== rangeTyped) ||
					!priorRange && (autoConsumedOffsets.length > 0 || line.status === 'completed');
				if (!hasInput) continue;
				const expected = Array.from(sourceChunk.text.slice(bounds.startOffset, bounds.endOffset));
				const typedChars = Array.from(rangeTyped);
				const autoConsumed = new Set(autoConsumedOffsets);
				const match = isExactCodeChunk(sourceChunk)
					? { ...this.matchOptions, punctuationStrict: true }
					: this.matchOptions;
				const completed = typedChars.length === expected.length && expected.every((character, index) => {
					const offset = bounds.startOffset + expected.slice(0, index).join('').length;
					return autoConsumed.has(offset) || !this.matchOptions.stopOnError ||
						charsMatch(character, typedChars[index] ?? '', match);
				});
				this.upsertDocumentRange({
					rangeId,
					chunkId: sourceChunk.id,
					startOffset: bounds.startOffset,
					endOffset: bounds.endOffset,
					typed: rangeTyped,
					autoConsumedOffsets,
					completed,
				});
			}
		}
		for (let chunkIndex = 0; chunkIndex < this.originalChunks.length; chunkIndex++) {
			if (built.markers.some((anchor) => anchor.ranges.some((range) => range.chunkIndex === chunkIndex))) continue;
			const projectionIndex = this.focusedAttempt ? chunkIndex - baseIndex : chunkIndex;
			const entry = checkpoint.characters[projectionIndex];
			const sourceChunk = this.originalChunks[chunkIndex];
			if (!entry || !sourceChunk || projectionIndex < 0 || (!entry.completed && entry.typed === '')) continue;
			const startOffset = this.focusedAttempt && projectionIndex === 0 ? this.focusedAttempt.content.startOffset : 0;
			this.upsertDocumentRange({
				rangeId: `${sourceChunk.id}:${startOffset}:${sourceChunk.text.length}`,
				chunkId: sourceChunk.id,
				startOffset,
				endOffset: sourceChunk.text.length,
				typed: entry.typed,
				autoConsumedOffsets: (entry.autoConsumedOffsets ?? []).map((offset) => offset + startOffset),
				completed: entry.completed,
			});
		}
	}

	private upsertDocumentRange(next: CheckpointDocumentRange): void {
		if (!this.documentProgress) return;
		const ranges: CheckpointDocumentRange[] = [];
		const chunk = this.originalChunks.find((item) => item.id === next.chunkId);
		for (const range of this.documentProgress.ranges) {
			if (range.chunkId !== next.chunkId || range.endOffset <= next.startOffset || range.startOffset >= next.endOffset) {
				if (range.rangeId !== next.rangeId) ranges.push(range);
				continue;
			}
			// Completed coverage outside the edited interval remains intact.
			if (!chunk) {
				ranges.push(range);
				continue;
			}

			const actual = Array.from(range.typed);
			const source = Array.from(chunk.text.slice(range.startOffset, range.endOffset));
			const typedCount = Math.min(actual.length, source.length);
			const leftEnd = Math.min(range.endOffset, next.startOffset);
			const leftCount = Math.min(typedCount, Array.from(chunk.text.slice(range.startOffset, leftEnd)).length);
			if (leftEnd > range.startOffset && leftCount > 0) {
				ranges.push({
					rangeId: `${range.chunkId}:${range.startOffset}:${leftEnd}`,
					chunkId: range.chunkId,
					startOffset: range.startOffset,
					endOffset: leftEnd,
					typed: actual.slice(0, leftCount).join(''),
					autoConsumedOffsets: (range.autoConsumedOffsets ?? []).filter((offset) => offset >= range.startOffset && offset < leftEnd),
					completed: range.completed,
				});
			}

			const rightStart = Math.max(range.startOffset, next.endOffset);
			const rightIndex = Array.from(chunk.text.slice(range.startOffset, rightStart)).length;
			if (range.endOffset > rightStart && typedCount > rightIndex) {
				ranges.push({
					rangeId: `${range.chunkId}:${rightStart}:${range.endOffset}`,
					chunkId: range.chunkId,
					startOffset: rightStart,
					endOffset: range.endOffset,
					typed: actual.slice(rightIndex, typedCount).join(''),
					autoConsumedOffsets: (range.autoConsumedOffsets ?? []).filter((offset) => offset >= rightStart && offset < range.endOffset),
					completed: range.completed,
				});
			}
		}
		ranges.push(next);
		this.documentProgress.ranges = ranges;
	}

	private anchorBounds(main: LineSession, anchor: InlineDocumentAnchor): Array<{ chunkIndex: number; startOffset: number; endOffset: number }> {
		const bounds: Array<{ chunkIndex: number; startOffset: number; endOffset: number }> = [];
		const document = main.document();
		for (const range of anchor.ranges) {
			const docChunk = document[range.chunkIndex];
			const chunk = this.originalChunks[range.chunkIndex];
			const line = docChunk?.lines[range.lineIndex];
			if (!docChunk || !chunk || !line || line.id !== range.lineId) return [];
			const lineStart = lineStartOffsets(chunk.text, docChunk.lines)?.[range.lineIndex];
			if (lineStart === undefined) return [];
			let startChar = range.lineCharStart;
			const lineChars = Array.from(line.text);
			while (!isExactCodeChunk(chunk) && startChar < range.lineCharEnd && /^\s$/u.test(lineChars[startChar] ?? '')) startChar++;
			const startOffset = lineStart + lineChars.slice(0, startChar).join('').length;
			const endOffset = lineStart + Array.from(line.text).slice(0, range.lineCharEnd).join('').length;
			if (endOffset <= startOffset) return [];
			bounds.push({ chunkIndex: range.chunkIndex, startOffset, endOffset });
		}
		return bounds.length === anchor.ranges.length ? bounds : [];
	}

	private isAnchorComplete(main: LineSession, anchor: InlineDocumentAnchor): boolean {
		const bounds = this.anchorBounds(main, anchor);
		if (bounds.length === 0) return false;
		const current = this.session;
		const currentIsRelevant = isLineSession(current) && (this.focusedAttempt?.main === main || current === main);
		const currentDocument = currentIsRelevant && isLineSession(current) ? current.document() : [];
		return bounds.every(({ chunkIndex, startOffset, endOffset }) => {
			const chunk = this.originalChunks[chunkIndex];
			if (!chunk) return false;
			const sourceSlice = chunk.text.slice(startOffset, endOffset);
			const sourceChars = Array.from(sourceSlice);
			for (let index = 0; index < sourceChars.length; index++) {
				const sourceOffset = startOffset + utf16OffsetForCodePoints(sourceSlice, index);
				const expected = sourceChars[index];
				const item = currentDocument[chunkIndex];
				const localOffset = sourceOffset;
				const starts = item ? lineStartOffsets(item.chunk.text, item.lines) : null;
				const lineIndex = starts?.findIndex((lineStart, candidateIndex) => {
					const line = item?.lines[candidateIndex];
					return line !== undefined && lineStart !== undefined &&
						localOffset >= lineStart && localOffset < lineStart + line.text.length;
				}) ?? -1;
				const line = item?.lines[lineIndex];
				const lineStart = starts?.[lineIndex];
				const lineCharIndex = line && lineStart !== undefined
					? Array.from(line.text.slice(0, localOffset - lineStart)).length
					: -1;
				const charOffset = lineStart !== undefined && line
					? lineStart + utf16OffsetForCodePoints(line.text, lineCharIndex)
					: -1;
				const autoConsumed = charOffset >= 0 && (line?.autoConsumedOffsets ?? []).includes(charOffset);
				const typedRanges = line?.typedRanges?.length
					? line.typedRanges
						: line?.typed ? [{ start: 0, end: Array.from(line.typed).length, text: line.typed }] : [];
					const editedRange = typedRanges.find((range) =>
						lineCharIndex >= range.start && lineCharIndex < Math.max(range.start + Array.from(range.text).length, range.end ?? 0));
					const liveActual = editedRange
						? Array.from(editedRange.text)[lineCharIndex - editedRange.start]
					: undefined;
					if (currentIsRelevant && line !== undefined && (line.status === 'completed' || editedRange !== undefined)) {
					if (!autoConsumed && editedRange !== undefined && liveActual === undefined) return false;
					const match = isExactCodeChunk(chunk)
						? { ...this.matchOptions, punctuationStrict: true }
						: this.matchOptions;
					if (autoConsumed || !this.matchOptions.stopOnError ||
						(editedRange !== undefined
							? charsMatch(expected ?? '', liveActual ?? '', match)
							: line.charStates[lineCharIndex] === 'correct')) continue;
					return false;
				}
				const coveringRanges = (this.documentProgress?.ranges ?? []).filter((range) =>
					range.chunkId === chunk.id && sourceOffset >= range.startOffset && sourceOffset < range.endOffset);
				const persistedRange = coveringRanges.at(-1);
				if (persistedRange) {
					const rangeIndex = Array.from(chunk.text.slice(persistedRange.startOffset, sourceOffset)).length;
					if (rangeIndex >= Array.from(persistedRange.typed).length) return false;
						const match = isExactCodeChunk(chunk)
							? { ...this.matchOptions, punctuationStrict: true }
							: this.matchOptions;
						if ((persistedRange.autoConsumedOffsets ?? []).includes(sourceOffset) || !this.matchOptions.stopOnError ||
							charsMatch(expected ?? '', Array.from(persistedRange.typed)[rangeIndex] ?? '', match)) continue;
					return false;
				}
				return false;
			}
			return true;
		});
	}

	private restoreProjection(
		checkpoint: AttemptCheckpoint,
		content: FocusedAttemptContent,
		keepActiveInput: boolean,
	): RestoredCheckpointState {
		const ranges = this.documentProgress?.ranges ?? [];
		const characters = content.chunks.map((chunk, index) => {
			const sourceChunk = this.originalChunks[content.firstChunkIndex + index];
			if (!sourceChunk) return { chunkId: chunk.id, text: chunk.text, typed: '', completed: false };
			const startOffset = index === 0 ? content.startOffset : 0;
			const startCodePoints = Array.from(sourceChunk.text.slice(0, startOffset)).length;
			const sourceChars = Array.from(sourceChunk.text);
			const typedChars: string[] = [];
			const autoConsumedOffsets: number[] = [];
			let sourceOffset = startOffset;
			let allCharactersAccepted = true;
			for (let sourceIndex = startCodePoints; sourceIndex < sourceChars.length; sourceIndex++) {
				const coveringRanges = ranges.filter((item) => item.chunkId === sourceChunk.id &&
					item.startOffset <= sourceOffset && sourceOffset < item.endOffset);
				const range = [...coveringRanges].reverse().find((item) => item.completed) ?? coveringRanges.at(-1);
				if (!range) {
					allCharactersAccepted = false;
					break;
				}
				const rangeIndex = Array.from(sourceChunk.text.slice(range.startOffset, sourceOffset)).length;
				const actual = Array.from(range.typed)[rangeIndex];
				if (actual === undefined) {
					allCharactersAccepted = false;
					break;
				}
				typedChars.push(actual);
				const autoConsumed = (range.autoConsumedOffsets ?? []).includes(sourceOffset);
				if (autoConsumed) autoConsumedOffsets.push(sourceOffset - startOffset);
				if (!autoConsumed && this.matchOptions.stopOnError &&
					!charsMatch(sourceChars[sourceIndex] ?? '', actual, this.matchOptions)) allCharactersAccepted = false;
				sourceOffset += (sourceChars[sourceIndex] ?? '').length;
			}
			let typed = typedChars.join('');
			let completed = startCodePoints === 0 && typedChars.length === sourceChars.length && allCharactersAccepted;
			if (index === 0 && !keepActiveInput) {
				typed = '';
				autoConsumedOffsets.length = 0;
				completed = false;
			}
			const metrics = checkpoint.characters.find((entry) => entry.chunkId === sourceChunk.id)?.metrics;
			return { chunkId: chunk.id, text: chunk.text, typed, autoConsumedOffsets, completed, ...(metrics ? { metrics } : {}) };
		});
		const activeIndex = Math.max(0, characters.findIndex((entry) => !entry.completed));
		const active = content.chunks[activeIndex];
		const activeEntry = characters[activeIndex];
		const projectionCheckpoint: AttemptCheckpoint = {
			...checkpoint,
			position: {
				chunkIndex: activeIndex,
				chunkId: active?.id ?? null,
				characterOffset: active && activeEntry ? Array.from(active.text).slice(0, Array.from(activeEntry.typed).length).join('').length : 0,
			},
			characters,
			documentProgress: this.documentProgress ?? checkpoint.documentProgress,
		};
		return restoreCheckpointState(projectionCheckpoint);
	}

	private inlineDocument(session: LineSession): ReturnType<typeof buildInlineDocument> {
		const layout = session.documentLayoutVersion();
		const cached = this.inlineDocuments.get(session);
		if (cached?.layout === layout) return cached.document;
		const document = buildInlineDocument(session.document(), this.sourceByPath);
		this.inlineDocuments.set(session, { layout, document });
		return document;
	}

	private findDocumentAnchor(id: string, session: LineSession): InlineDocumentAnchor | null {
		const built = this.inlineDocument(session);
		return built.status === 'ready' ? built.markers.find((anchor) => anchor.id === id) ?? null : null;
	}

	private restartActiveChunk(): void {
		const session = this.session;
		if (!session) return;
		const snap = session.snapshot();
		const chunkIndex = this.focusedAttempt ? this.focusedAttempt.content.firstChunkIndex + snap.chunkIndex : snap.chunkIndex;
		const original = this.originalChunks[chunkIndex];
		if (original && this.documentProgress) {
			this.documentProgress.ranges = this.documentProgress.ranges.filter((range) => range.chunkId !== original.id);
		}
		if (original) this.documentMetrics.delete(original.id);
		session.restartChunk();
		this.scheduleCheckpointSave(true);
		this.stage?.render();
		this.updateStats();
	}

	private firstPendingAnchor(main: LineSession, afterAnchorId = this.documentProgress?.activeSentenceId): InlineDocumentAnchor | null {
		const built = this.inlineDocument(main);
		if (built.status !== 'ready') return this.firstPendingCanonicalAnchor(main);
		const anchors = [...built.markers].sort((a, b) => {
			const ar = a.ranges[0];
			const br = b.ranges[0];
			return (ar?.chunkIndex ?? 0) - (br?.chunkIndex ?? 0) ||
				(ar?.lineIndex ?? 0) - (br?.lineIndex ?? 0) ||
				(ar?.lineCharStart ?? 0) - (br?.lineCharStart ?? 0);
		});
		const activeIndex = anchors.findIndex((anchor) => anchor.id === afterAnchorId);
		for (let offset = 1; offset <= anchors.length; offset++) {
			const index = activeIndex < 0 ? offset - 1 : (activeIndex + offset) % anchors.length;
			const anchor = anchors[index];
			if (!anchor) continue;
			if (this.anchorBounds(main, anchor).length && !this.isAnchorComplete(main, anchor)) return anchor;
		}
		return this.firstPendingCanonicalAnchor(main);
	}

	private firstPendingCanonicalAnchor(main: LineSession): InlineFallbackAnchor | null {
		for (let chunkIndex = 0; chunkIndex < this.originalChunks.length; chunkIndex++) {
			const chunk = this.originalChunks[chunkIndex];
			const item = main.document()[chunkIndex];
			if (!chunk || !item || item.chunk.id !== chunk.id) continue;
			const ranges = (this.documentProgress?.ranges ?? [])
				.filter((range) => range.chunkId === chunk.id)
				.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
			let covered = 0;
			for (const range of ranges) {
				const start = Array.from(chunk.text.slice(0, range.startOffset)).length;
				if (start > covered) break;
				covered = Math.max(covered, range.completed
					? Array.from(chunk.text.slice(0, range.endOffset)).length
					: start + Array.from(range.typed).length);
			}
			const codePoints = Array.from(chunk.text);
			if (covered >= codePoints.length) continue;
			const utf16Offset = utf16OffsetForCodePoints(chunk.text, covered);
			const starts = lineStartOffsets(item.chunk.text, item.lines);
			if (!starts) continue;
			let lineIndex = starts.findIndex((start, index) => {
				const line = item.lines[index];
					return line !== undefined && start !== undefined && utf16Offset < start + line.text.length;
			});
			if (lineIndex < 0) lineIndex = item.lines.findIndex((line, index) => (starts[index] ?? -1) >= utf16Offset);
			const line = item.lines[lineIndex];
			const lineStart = starts[lineIndex];
			if (!line || lineStart === undefined) continue;
			const lineCharStart = Math.max(0, Array.from(line.text.slice(0, Math.max(0, utf16Offset - lineStart))).length);
			const lineLength = Array.from(line.text).length;
			if (lineCharStart >= lineLength) continue;
			const range = {
				lineId: line.id,
				chunkIndex,
				lineIndex,
				segmentKey: `canonical:${chunk.id}:${utf16Offset}`,
				lineCharStart,
				lineCharEnd: lineLength,
				segmentCharStart: lineCharStart,
				segmentCharEnd: lineLength,
			};
			return {
				kind: 'piece',
				id: `canonical:${chunk.id}:${utf16Offset}`,
				notePath: chunk.notePath,
				blockKey: `canonical:${chunk.id}`,
				blockKind: 'fallback',
				pieceId: `canonical:${chunk.id}`,
				extractionOrder: chunkIndex,
				sentenceIndex: 0,
				text: codePoints.slice(covered).join(''),
				localStart: utf16Offset,
				localEnd: chunk.text.length,
				ranges: [range],
			};
		}
		return null;
	}

	private navigateSentence(direction: -1 | 1): void {
		if (this.pendingResumeChoice) return;
		const current = this.session;
		if (!isLineSession(current)) return;
		const main = this.focusedAttempt?.main ?? current;
		const built = this.inlineDocument(main);
		let position = this.activeCanonicalPosition();
		if (!position) {
			const snap = current.snapshot();
			const item = current.document()[snap.chunkIndex];
			const line = item?.lines[snap.lineIndex];
			const start = item ? lineStartOffsets(item.chunk.text, item.lines)?.[snap.lineIndex] : undefined;
			if (item && line && start !== undefined) {
				position = {
					chunkIndex: snap.chunkIndex,
					offset: start + utf16OffsetForCodePoints(line.text, line.cursor),
				};
			}
		}
		if (!position) return;
		const currentChunkIndex = position.chunkIndex;
		const currentOffset = position.offset;
		if (built.status !== 'ready') {
			const fallback = this.firstPendingCanonicalAnchor(main);
			if (fallback) {
				const start = this.anchorBounds(main, fallback)[0];
				if (start && (start.chunkIndex > currentChunkIndex || start.chunkIndex === currentChunkIndex && start.startOffset * direction > currentOffset * direction)) {
					this.startFocusedAttempt(fallback);
				}
			}
			return;
		}
		const anchors = [...built.markers].map((anchor) => ({
			anchor,
			start: this.anchorBounds(main, anchor)[0],
			bounds: this.anchorBounds(main, anchor),
		})).filter((item): item is { anchor: InlineDocumentAnchor; start: { chunkIndex: number; startOffset: number; endOffset: number }; bounds: Array<{ chunkIndex: number; startOffset: number; endOffset: number }> } => item.start !== undefined)
			.sort((a, b) => a.start.chunkIndex - b.start.chunkIndex || a.start.startOffset - b.start.startOffset);
		const eligible = anchors.filter(({ anchor }) => !this.isAnchorComplete(main, anchor));
		const currentAnchorIndex = anchors.findIndex(({ bounds }) => bounds.some((bound) =>
			bound.chunkIndex === currentChunkIndex && currentOffset >= bound.startOffset && currentOffset <= bound.endOffset));
		const target = direction > 0
			? eligible.find(({ anchor, start }) => currentAnchorIndex >= 0
				? anchors.findIndex((item) => item.anchor.id === anchor.id) > currentAnchorIndex
				: start.chunkIndex > currentChunkIndex || start.chunkIndex === currentChunkIndex && start.startOffset > currentOffset)
			: [...eligible].reverse().find(({ anchor, start }) => currentAnchorIndex >= 0
				? anchors.findIndex((item) => item.anchor.id === anchor.id) < currentAnchorIndex
				: start.chunkIndex < currentChunkIndex || start.chunkIndex === currentChunkIndex && start.startOffset < currentOffset);
		if (target) {
			this.startFocusedAttempt(target.anchor);
			return;
		}
		const fallback = this.firstPendingCanonicalAnchor(main);
		const fallbackStart = fallback ? this.anchorBounds(main, fallback)[0] : undefined;
		if (fallback && fallbackStart &&
			(fallbackStart.chunkIndex > currentChunkIndex || fallbackStart.chunkIndex === currentChunkIndex && fallbackStart.startOffset * direction > currentOffset * direction)) {
			this.startFocusedAttempt(fallback);
		}
	}

	private skipCompletedSentenceAtCaret(session: LineSession): boolean {
		const main = this.focusedAttempt?.main;
		const position = this.activeCanonicalPosition();
		if (!main || !position) return false;
		const built = this.inlineDocument(main);
		if (built.status !== 'ready') return false;
		const anchors = [...built.markers].map((anchor) => ({ anchor, bounds: this.anchorBounds(main, anchor) }))
			.filter((item) => item.bounds.length > 0)
			.sort((a, b) => {
				const aa = a.bounds[0]!;
				const bb = b.bounds[0]!;
				return aa.chunkIndex - bb.chunkIndex || aa.startOffset - bb.startOffset;
			});
		const active = anchors.find(({ anchor }) => anchor.id === this.documentProgress?.activeSentenceId);
		const activeEnd = active?.bounds.at(-1);
		if (activeEnd && (position.chunkIndex < activeEnd.chunkIndex ||
			position.chunkIndex === activeEnd.chunkIndex && position.offset < activeEnd.endOffset)) return false;
		const atCaret = anchors.find(({ bounds }) => bounds.some((bound) =>
			bound.chunkIndex === position.chunkIndex && position.offset >= bound.startOffset && position.offset <= bound.endOffset));
		const next = atCaret ?? anchors.find(({ bounds }) => {
			const start = bounds[0]!;
			return start.chunkIndex > position.chunkIndex ||
				start.chunkIndex === position.chunkIndex && start.startOffset >= position.offset;
		});
		if (!next || !this.isAnchorComplete(main, next.anchor)) return false;
		this.captureDocumentProgress(session);
		const pending = this.firstPendingAnchor(main, next.anchor.id);
		if (!pending) return false;
		this.startFocusedAttempt(pending);
		return true;
	}

	private documentIsFullyPractised(): boolean {
		const current = this.session;
		if (!isLineSession(current)) return false;
		const main = this.focusedAttempt?.main ?? current;
		const built = this.inlineDocument(main);
		if (built.status !== 'ready') return this.originalChunks.every((chunk) => this.isChunkProgressComplete(chunk));
		return this.originalChunks.every((chunk, chunkIndex) => {
				const requiredAnchors = built.markers.filter((anchor) =>
					anchor.ranges.some((range) => range.chunkIndex === chunkIndex));
				if (requiredAnchors.length === 0) return this.isChunkProgressComplete(chunk);
			return requiredAnchors.every((anchor) => this.isAnchorComplete(main, anchor));
		});
	}

	private isChunkProgressComplete(chunk: Chunk): boolean {
		const ranges = (this.documentProgress?.ranges ?? []).filter((item) => item.chunkId === chunk.id).sort((a, b) => a.startOffset - b.startOffset);
		let covered = 0;
		for (const range of ranges) {
			if (!range.completed) continue;
			const start = Array.from(chunk.text.slice(0, range.startOffset)).length;
			if (start > covered) break;
			covered = Math.max(covered, Array.from(chunk.text.slice(0, range.endOffset)).length);
		}
		return covered >= Array.from(chunk.text).length;
	}

	private projectDocumentSummary(summary: SessionSummary): SessionSummary {
		return {
			...summary,
			chunks: summary.chunks.map((result) => {
				const chunk = this.originalChunks.find((item) => item.id === result.chunkId);
				if (!chunk || !this.isChunkProgressComplete(chunk)) return { ...result, completed: false, recallScore: null };
				return { ...result, completed: true };
			}),
		};
	}

	// ---- events ------------------------------------------------------------------------------

	private onInput(ev: Event): void {
		const session = this.session;
		const stage = this.stage;
		const target = ev.target;
		if (!session || !stage || !(target instanceof HTMLInputElement) || !stage.ownsInput(target)) return;
		if (this.composing || (ev as InputEvent).isComposing) return;
		this.acceptInput(target, target.value);
	}

	private markActiveSentenceEdited(session: LineSession): void {
		const activeId = this.documentProgress?.activeSentenceId;
		if (!activeId) return;
		const main = this.focusedAttempt?.main ?? session;
		const anchor = this.findDocumentAnchor(activeId, main);
		if (!anchor) return;
		for (const bound of this.anchorBounds(main, anchor)) {
			const chunk = this.originalChunks[bound.chunkIndex];
			if (chunk) this.restoredUneditedRanges.delete(`${chunk.id}:${bound.startOffset}:${bound.endOffset}`);
		}
	}

	private acceptInput(target: HTMLInputElement, value: string): void {
		const session = this.session;
		const stage = this.stage;
		if (!session || !stage || !stage.ownsInput(target) || this.composing || this.pendingResumeChoice || session.snapshot().phase === 'paused') return;
		// A separator left after an automatic jump belongs between sentences, not to the new sentence.
		if (this.focusedAttempt && isLineSession(session) && /^[\s.,!?;:]*$/u.test(value)) {
			const activeId = this.documentProgress?.activeSentenceId;
			const anchor = activeId ? this.findDocumentAnchor(activeId, this.focusedAttempt.main) : null;
			const first = anchor ? this.anchorBounds(this.focusedAttempt.main, anchor)[0] : undefined;
			const position = this.activeCanonicalPosition();
			if (first && position?.chunkIndex === first.chunkIndex && position.offset === first.startOffset) {
				target.value = '';
				return;
			}
		}
		this.resumeMainClock();
		if (isLineSession(session)) this.markActiveSentenceEdited(session);
		const before = session.snapshot();
		stage.typed(value);
		const snap = session.snapshot();
		if (snap.phase !== 'finished' && isLineSession(session) && this.focusedAttempt && this.skipCompletedSentenceAtCaret(session)) {
			this.scheduleCheckpointSave(true);
			this.updateStats();
			return;
		}
		if (snap.phase === 'finished' || (this.preset.kind === 'none' && isLineSession(session) && this.focusedAttempt && this.documentIsFullyPractised())) {
			this.handleFinishedSession(session);
			return;
		}
		if (snap.phase === 'typing' && before.phase !== 'typing') this.bar?.collapse();
		const boundary =
			snap.chunksDone > before.chunksDone ||
			('lineIndex' in snap && 'lineIndex' in before && snap.lineIndex !== before.lineIndex);
		this.scheduleCheckpointSave(boundary);
		this.updateStats();
	}

	private handleFinishedSession(session: TypingSession): void {
		if (isLineSession(session) && this.focusedAttempt) {
			this.captureDocumentProgress(session);
			if (this.preset.kind === 'none' && !this.documentIsFullyPractised()) {
				const pending = this.firstPendingAnchor(this.focusedAttempt?.main ?? session);
				if (pending) this.startFocusedAttempt(pending);
				return;
			}
		}
		this.showResults();
	}

	private onKeydown(ev: KeyboardEvent): void {
		const session = this.session;
		if (!session) return;
		if (!this.stage?.ownsInput(ev.target) && !(ev.target instanceof HTMLButtonElement)) return;
		if (ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
		const snap = session.snapshot();
		if (snap.phase === 'finished') return;

		if (ev.key === 'Escape') {
			ev.preventDefault();
			ev.stopPropagation();
			if (this.confirmStartOver) {
				this.confirmStartOver = false;
				this.renderOverlay(snap);
				return;
			}
			if (snap.phase === 'paused' && this.pendingResumeChoice) return;
			if (snap.phase === 'paused') {
				this.pendingResumeChoice = false;
				session.resume();
				if (session.snapshot().phase === 'typing') this.bar?.collapse();
			} else {
				session.pause();
				this.saveCheckpointNow();
			}
			this.stage?.render();
			this.updateStats();
		} else if (ev.key === 'Tab' && this.stage?.ownsInput(ev.target) && snap.phase === 'typing' && isLineSession(session)) {
			ev.preventDefault();
			ev.stopPropagation();
			this.navigateSentence(ev.shiftKey ? -1 : 1);
		} else if (ev.key === 'Enter' && this.stage?.ownsInput(ev.target) && isLineSession(session) && isExactCodeChunk(snap.chunk)) {
			ev.preventDefault();
			ev.stopPropagation();
			if (session.enter()) {
				this.scheduleCheckpointSave(true);
				this.stage.render();
				this.updateStats();
			}
		} else if (ev.key === 'Backspace' && this.stage?.ownsInput(ev.target) && this.stage.handleBackspaceAtStart?.()) {
			ev.preventDefault();
			ev.stopPropagation();
			if (isLineSession(session)) this.markActiveSentenceEdited(session);
			this.scheduleCheckpointSave(true);
			this.updateStats();
		}
	}

	private onTick(): void {
		const session = this.session;
		if (!session) return;
			this.resumeMainClock();
		// The timer only counts time you can see: a hidden tab or window pauses a running session.
		if (session.snapshot().phase === 'typing' && (document.hidden || !this.contentEl.isShown())) {
			session.pause();
			this.saveCheckpointNow();
			this.stage?.render();
		}
		session.tick();
		if (session.snapshot().phase === 'finished') this.handleFinishedSession(session);
		else {
			this.updateStats();
			this.stage?.tick();
		}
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

	/** Builds the stats row, checkpoint banner/limit, a place for the stage, the pause overlay and the footer. Returns the stage's place. */
	private renderShell(): HTMLElement {
		const body = this.body;
		if (!body) throw new Error('The practice view has no body yet.');
		body.empty();
		this.checkpointBannerHost = body.createDiv({ cls: 'ttr-checkpoint-host' });
		this.renderCheckpointBanner();
		const stats = body.createDiv({ cls: 'ttr-stats' });
		this.timeEl = stats.createSpan({ cls: 'ttr-stat' });
		this.wpmEl = stats.createSpan({ cls: 'ttr-stat' });
		this.accEl = stats.createSpan({ cls: 'ttr-stat' });
		this.progressEl = stats.createSpan({ cls: 'ttr-stat ttr-stat-progress' });
		const stageEl = body.createDiv({ cls: 'ttr-stage' });
		this.overlayEl = body.createDiv({ cls: 'ttr-overlay ttr-hidden' });
		const limitReason = this.durableResumeLimitReason(this.services.settings.get());
		if (limitReason) {
			body.createDiv({ cls: 'ttr-checkpoint-limit', text: limitReason, attr: { role: 'status' } });
		}
		const foot = body.createDiv({ cls: 'ttr-foot' });
		foot.createSpan({ text: 'Esc pauses. Tab moves to the next unfinished sentence; Shift+Tab moves to the previous.' });
		this.restartChunkButton = foot.createEl('button', {
			cls: 'ttr-restart-chunk ttr-hidden',
			text: 'Restart chunk',
			attr: { type: 'button', 'aria-label': 'Restart chunk' },
		});
		this.restartChunkButton.addEventListener('click', () => {
			if (!this.session || !isLineSession(this.session)) return;
			this.restartActiveChunk();
		});
		return stageEl;
	}

	private renderCheckpointBanner(): void {
		const host = this.checkpointBannerHost;
		if (!host) return;
		host.empty();
		const msg = this.checkpointBannerMessage;
		const frozenPending = this.pendingFrozenFinalization;
		const incompatible = this.pendingIncompatible;
		if (!msg && !frozenPending && !incompatible) {
			host.addClass('ttr-hidden');
			return;
		}
		host.removeClass('ttr-hidden');
		const cls = msg?.kind === 'warning' ? 'ttr-checkpoint-banner ttr-checkpoint-warning' : 'ttr-checkpoint-banner';
		const banner = host.createDiv({
			cls,
			attr: { role: msg?.kind === 'warning' ? 'alert' : 'status' },
		});
		if (msg) banner.createSpan({ text: msg.text });
		if (frozenPending) {
			const actions = banner.createDiv({ cls: 'ttr-actions' });
			const retryBtn = actions.createEl('button', { text: 'Retry save', cls: 'mod-cta' });
			retryBtn.addEventListener('click', () => {
				retryBtn.disabled = true;
				void (async () => {
					const settled = await this.retryFrozenFinalization(
						frozenPending.store,
						frozenPending.notePath,
						frozenPending.attemptId,
						frozenPending.frozen,
					);
					if (settled) {
						this.pendingFrozenFinalization = null;
						this.checkpointBannerMessage = null;
						if (this.activeCheckpoint && !this.activeCheckpoint.writer) {
							this.activeCheckpoint.writer = this.createWriter(frozenPending.store);
							this.scheduleCheckpointSave(true);
						}
						this.renderCheckpointBanner();
					} else {
						retryBtn.disabled = false;
					}
				})();
			});
		} else if (incompatible) {
			const actions = banner.createDiv({ cls: 'ttr-actions' });
			if (!incompatible.confirmDiscard) {
				actions.createEl('button', { text: 'Replace checkpoint' }).addEventListener('click', () => {
					incompatible.confirmDiscard = true;
					this.renderCheckpointBanner();
				});
			} else {
				banner.createSpan({ cls: 'ttr-checkpoint-confirm-note', text: 'Discard the incompatible saved checkpoint and save progress for this attempt?' });
				const confirmBtn = actions.createEl('button', { text: 'Confirm discard', cls: 'mod-warning' });
				confirmBtn.addEventListener('click', () => {
					confirmBtn.disabled = true;
					void (async () => {
						try {
							await incompatible.store.discard(incompatible.notePath, incompatible.attemptId);
							this.pendingIncompatible = null;
							this.checkpointBannerMessage = null;
							if (this.activeCheckpoint && !this.activeCheckpoint.writer) {
								this.activeCheckpoint.writer = this.createWriter(incompatible.store);
								this.scheduleCheckpointSave(true);
							}
							this.renderCheckpointBanner();
						} catch (error) {
							console.error('[type-to-remember] could not discard incompatible checkpoint', error);
							incompatible.confirmDiscard = false;
							this.checkpointBannerMessage = {
								kind: 'warning',
								text: 'Could not discard the old checkpoint due to a storage error. Fresh practice remains available.',
							};
							this.renderCheckpointBanner();
						}
					})();
				});
				actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => {
					incompatible.confirmDiscard = false;
					this.renderCheckpointBanner();
				});
			}
		}
	}

	private renderSaveStatus(message: string | null, retryable: boolean): void {
		const host = this.saveStatusHost;
		if (!host || !host.isConnected) return;
		host.empty();
		if (!message) return;
		if (!retryable) {
			host.createEl('p', { cls: 'ttr-note', text: message });
			return;
		}
		const box = host.createDiv({ cls: 'ttr-checkpoint-banner ttr-checkpoint-warning', attr: { role: 'alert' } });
		box.createSpan({ text: message });
		const actions = box.createDiv({ cls: 'ttr-actions' });
		const retry = actions.createEl('button', { text: 'Retry save', cls: 'mod-cta' });
		retry.addEventListener('click', () => {
			retry.disabled = true;
			void this.finalise(true);
		});
	}

	/** Where a chunk comes from: the note (a link to it) and its folder, then the section. Shown in sessions over several notes, or under a heading. */
	private renderChunkOrigin(host: HTMLElement, chunk: Chunk): void {
		const several = this.coversSeveralNotes();
		if (!several && chunk.headingPath.length === 0) return;
		const where = host.createDiv({ cls: 'ttr-path' });
		if (several) {
			this.renderNoteLink(where, chunk.notePath);
			if (chunk.headingPath.length > 0) where.createSpan({ cls: 'ttr-path-sep', text: '\u203a' });
		}
		if (chunk.headingPath.length > 0) where.createSpan({ text: chunk.headingPath.join(' > ') });
	}

	private renderOverlay(snap: TypingSnapshot): void {
		const overlay = this.overlayEl;
		if (!overlay) return;
		overlay.empty();
		overlay.toggleClass('ttr-hidden', snap.phase !== 'paused');
		if (snap.phase !== 'paused') return;
		if (this.confirmStartOver && this.activeCheckpoint) {
			overlay.createEl('p', { text: 'Discard saved checkpoint and start over?' });
			const actions = overlay.createDiv({ cls: 'ttr-actions' });
			actions.createEl('button', { text: 'Confirm discard', cls: 'mod-warning' }).addEventListener('click', () => {
				void this.confirmStartOverAction();
			});
			actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => {
				this.confirmStartOver = false;
				this.renderOverlay(snap);
			});
			return;
		}
		overlay.createEl('p', {
			text: this.pendingResumeChoice
				? `Saved progress found (${count(snap.chunksDone, 'chunk')} done · ${formatTime(snap.activeSeconds)}). Resume or start over?`
				: 'Paused. The timer is stopped.',
		});
		const actions = overlay.createDiv({ cls: 'ttr-actions' });
		actions.createEl('button', { text: 'Resume', cls: 'mod-cta' }).addEventListener('click', () => {
			this.pendingResumeChoice = false;
			this.confirmStartOver = false;
			this.session?.resume();
			if (this.session?.snapshot().phase === 'typing') this.bar?.collapse();
			this.stage?.render();
			this.updateStats();
		});
		if (this.activeCheckpoint) {
			actions.createEl('button', { text: 'Start over' }).addEventListener('click', () => {
				this.confirmStartOver = true;
				this.renderOverlay(snap);
			});
		}
		actions.createEl('button', { text: 'Finish session' }).addEventListener('click', () => {
			this.pendingResumeChoice = false;
			this.confirmStartOver = false;
			this.session?.finish();
			this.showResults(true);
		});
	}

	private async confirmStartOverAction(): Promise<void> {
		const cpMeta = this.activeCheckpoint;
		const session = this.session;
		if (!cpMeta) return;
		await cpMeta.writer?.close(false);
		cpMeta.writer = null;
		const attemptId = isLineSession(session) ? session.attemptId() : undefined;
		let discardError: unknown = null;
		try {
			await cpMeta.store.discard(cpMeta.notePath, attemptId);
		} catch (error) {
			discardError = error;
			console.error('[type-to-remember] could not discard checkpoint', error);
		}
		this.releaseCheckpointOwnership();
		this.activeCheckpoint = null;
		this.pendingResumeChoice = false;
		this.confirmStartOver = false;
		this.skipCheckpointLoadOnce = true;
		await this.start();
		if (discardError) {
			this.checkpointBannerMessage = {
				kind: 'warning',
				text: 'Could not discard the previous checkpoint due to a storage error. A fresh attempt is ready without overwriting it.',
			};
			const freshCp = this.activeCheckpoint as ActiveCheckpointSession | null;
			if (freshCp) {
				await freshCp.writer?.close(false);
				freshCp.writer = null;
			}
			this.renderCheckpointBanner();
		}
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
		this.restartChunkButton?.toggleClass('ttr-hidden', !isLineSession(session) || snap.phase === 'finished');
		this.stage?.syncIfStale();
	}

	private showResults(force = false): void {
		const session = this.session;
		const body = this.body;
		if (!session || !body || this.resultsShown) return;
		if (isLineSession(session) && this.focusedAttempt) {
			this.captureDocumentProgress(session);
			if (!force && this.preset.kind === 'none' && !this.documentIsFullyPractised()) {
				const pending = this.firstPendingAnchor(this.focusedAttempt?.main ?? session);
				if (pending) this.startFocusedAttempt(pending);
				return;
			}
		}
		this.resultsShown = true;
		this.reviewOpen = false;
		session.finish();
		const snap = session.snapshot();
		const rawSummary = session.toSummary();
		const summary = rawSummary && this.focusedAttempt
			? this.projectDocumentSummary(rawSummary)
			: rawSummary;
		this.bar?.expand();
		this.refreshBar();

		this.column?.removeClass('ttr-fit');
		body.empty();
		const results = body.createDiv({ cls: 'ttr-results' });
		results.createEl('h2', { text: 'Session complete' });
		if (!summary) {
			results.createEl('p', { text: 'Nothing was typed, so nothing was saved.' });
			this.saveStatusHost = results.createDiv({ cls: 'ttr-save-status' });
		} else {
			this.renderSummary(results, summary, snap);
			this.saveStatusHost = results.createDiv({ cls: 'ttr-save-status' });
		}
		void this.finalise(true);
		const actions = results.createDiv({ cls: 'ttr-actions' });
		const another = this.selection?.source === 'random' ? this.services.anotherRandom : undefined;
		if (another) actions.createEl('button', { text: 'Another one', cls: 'mod-cta' }).addEventListener('click', () => another());
		actions.createEl('button', { text: 'Practise again', cls: another ? '' : 'mod-cta' }).addEventListener('click', () => {
			void this.start();
		});
		const canReview = this.canReviewInlineCopy(session, summary);
		actions.createEl('button', { text: 'Close' }).addEventListener('click', () => this.leaf.detach());
		if (canReview) this.attachInlineReview(results, actions, session);
		if (summary) void this.offerLevelSuggestion(results, summary);
	}

	private canReviewInlineCopy(session: TypingSession, summary: SessionSummary | null): session is LineSession {
		return summary !== null
			&& isLineSession(session)
			&& this.level === 1
			&& this.inlineFallbackReason === null
			&& session.document().some((chunk) => chunk.lines.length > 0);
	}

	private attachInlineReview(results: HTMLElement, actions: HTMLElement, session: LineSession): void {
		const reviewHost = results.createDiv({ cls: 'ttr-weak ttr-hidden' });
		const toggle = actions.createEl('button', {
			text: 'Review document',
			attr: { type: 'button', 'aria-expanded': 'false' },
		});
		let rendered = false;
		toggle.addEventListener('click', () => {
			this.reviewOpen = !this.reviewOpen;
			if (this.reviewOpen && !rendered) {
				this.reviewComponent?.unload();
				this.reviewComponent = new Component();
				this.reviewComponent.load();
				const renderer = this.stage instanceof LineStage ? this.stage : new LineStage(this.stageHost);
				renderer.renderInlineReview(reviewHost, session.document(), this.reviewComponent);
				rendered = true;
			}
			reviewHost.toggleClass('ttr-hidden', !this.reviewOpen);
			toggle.setText(this.reviewOpen ? 'Hide review' : 'Review document');
			toggle.setAttribute('aria-expanded', String(this.reviewOpen));
		});
	}

	/** After the session is saved, suggest a different recall level if the history says so. Never forced. */
	private async offerLevelSuggestion(results: HTMLElement, summary: SessionSummary): Promise<void> {
		const suggest = this.services.suggestLevel;
		if (!suggest) return;
		await this.finalise(true);
		if (!this.saved) return;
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

	private renderSummary(column: HTMLElement, summary: SessionSummary, snap: TypingSnapshot): void {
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

		if (summary.mode === 'race') {
			const diff = Math.round(summary.netWpm - this.paceWpm);
			column.createEl('p', {
				cls: 'ttr-note',
				text: diff === 0 ? `You matched the pace marker (${this.paceWpm} wpm).` : `You were ${Math.abs(diff)} wpm ${diff > 0 ? 'faster' : 'slower'} than the pace marker (${this.paceWpm} wpm).`,
			});
		}

		if (this.coversSeveralNotes()) this.renderSources(column, summary);

		if (summary.weakKeys?.length) {
			const keys = column.createDiv({ cls: 'ttr-weak' });
			keys.createEl('h4', { text: 'Keys to watch' });
			const worst = summary.weakKeys.filter((k) => k.errors > 0).slice(0, 5);
			keys.createEl('p', {
				text: worst.length > 0 ? worst.map((k) => `${k.key} (${k.errors} wrong of ${k.strokes})`).join(', ') : `Slowest: ${summary.weakKeys.slice(0, 5).map((k) => `${k.key} (${k.avgMs} ms)`).join(', ')}`,
			});
		}

		if (summary.weakWords?.length) {
			const weak = column.createDiv({ cls: 'ttr-weak' });
			weak.createEl('h4', { text: 'Most mistyped words' });
			weak.createEl('p', { text: summary.weakWords.map((w) => `${w.word} (${w.errors})`).join(', ') });
		}
		column.createEl('p', {
			cls: 'ttr-note',
			text: 'Copying with the text in view builds typing fluency; it is not a test of recall.',
		});
	}
}
