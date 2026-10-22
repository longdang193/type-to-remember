import { Plugin } from 'obsidian';

// Obsidian loads the plugin class from the default export, so this is the one
// allowed default export in the codebase (see CLAUDE.md).
export default class TypeToRememberPlugin extends Plugin {
	onload(): void {
		this.addCommand({
			id: 'say-hello',
			name: 'Say hello',
			callback: () => {
				console.debug('[type-to-remember] hello');
			},
		});
	}
}
