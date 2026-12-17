import { MarkdownView, Notice, Plugin, TFile, TFolder } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type { SelectionSpec } from './core/picker/selection';
import { resolvePace } from './core/race/pace';
import { toExtractOptions } from './core/settings';
import type { LineSessionDeps } from './modes/line/session';
import { getDeviceId } from './obsidian/device-id';
import { NoteChunks } from './obsidian/note-chunks';
import { KeysService } from './obsidian/keys-service';
import { NoteIndex } from './obsidian/note-index';
import { QueueService } from './obsidian/queue-service';
import { RandomService } from './obsidian/random-service';
import { ScheduleService } from './obsidian/schedule-service';
import { registerNoteMenu } from './obsidian/note-menu';
import { addOptIn, isNoteOptedIn } from './obsidian/opt-in';
import { TypeToRememberSettingTab } from './obsidian/settings-tab';
import { toFileAdapter } from './obsidian/vault-adapter';
import { AliasLog } from './storage/alias-log';
import { CheckpointStore } from './storage/checkpoint-store';
import { QueueLog } from './storage/queue-log';
import { RandomBagStore } from './storage/random-bag-store';
import { SessionLog } from './storage/session-log';
import { SettingsStore } from './storage/settings-store';
import { SessionHistory } from './storage/session-history';
import { DASHBOARD_VIEW_TYPE, DashboardView } from './views/dashboard-view';
import { NOTE_PANEL_VIEW_TYPE, NotePanelView } from './views/note-panel-view';
import { PRACTICE_VIEW_TYPE, PracticeView, wholeNotePathFromState } from './views/practice-view';
import type { PracticeServices } from './views/practice-view';

// Obsidian loads the plugin class from the default export, so this is the one
// allowed default export in the codebase (see CLAUDE.md).
export default class TypeToRememberPlugin extends Plugin {
	private settingsStore: SettingsStore | null = null;

	async onload(): Promise<void> {
		const settings = new SettingsStore({
			load: () => this.loadData() as Promise<unknown>,
			save: (data) => this.saveData(data),
		});
		await settings.load();
		this.settingsStore = settings;

		const baseDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		const deps: LineSessionDeps = {
			now: () => Date.now(),
			newId: () => crypto.randomUUID(),
			tzOffsetMinutes: (at) => -at.getTimezoneOffset(),
		};
		const noteChunks = new NoteChunks(this.app);
		const adapter = toFileAdapter(this.app.vault.adapter);
		const deviceId = getDeviceId(this.app);
		const log = new SessionLog(adapter, baseDir, deviceId);
		const checkpoints = new CheckpointStore(adapter, baseDir, deviceId);
		const services: PracticeServices = { noteChunks, log, deps, settings, checkpoints };
		const history = new SessionHistory(log);
		const aliases = new AliasLog(toFileAdapter(this.app.vault.adapter), baseDir, getDeviceId(this.app));
		const queueLog = new QueueLog(toFileAdapter(this.app.vault.adapter), baseDir, getDeviceId(this.app));
		const queue = new QueueService(this.app, noteChunks, history, aliases, queueLog, settings, {
			now: () => deps.now(),
			tzOffsetMinutes: (at) => deps.tzOffsetMinutes(at),
		});
		this.register(() => queue.stop());
		const index = new NoteIndex(this.app, noteChunks, () => toExtractOptions(settings.get()));
		const schedule = new ScheduleService(this.app, noteChunks, history, aliases, settings, {
			now: () => deps.now(),
			tzOffsetMinutes: (at) => deps.tzOffsetMinutes(at),
		});
		services.suggestLevel = (summary) => schedule.suggestionFor(summary);
		services.racePace = async () => resolvePace(settings.get().racePaceWpm, await history.loadAll());
		queue.useSchedule(schedule);
		const keysService = new KeysService(this.app, noteChunks, index, history, settings, { next: () => Math.random() });
		const bags = new RandomBagStore(toFileAdapter(this.app.vault.adapter), baseDir, getDeviceId(this.app));
		const random = new RandomService(this.app, noteChunks, index, history, aliases, bags, settings, () => deps.now(), { next: () => Math.random() }, schedule);
		const surprise = (): void => void random.surprise((spec) => void this.openPracticeSelection(spec));
		services.anotherRandom = surprise;
		let extractKey = JSON.stringify(toExtractOptions(settings.get()));
		this.register(
			settings.subscribe((next) => {
				// New content options mean new chunks, so the picker's chunk lists are out of date.
				const key = JSON.stringify(toExtractOptions(next));
				if (key === extractKey) return;
				extractKey = key;
				index.resetChunks();
			}),
		);

		this.registerView(PRACTICE_VIEW_TYPE, (leaf) => new PracticeView(leaf, services));
		this.registerView(
			DASHBOARD_VIEW_TYPE,
			(leaf) =>
				new DashboardView(leaf, {
					history,
					settings,
					now: () => deps.now(),
					tzOffsetMinutes: (at) => deps.tzOffsetMinutes(at),
					openNote: (path) => this.openNote(path),
					noteExists: (path) => this.app.vault.getFileByPath(path) !== null,
					aliases,
					queue: {
						queue,
						practise: (path) => void this.practiseQueued(path),
						noteExists: (path) => this.app.vault.getFileByPath(path) !== null,
						app: this.app,
						settings,
						openNote: (path) => this.openNote(path),
					},
					random: { app: this.app, random, index, settings, surprise },
					keys: { keys: keysService, practiseKeys: () => void this.practiseKeys(keysService) },
					due: {
						schedule,
						practiseDue: () => void this.practiseDue(schedule),
						practiseNoteDue: (path) => void this.practiseNoteDue(schedule, path),
						noteExists: (path) => this.app.vault.getFileByPath(path) !== null,
					},
					practise: {
						index,
						history,
						aliases,
						settings,
						schedule,
						practise: (spec) => void this.openPracticeSelection(spec),
					},
				}),
		);
		this.registerView(
			NOTE_PANEL_VIEW_TYPE,
			(leaf) =>
				new NotePanelView(leaf, {
					noteChunks,
					history,
					aliases,
					settings,
					practise: (spec) => void this.openPracticeSelection(spec),
					optIn: (file) => this.optIn(file),
					queue,
				}),
		);
		this.addRibbonIcon('keyboard', 'Open type to remember', () => void this.openDashboard('overview'));
		this.addSettingTab(new TypeToRememberSettingTab(this.app, this, settings));
		this.registerEvent(this.app.vault.on('modify', (file) => noteChunks.forget(file.path)));
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				noteChunks.forget(file.path);
				index.handleDelete(file);
				random.handleDelete(file.path);
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				noteChunks.forget(oldPath);
				index.handleRename(file, oldPath);
				random.handleRename(oldPath, file.path);
				// Remember the rename, so history written under the old path still finds the note.
				const isFolder = file instanceof TFolder;
				if (isFolder || (file instanceof TFile && file.extension === 'md')) {
					aliases.append({ from: oldPath, to: file.path, folder: isFolder, at: Date.now() }).catch((error: unknown) => {
						console.error('[type-to-remember] could not save a rename', error);
					});
				}
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on('changed', (file) => {
				index.handleChanged(file);
				queue.schedule();
			}),
		);
		this.registerEvent(this.app.metadataCache.on('deleted', () => queue.schedule()));
		this.register(history.onChange(() => queue.schedule()));
		this.register(aliases.onChange(() => queue.schedule()));
		this.register(settings.subscribe(() => queue.schedule()));
		this.register(
			queue.onFinish((note) => {
				const next = queue.next(note.path);
				const fragment = createFragment();
				fragment.createSpan({ text: `Finished ${baseName(note.path)}. ` });
				if (next) {
					fragment.createSpan({ text: `Next in queue: ${baseName(next.path)} ` });
					const go = fragment.createEl('button', { text: 'Practise next' });
					go.addEventListener('click', () => void this.practiseQueued(next.path));
				} else {
					fragment.createSpan({ text: 'Nothing else is waiting.' });
				}
				new Notice(fragment, 10000);
			}),
		);
		this.app.workspace.onLayoutReady(() => queue.schedule(0));
		this.register(() => index.stop());

		registerNoteMenu(this, this.app, {
			practise: (file) => void this.openPractice(file),
			optIn: (file) => void this.optIn(file),
		});

		this.addCommand({
			id: 'start-on-current-note',
			name: 'Start on current note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.openPractice(file);
				return true;
			},
		});

		this.addCommand({
			id: 'start-on-current-heading',
			name: 'Start on current heading',
			checkCallback: (checking) => {
				const target = this.currentHeading();
				if (!target) return false;
				if (!checking) void this.showPractice({ selection: { entries: [{ path: target.path, headings: [target.heading] }] } });
				return true;
			},
		});

		const withQueueFile = (run: (file: TFile) => Promise<void>, wanted: 'queued' | 'unqueued') => (checking: boolean): boolean => {
			const file = this.app.workspace.getActiveFile();
			if (!file || file.extension !== 'md') return false;
			if ((queue.get(file.path) !== undefined) !== (wanted === 'queued')) return false;
			if (!checking) void run(file).catch((error: unknown) => this.queueFailed(error));
			return true;
		};
		this.addCommand({ id: 'queue-add-current-note', name: 'Add current note to queue', checkCallback: withQueueFile((f) => queue.add(f), 'unqueued') });
		this.addCommand({ id: 'queue-remove-current-note', name: 'Remove current note from queue', checkCallback: withQueueFile((f) => queue.remove(f), 'queued') });
		this.addCommand({ id: 'queue-skip-current-note', name: 'Skip current note in queue', checkCallback: withQueueFile((f) => queue.skip(f.path), 'queued') });
		this.addCommand({
			id: 'queue-practise-next',
			name: 'Practise next in queue',
			checkCallback: (checking) => {
				const next = queue.next();
				if (!next) return false;
				if (!checking) void this.practiseQueued(next.path);
				return true;
			},
		});

		this.addCommand({
			id: 'key-drill',
			name: 'Key drill',
			callback: () => void this.practiseKeys(keysService),
		});

		this.addCommand({
			id: 'practise-due',
			name: 'Practise due notes',
			callback: () => void this.practiseDue(schedule),
		});

		this.addCommand({
			id: 'random-practice',
			name: 'Random practice',
			callback: () => void this.openDashboard('random'),
		});

		this.addCommand({
			id: 'random-surprise-me',
			name: 'Surprise me',
			callback: surprise,
		});

		this.addCommand({
			id: 'open-note-panel',
			name: 'Open note panel',
			callback: () => void this.openNotePanel(),
		});

		this.addCommand({
			id: 'open-home',
			name: 'Open home page',
			callback: () => void this.openDashboard('practise'),
		});

		this.addCommand({
			id: 'open-dashboard',
			name: 'Open dashboard',
			callback: () => void this.openDashboard('overview'),
		});

		this.addCommand({
			id: 'opt-in-current-note',
			name: 'Opt in current note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md' || isNoteOptedIn(this.app, file)) return false;
				if (!checking) void this.optIn(file);
				return true;
			},
		});
	}

	/** Settings written by another device arrive through sync. */
	async onExternalSettingsChange(): Promise<void> {
		await this.settingsStore?.load();
	}

	private async openPractice(file: TFile): Promise<void> {
		await this.showPractice({ path: file.path });
	}

	/**
	 * One typing session at a time: the existing practice tab is reused. Giving it a new state saves
	 * what was typed so far as a partial session, then starts the new one.
	 */
	private async showPractice(state: Record<string, unknown>): Promise<void> {
		const requestedNote = wholeNotePathFromState(state);
		const leaves = this.app.workspace.getLeavesOfType(PRACTICE_VIEW_TYPE);
		if (requestedNote) {
			const matching = leaves.find(
				(leaf) => leaf.view instanceof PracticeView && leaf.view.isActiveForWholeNote(requestedNote),
			);
			if (matching?.view instanceof PracticeView) {
				await this.app.workspace.revealLeaf(matching);
				matching.view.focusActive();
				return;
			}
		}
		const existing = leaves[0];
		if (existing?.view instanceof PracticeView && existing.view.isMidSession()) {
			new Notice('Saved your unfinished session and started a new one.');
		}
		const leaf = existing ?? this.tabLeaf();
		await leaf.setViewState({ type: PRACTICE_VIEW_TYPE, active: true, state });
		await this.app.workspace.revealLeaf(leaf);
	}

	/** A new tab in the main area, or a sidebar leaf if the workspace has no tab group to add one to. */
	private tabLeaf(): WorkspaceLeaf {
		try {
			return this.app.workspace.getLeaf('tab');
		} catch {
			return this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeftLeaf(false) ?? this.app.workspace.getLeaf(true);
		}
	}

	/** Practise several notes or sections chosen in the picker, in one session. */
	private async openPracticeSelection(spec: SelectionSpec): Promise<void> {
		await this.showPractice({ selection: spec });
	}

	/** The heading (with its parents) that the cursor of the open note is under, if any. */
	private currentHeading(): { path: string; heading: string[] } | null {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file;
		if (!view || !file) return null;
		const line = view.editor.getCursor().line;
		const headings = this.app.metadataCache.getFileCache(file)?.headings ?? [];
		const trail: { level: number; text: string }[] = [];
		for (const h of headings) {
			if (h.position.start.line > line) break;
			while (trail.length > 0 && (trail[trail.length - 1]?.level ?? 0) >= h.level) trail.pop();
			trail.push({ level: h.level, text: h.heading });
		}
		return trail.length > 0 ? { path: file.path, heading: trail.map((t) => t.text) } : null;
	}

	/** The most overdue chunks across all notes, in one session. */
	private async practiseDue(schedule: ScheduleService): Promise<void> {
		try {
			const spec = await schedule.dueSelection();
			if (!spec) new Notice('Nothing is due. Chunks you type come back on their review day.');
			else await this.openPracticeSelection(spec);
		} catch (error) {
			console.error('[type-to-remember] could not start a due session', error);
			new Notice('Could not start a due session.');
		}
	}

	/** Words from your notes that give your weakest keys the most practice, in one session. */
	private async practiseKeys(keys: KeysService): Promise<void> {
		try {
			const drill = await keys.drill();
			if (!drill || drill.words.length === 0) {
				new Notice('There are no notes to take words from yet. Opt some notes in first.');
				return;
			}
			if (drill.keys.length === 0) new Notice('No weak keys yet, so this is a general warm-up. They show up after a few sessions.');
			await this.showPractice({ drill: { words: drill.words } });
		} catch (error) {
			console.error('[type-to-remember] could not start a key drill', error);
			new Notice('Could not start a key drill.');
		}
	}

	private async practiseNoteDue(schedule: ScheduleService, path: string): Promise<void> {
		const spec = await schedule.dueSelectionFor(path);
		if (spec) await this.openPracticeSelection(spec);
	}

	private async practiseQueued(path: string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (file) await this.openPractice(file);
		else new Notice('That note no longer exists.');
	}

	private queueFailed(error: unknown): void {
		console.error('[type-to-remember] queue action failed', error);
		new Notice('Could not change the queue.');
	}

	/** Show the note panel in the right sidebar, reusing it if it is already open. */
	private async openNotePanel(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(NOTE_PANEL_VIEW_TYPE)[0];
		const leaf = existing ?? this.app.workspace.getRightLeaf(false) ?? this.tabLeaf();
		if (!existing) await leaf.setViewState({ type: NOTE_PANEL_VIEW_TYPE, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}

	/** Show the home page, reusing its tab if it is already open. */
	private async openDashboard(section: 'overview' | 'practise' | 'queue' | 'random'): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)[0];
		const leaf = existing ?? this.tabLeaf();
		await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true, state: { section } });
		await this.app.workspace.revealLeaf(leaf);
	}

	private openNote(path: string): boolean {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return false;
		void this.tabLeaf().openFile(file);
		return true;
	}

	/** The only action that writes to a note, and only because the user asked for it. */
	private async optIn(file: TFile): Promise<void> {
		try {
			await addOptIn(this.app, file);
			new Notice(`Added "type-to-remember: true" to ${file.basename}.`);
		} catch (error) {
			console.error('[type-to-remember] could not opt in note', error);
			new Notice(`Could not opt in ${file.basename}.`);
		}
	}
}

const baseName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/, '');
