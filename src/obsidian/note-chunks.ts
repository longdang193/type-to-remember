import type { App, TFile } from 'obsidian';
import { chunkSections } from '../core/chunk/chunk';
import { DEFAULT_EXTRACT_OPTIONS } from '../core/defaults';
import { extractSections } from '../core/extract/extract';
import type { Chunk, ExtractOptions } from '../core/types';
import { PIPELINE_VERSION } from '../core/version';

interface CacheEntry {
	mtime: number;
	key: string;
	chunks: Chunk[];
}

/** Reads notes (read-only) and caches their chunks per file mtime, options and pipeline version. */
export class NoteChunks {
	private readonly cache = new Map<string, CacheEntry>();

	constructor(private readonly app: App) {}

	async chunksFor(file: TFile, options: ExtractOptions = DEFAULT_EXTRACT_OPTIONS): Promise<Chunk[]> {
		const key = `${PIPELINE_VERSION}:${JSON.stringify(options)}`;
		const hit = this.cache.get(file.path);
		if (hit && hit.mtime === file.stat.mtime && hit.key === key) return hit.chunks;
		const markdown = await this.app.vault.cachedRead(file);
		const chunks = chunkSections(extractSections(markdown, options), file.path);
		this.cache.set(file.path, { mtime: file.stat.mtime, key, chunks });
		return chunks;
	}

	forget(path: string): void {
		this.cache.delete(path);
	}
}
