import { getAllTags } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { OPT_IN_PROPERTY, isOptedIn, optInReason } from '../core/optin';
import type { OptInReason, OptInSource } from '../core/optin';

function sourceOf(app: App, file: TFile): OptInSource {
	const cache = app.metadataCache.getFileCache(file);
	if (!cache) return {};
	return { frontmatter: cache.frontmatter ?? null, tags: getAllTags(cache) ?? [] };
}

export function isNoteOptedIn(app: App, file: TFile): boolean {
	return isOptedIn(sourceOf(app, file));
}

export function noteOptInReason(app: App, file: TFile): OptInReason | null {
	return optInReason(sourceOf(app, file));
}

/**
 * The one place the plugin writes to a note: sets `type-to-remember: true` in the frontmatter.
 * Only ever called after an explicit user action.
 */
export async function addOptIn(app: App, file: TFile): Promise<void> {
	await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
		frontmatter[OPT_IN_PROPERTY] = true;
	});
}
