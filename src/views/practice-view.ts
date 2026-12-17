import { Component, ItemView, MarkdownRenderer, Notice } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
import {
	CHECKPOINT_PIPELINE_KEY,
	fingerprintMarkdown,
	freezeCheckpointSummary,
	restoreCheckpointState,
} from '../core/checkpoint';
import type {
	CheckpointConfig,
	FrozenCheckpointSummary,
	RestoredCheckpointState,
} from '../core/checkpoint';
import { isPractisable, totalWords } from '../core/chunk/chunk';
import { drillChunks } from '../core/keys/drill';
import { renamedPath } from '../core/picker/rename';
import { isSelectionSpec, resolveSelection } from '../core/picker/selection';
import type { SelectionSpec } from '../core/picker/selection';
import { count, noteName } from '../core/stats/format';
import { DEFAULT_MATCH_OPTIONS } from '../core/defaults';
import { dayStartMinutes, toExtractOptions, toMatchOptions, toPreset, toThresholds } from '../core/settings';
import type { PluginSettings, TypingStyle } from '../core/settings';
import type { Chunk, MatchOptions, Preset, SessionSummary } from '../core/types';
import type { SentenceAnchor } from '../core/sentence-anchors';
import { createTypingSession } from '../modes/factory';
import { clockSeconds, formatPercent, formatTime, progressText } from '../modes/line/display';
import type { LineSession, LineSessionDeps } from '../modes/line/session';
import { focusedAttemptContent, projectFocusedSummary } from '../modes/line/focused-attempt';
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

/** Practice tab. The frame (options bar, stats, pause, results, saving) is shared; the stage draws the prompt and reads input in the chosen typing style. Read-only: it never writes to a note. */
export class PracticeView extends ItemView {
	private path: string | null = null;
	private selection: SelectionSpec | null = null;
	/** Words of a key drill, when this tab is one. */
	private drill: string[] | null = null;
	private session: TypingSession | null = null;
	private originalChunks: Chunk[] = [];
	private focusedAttempt: { main: LineSession; content: FocusedAttemptContent; excludedFrom: number } | null = null;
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
	private column: HTMLElement | null = null;

	/** What a stage may ask of this view. */
	private readonly stageHost: StageHost = {
		settings: () => this.focusedAttempt
			? { ...this.services.settings.get(), inputPosition: 'under' }
			: this.services.settings.get(),
		session: () => this.session,
		level: () => this.level,
		matchOptions: () => this.matchOptions,
		column: () => this.column,
		pace: () => this.paceWpm,
		renderChunkOrigin: (host, chunk) => this.renderChunkOrigin(host, chunk),
		sourceMarkdown: (notePath) => this.sourceByPath.get(notePath),
		renderMarkdown: (markdown, el, sourcePath, component) => MarkdownRenderer.render(this.app, markdown, el, sourcePath, component),
		onInlineFallback: (reason) => {
			this.inlineFallbackReason = reason;
			if (!this.inlineFallbackNotified) {
				this.inlineFallbackNotified = true;
				new Notice(`Inline practice fell back to Under line: ${reason}`);
			}
		},
		onPractiseFromSentence: (anchor) => this.startFocusedAttempt(anchor),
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
		const leavesInlineCheckpoint =
			this.activeCheckpoint !== null && patch.inputPosition !== undefined && patch.inputPosition !== 'inline';
		if (
			stage &&
			Object.keys(patch).every((key) => stage.layoutKeys.some((k) => k === key)) &&
			(this.session?.snapshot().phase === 'finished' || !leavesInlineCheckpoint)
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
					const cp = session.toCheckpoint({
						notePath: nextPath,
						markdownFingerprint: this.activeCheckpoint.markdownFingerprint,
						config: this.activeCheckpoint.config,
					});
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
		if (settings.typingStyle !== 'lines' || settings.level !== 1 || settings.inputPosition !== 'inline') {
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
		if (this.focusedAttempt) this.abandonFocusedAttempt();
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
				const cp = session.toCheckpoint({
					notePath: cpMeta.notePath,
					markdownFingerprint: cpMeta.markdownFingerprint,
					config: cpMeta.config,
				});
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
		const session = this.session;
		if (!cpMeta?.writer || !isLineSession(session) || this.focusedAttempt) return;
		const cp = session.toCheckpoint({
			notePath: cpMeta.notePath,
			markdownFingerprint: cpMeta.markdownFingerprint,
			config: cpMeta.config,
		});
		if (!cp) return;
		cpMeta.writer.update(cp, boundary);
	}

	private saveCheckpointNow(): void {
		const cpMeta = this.activeCheckpoint;
		const session = this.session;
		if (!cpMeta?.writer || !isLineSession(session) || this.focusedAttempt) return;
		const cp = session.toCheckpoint({
			notePath: cpMeta.notePath,
			markdownFingerprint: cpMeta.markdownFingerprint,
			config: cpMeta.config,
		});
		if (!cp) return;
		cpMeta.writer.update(cp, true);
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
		if (!this.selection && !this.drill && !isPractisable(chunks, settings.minNoteWords)) {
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

		if (this.activeCheckpoint && !this.focusedAttempt) {
			if (!explicit) return;
			session.finish();
			const cpMeta = this.activeCheckpoint;
			const summary = session.toSummary();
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
				const baseCp = session.toCheckpoint({
					notePath: cpMeta.notePath,
					markdownFingerprint: cpMeta.markdownFingerprint,
					config: cpMeta.config,
				});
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
			? projectFocusedSummary(rawSummary, this.focusedAttempt.content)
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
		const excluded = this.focusedAttempt ? now - this.focusedAttempt.excludedFrom : 0;
		this.mainClockLastValue = now - this.mainClockExcludedMs - excluded;
		return this.mainClockLastValue;
	}

	private resumeMainClock(): void {
		if (this.mainClockFrozenAt === null) return;
		this.mainClockExcludedMs = this.services.deps.now() - this.mainClockFrozenAt;
		this.mainClockFrozenAt = null;
	}

	private startFocusedAttempt(anchor: SentenceAnchor): void {
		const main = this.session;
		if (!isLineSession(main) || this.focusedAttempt || this.resultsShown) return;
		const content = focusedAttemptContent(this.originalChunks, main.document(), anchor);
		if (!content) return;

		const settings = this.services.settings.get();
		const attempt = createTypingSession('lines', content.chunks, {
			preset: this.preset,
			match: this.matchOptions,
			thresholds: toThresholds(settings),
			dayStartsAt: dayStartMinutes(settings),
			source: this.selection?.source === 'random' ? 'random' : (this.selection?.entries.length ?? 0) > 1 ? 'multi' : 'note',
			level: this.level,
		}, this.services.deps);
		this.focusedAttempt = { main, content, excludedFrom: this.services.deps.now() };
		this.session = attempt;
		this.saved = false;
		this.resultsShown = false;
		this.stage?.destroy();
		this.stage = createStage('lines', this.stageHost);
		const stageEl = this.renderShell();
		stageEl.parentElement?.insertBefore(this.makeFocusedControls(), stageEl);
		this.stage.mount(stageEl);
		if (!this.stage.relayout(true)) this.stage.render();
		this.updateStats();
	}

	private makeFocusedControls(): HTMLElement {
		const controls = this.body?.createDiv({ cls: 'ttr-actions ttr-focused-controls' });
		if (!controls) throw new Error('The practice view has no body yet.');
		controls.createEl('button', { text: 'Abandon focused attempt' }).addEventListener('click', () => this.abandonFocusedAttempt());
		return controls;
	}

	private abandonFocusedAttempt(): void {
		const focused = this.focusedAttempt;
		if (!focused) return;
		this.mainClockFrozenAt = this.mainClockLastValue ?? focused.excludedFrom - this.mainClockExcludedMs;
		this.mainClockExcludedMs += this.services.deps.now() - focused.excludedFrom;
		this.focusedAttempt = null;
		this.session = focused.main;
		this.saved = false;
		this.resultsShown = false;
		this.stage?.destroy();
		this.stage = createStage('lines', this.stageHost);
		const stageEl = this.renderShell();
		this.stage.mount(stageEl);
		if (!this.stage.relayout(true)) this.stage.render();
		this.updateStats();
	}

	// ---- events ------------------------------------------------------------------------------

	private onInput(ev: Event): void {
		const session = this.session;
		const stage = this.stage;
		const target = ev.target;
		if (!session || !stage || !(target instanceof HTMLInputElement) || !stage.ownsInput(target)) return;
		if (this.composing || (ev as InputEvent).isComposing) return;
		if (!this.focusedAttempt) this.resumeMainClock();
		const before = session.snapshot();
		stage.typed(target.value);
		const snap = session.snapshot();
		if (snap.phase === 'finished') {
			this.showResults();
			return;
		}
		if (snap.phase === 'typing' && before.phase !== 'typing') this.bar?.collapse();
		const boundary =
			snap.chunksDone > before.chunksDone ||
			('lineIndex' in snap && 'lineIndex' in before && snap.lineIndex !== before.lineIndex);
		this.scheduleCheckpointSave(boundary);
		this.updateStats();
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
		} else if (ev.key === 'Tab' && this.stage?.ownsInput(ev.target)) {
			ev.preventDefault();
			ev.stopPropagation();
			session.restartChunk();
			this.scheduleCheckpointSave(true);
			this.stage.render();
			this.updateStats();
		} else if (ev.key === 'Backspace' && this.stage?.ownsInput(ev.target) && this.stage.handleBackspaceAtStart?.()) {
			ev.preventDefault();
			ev.stopPropagation();
			this.scheduleCheckpointSave(true);
			this.updateStats();
		}
	}

	private onTick(): void {
		const session = this.session;
		if (!session) return;
		if (!this.focusedAttempt) this.resumeMainClock();
		// The timer only counts time you can see: a hidden tab or window pauses a running session.
		if (session.snapshot().phase === 'typing' && (document.hidden || !this.contentEl.isShown())) {
			session.pause();
			this.saveCheckpointNow();
			this.stage?.render();
		}
		session.tick();
		if (session.snapshot().phase === 'finished') this.showResults();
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
		const limitReason = this.focusedAttempt
			? 'Durable resume is unavailable for focused attempts; main attempt progress is preserved.'
			: this.durableResumeLimitReason(this.services.settings.get());
		if (limitReason) {
			body.createDiv({ cls: 'ttr-checkpoint-limit', text: limitReason, attr: { role: 'status' } });
		}
		body.createDiv({ cls: 'ttr-foot', text: 'Esc pauses. Tab restarts the chunk.' });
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
		if (this.confirmStartOver && this.activeCheckpoint && !this.focusedAttempt) {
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
		if (this.activeCheckpoint && !this.focusedAttempt) {
			actions.createEl('button', { text: 'Start over' }).addEventListener('click', () => {
				this.confirmStartOver = true;
				this.renderOverlay(snap);
			});
		}
		actions.createEl('button', { text: 'Finish session' }).addEventListener('click', () => {
			this.pendingResumeChoice = false;
			this.confirmStartOver = false;
			this.session?.finish();
			this.showResults();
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
		this.stage?.syncIfStale();
	}

	private showResults(): void {
		const session = this.session;
		const body = this.body;
		if (!session || !body || this.resultsShown) return;
		this.resultsShown = true;
		this.reviewOpen = false;
		session.finish();
		const snap = session.snapshot();
		const rawSummary = session.toSummary();
		const summary = rawSummary && this.focusedAttempt
			? projectFocusedSummary(rawSummary, this.focusedAttempt.content)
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
		if (this.focusedAttempt) {
			actions.createEl('button', { text: 'Return to main attempt' }).addEventListener('click', () => this.abandonFocusedAttempt());
		}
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
			&& this.services.settings.get().inputPosition === 'inline'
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
