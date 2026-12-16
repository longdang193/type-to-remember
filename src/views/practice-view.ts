import { ItemView, Notice } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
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
import { createTypingSession } from '../modes/factory';
import { clockSeconds, formatPercent, formatTime, progressText } from '../modes/line/display';
import type { LineSession, LineSessionDeps } from '../modes/line/session';
import type { TypingSession, TypingSnapshot } from '../modes/types';
import type { NoteChunks } from '../obsidian/note-chunks';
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
		settings: () => this.services.settings.get(),
		session: () => this.session,
		level: () => this.level,
		matchOptions: () => this.matchOptions,
		column: () => this.column,
		pace: () => this.paceWpm,
		renderChunkOrigin: (host, chunk) => this.renderChunkOrigin(host, chunk),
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
			if (this.session?.snapshot().phase !== 'finished' && !(ev.target instanceof HTMLButtonElement)) {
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

	async onClose(): Promise<void> {
		// A session left open when the tab closes still counts what was typed.
		this.startToken++;
		this.resultsShown = false;
		this.reviewOpen = false;
		await this.finalise();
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
		if (stage && Object.keys(patch).every((key) => stage.layoutKeys.some((k) => k === key))) {
			this.applyingOwnChange = true;
			const layoutSaved = this.services.settings.update(patch);
			this.applyingOwnChange = false;
			layoutSaved.catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
			if (this.session?.snapshot().phase === 'finished') this.refreshBar();
			else if (!stage.relayout(true)) stage.render();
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
	/** Spaces are drawn as a dot or left plain: a class on the view, so changing it needs no redraw. */
	private applySpaceMarker(): void {
		this.contentEl.toggleClass('ttr-plain-spaces', this.services.settings.get().spaceMarker === 'space');
	}

	private onSettingsChanged(): void {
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
		this.stage?.destroy();
		this.stage = null;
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
		if (style === 'race') {
			this.paceWpm = settings.racePaceWpm > 0 ? settings.racePaceWpm : ((await this.services.racePace?.()) ?? 40);
			if (token !== this.startToken) return;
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
			},
			this.services.deps,
		);
		const stage = createStage(style, this.stageHost);
		this.stage = stage;
		const stageEl = this.renderShell();
		stage.mount(stageEl);
		if (!stage.relayout(true)) stage.render();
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
		const stage = this.stage;
		const target = ev.target;
		if (!session || !stage || !(target instanceof HTMLInputElement) || !stage.ownsInput(target)) return;
		if (this.composing || (ev as InputEvent).isComposing) return;
		const before = session.snapshot().phase;
		stage.typed(target.value);
		const snap = session.snapshot();
		if (snap.phase === 'finished') {
			this.showResults();
			return;
		}
		if (snap.phase === 'typing' && before !== 'typing') this.bar?.collapse();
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
			if (snap.phase === 'paused') session.resume();
			else session.pause();
			this.stage?.render();
			this.updateStats();
		} else if (ev.key === 'Tab' && this.stage?.ownsInput(ev.target)) {
			ev.preventDefault();
			ev.stopPropagation();
			session.restartChunk();
			this.stage.render();
			this.updateStats();
		}
	}

	private onTick(): void {
		const session = this.session;
		if (!session) return;
		// The timer only counts time you can see: a hidden tab or window pauses a running session.
		if (session.snapshot().phase === 'typing' && (document.hidden || !this.contentEl.isShown())) {
			session.pause();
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

	/** Builds the stats row, a place for the stage, the pause overlay and the footer. Returns the stage's place. */
	private renderShell(): HTMLElement {
		const body = this.body;
		if (!body) throw new Error('The practice view has no body yet.');
		body.empty();
		const stats = body.createDiv({ cls: 'ttr-stats' });
		this.timeEl = stats.createSpan({ cls: 'ttr-stat' });
		this.wpmEl = stats.createSpan({ cls: 'ttr-stat' });
		this.accEl = stats.createSpan({ cls: 'ttr-stat' });
		this.progressEl = stats.createSpan({ cls: 'ttr-stat ttr-stat-progress' });
		const stageEl = body.createDiv({ cls: 'ttr-stage' });
		this.overlayEl = body.createDiv({ cls: 'ttr-overlay ttr-hidden' });
		body.createDiv({ cls: 'ttr-foot', text: 'Esc pauses. Tab restarts the chunk.' });
		return stageEl;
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
		overlay.createEl('p', { text: 'Paused. The timer is stopped.' });
		const actions = overlay.createDiv({ cls: 'ttr-actions' });
		actions.createEl('button', { text: 'Resume', cls: 'mod-cta' }).addEventListener('click', () => {
			this.session?.resume();
			this.stage?.render();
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
				const renderer = this.stage instanceof LineStage ? this.stage : new LineStage(this.stageHost);
				renderer.renderInlineReview(reviewHost, session.document());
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
