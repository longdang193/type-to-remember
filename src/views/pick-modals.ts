import { FuzzySuggestModal, TFolder, getAllTags } from 'obsidian';
import type { App } from 'obsidian';

/** Choose a folder of the vault ("/" is the vault root). */
export class FolderModal extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		private readonly onChoose: (path: string) => void,
	) {
		super(app);
		this.setPlaceholder('Choose a folder');
	}

	getItems(): string[] {
		const folders = this.app.vault
			.getAllLoadedFiles()
			.filter((file): file is TFolder => file instanceof TFolder && !file.isRoot())
			.map((folder) => folder.path)
			.sort((a, b) => a.localeCompare(b));
		return ['/', ...folders];
	}

	getItemText(item: string): string {
		return item;
	}

	onChooseItem(item: string): void {
		this.onChoose(item);
	}
}

/** Choose a tag used somewhere in the vault. */
export class TagModal extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		private readonly onChoose: (tag: string) => void,
	) {
		super(app);
		this.setPlaceholder('Choose a tag');
	}

	getItems(): string[] {
		const tags = new Set<string>();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const cache = this.app.metadataCache.getFileCache(file);
			for (const tag of cache ? (getAllTags(cache) ?? []) : []) tags.add(tag.replace(/^#/, ''));
		}
		return [...tags].sort((a, b) => a.localeCompare(b));
	}

	getItemText(item: string): string {
		return `#${item}`;
	}

	onChooseItem(item: string): void {
		this.onChoose(item);
	}
}
