import { Plugin } from 'obsidian';
import type { TFile } from 'obsidian';
import type { LineSessionDeps } from './modes/line/session';
import { getDeviceId } from './obsidian/device-id';
import { NoteChunks } from './obsidian/note-chunks';
import { toFileAdapter } from './obsidian/vault-adapter';
import { SessionLog } from './storage/session-log';
import { PRACTICE_VIEW_TYPE, PracticeView } from './views/practice-view';
import type { PracticeServices } from './views/practice-view';

// Obsidian loads the plugin class from the default export, so this is the one
// allowed default export in the codebase (see CLAUDE.md).
export default class TypeToRememberPlugin extends Plugin {
	onload(): void {
		const baseDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		const deps: LineSessionDeps = {
			now: () => Date.now(),
			newId: () => crypto.randomUUID(),
			tzOffsetMinutes: (at) => -at.getTimezoneOffset(),
		};
		const noteChunks = new NoteChunks(this.app);
		const services: PracticeServices = {
			noteChunks,
			log: new SessionLog(toFileAdapter(this.app.vault.adapter), baseDir, getDeviceId(this.app)),
			deps,
		};

		this.registerView(PRACTICE_VIEW_TYPE, (leaf) => new PracticeView(leaf, services));
		this.registerEvent(this.app.vault.on('modify', (file) => noteChunks.forget(file.path)));
		this.registerEvent(this.app.vault.on('delete', (file) => noteChunks.forget(file.path)));
		this.registerEvent(this.app.vault.on('rename', (_file, oldPath) => noteChunks.forget(oldPath)));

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
	}

	private async openPractice(file: TFile): Promise<void> {
		const leaf = this.app.workspace.getLeaf('tab');
		await leaf.setViewState({ type: PRACTICE_VIEW_TYPE, active: true, state: { path: file.path } });
		await this.app.workspace.revealLeaf(leaf);
	}
}
