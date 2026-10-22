import { TFile } from 'obsidian';
import type { App, Plugin } from 'obsidian';
import { isNoteOptedIn } from './opt-in';

export interface NoteMenuActions {
	practise(file: TFile): void;
	optIn(file: TFile): void;
}

/** Adds "Type to remember" (and "Add to type to remember" for notes not yet opted in) to a note's three-dot menu. */
export function registerNoteMenu(plugin: Plugin, app: App, actions: NoteMenuActions): void {
	plugin.registerEvent(
		app.workspace.on('file-menu', (menu, file, source) => {
			if (source !== 'more-options' || !(file instanceof TFile) || file.extension !== 'md') return;
			menu.addItem((item) =>
				item
					.setTitle('Type to remember')
					.setIcon('keyboard')
					.onClick(() => actions.practise(file)),
			);
			if (!isNoteOptedIn(app, file)) {
				menu.addItem((item) =>
					item
						.setTitle('Add to type to remember')
						.setIcon('plus')
						.onClick(() => actions.optIn(file)),
				);
			}
		}),
	);
}
