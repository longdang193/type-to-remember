import { buildAliasResolver, isPathAlias } from '../core/stats/aliases';
import type { PathAlias, PathResolver } from '../core/stats/aliases';
import type { FileAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';

interface AliasFile {
	schemaVersion: number;
	aliases: PathAlias[];
}

const SCHEMA_VERSION = 1;

/**
 * Renames the plugin saw, so history written under an old note path still finds the note. One file
 * per device (`aliases.<deviceId>.json`), merged on load, so sync never sees two writers.
 */
export class AliasLog {
	private queue: Promise<unknown> = Promise.resolve();
	private cached: PathAlias[] | null = null;
	private readonly listeners = new Set<() => void>();

	constructor(
		private readonly adapter: FileAdapter,
		private readonly baseDir: string,
		private readonly deviceId: string,
	) {}

	private get ownPath(): string {
		return `${this.baseDir}/aliases.${this.deviceId}.json`;
	}

	append(alias: PathAlias): Promise<void> {
		const run = this.queue.then(async () => {
			const file = await this.readFile(this.ownPath);
			file.aliases.push(alias);
			await writeJsonSafely(this.adapter, this.ownPath, file);
			this.cached = null;
			for (const listener of this.listeners) listener();
		});
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async readFile(path: string): Promise<AliasFile> {
		const { value } = await readJsonSafely(this.adapter, path);
		const raw = (value as { aliases?: unknown } | null)?.aliases;
		return { schemaVersion: SCHEMA_VERSION, aliases: Array.isArray(raw) ? raw.filter(isPathAlias) : [] };
	}

	/** Every device's renames, without duplicates, oldest first. */
	async loadAll(): Promise<PathAlias[]> {
		if (this.cached) return this.cached;
		const { files } = await this.adapter.list(this.baseDir);
		const seen = new Map<string, PathAlias>();
		for (const path of files.filter((f) => /\/aliases\.[\w-]+\.json$/.test(f))) {
			for (const alias of (await this.readFile(path)).aliases) {
				seen.set(`${alias.from}|${alias.to}|${alias.at}|${alias.folder}`, alias);
			}
		}
		this.cached = [...seen.values()].sort((a, b) => a.at - b.at);
		return this.cached;
	}

	async resolver(): Promise<PathResolver> {
		return buildAliasResolver(await this.loadAll());
	}

	/** Called after a rename has been saved, so views can re-resolve old paths. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Forget the cache so the next load re-reads the files (for renames synced from another device). */
	refresh(): void {
		this.cached = null;
	}
}
