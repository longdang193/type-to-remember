import { Notice, Plugin } from 'obsidian';
import type { TFile } from 'obsidian';
import type { LineSessionDeps } from './modes/line/session';
import { getDeviceId } from './obsidian/device-id';
import { NoteChunks } from './obsidian/note-chunks';
import { registerNoteMenu } from './obsidian/note-menu';
import { addOptIn, isNoteOptedIn } from './obsidian/opt-in';
import { TypeToRememberSettingTab } from './obsidian/settings-tab';
import { toFileAdapter } from './obsidian/vault-adapter';
import { SessionLog } from './storage/session-log';
import { SettingsStore } from './storage/settings-store';
import { SessionHistory } from './storage/session-history';
import { DASHBOARD_VIEW_TYPE, DashboardView } from './views/dashboard-view';
import { PRACTICE_VIEW_TYPE, PracticeView } from './views/practice-view';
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
		const log = new SessionLog(toFileAdapter(this.app.vault.adapter), baseDir, getDeviceId(this.app));
		const services: PracticeServices = { noteChunks, log, deps, settings };
		const history = new SessionHistory(log);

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
				}),
		);
		this.addRibbonIcon('keyboard', 'Open dashboard', () => void this.openDashboard());
		this.addSettingTab(new TypeToRememberSettingTab(this.app, this, settings));
		this.registerEvent(this.app.vault.on('modify', (file) => noteChunks.forget(file.path)));
		this.registerEvent(this.app.vault.on('delete', (file) => noteChunks.forget(file.path)));
		this.registerEvent(this.app.vault.on('rename', (_file, oldPath) => noteChunks.forget(oldPath)));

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
			id: 'open-dashboard',
			name: 'Open dashboard',
			callback: () => void this.openDashboard(),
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
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.setViewState({ type: PRACTICE_VIEW_TYPE, active: true, state: { path: file.path } });
		await this.app.workspace.revealLeaf(leaf);
	}

	/** Show the dashboard, reusing its tab if it is already open. */
	private async openDashboard(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)[0];
		const leaf = existing ?? this.app.workspace.getLeaf('tab');
		if (!existing) await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}

	private openNote(path: string): boolean {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return false;
		void this.app.workspace.getLeaf('tab').openFile(file);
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
