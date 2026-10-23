import { isQueueEvent } from '../core/queue/types';
import type { QueueEvent } from '../core/queue/types';
import type { FileAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';

interface QueueFile {
	schemaVersion: number;
	events: QueueEvent[];
}

const SCHEMA_VERSION = 1;

/**
 * The plugin's own record of the queue: when a note entered, was finished, skipped or queued again.
 * One file per device (`queue.<deviceId>.json`), merged on load, so sync never sees two writers.
 */
export class QueueLog {
	private chain: Promise<unknown> = Promise.resolve();
	private cached: QueueEvent[] | null = null;

	constructor(
		private readonly adapter: FileAdapter,
		private readonly baseDir: string,
		private readonly deviceId: string,
	) {}

	private get ownPath(): string {
		return `${this.baseDir}/queue.${this.deviceId}.json`;
	}

	append(events: readonly QueueEvent[]): Promise<void> {
		if (events.length === 0) return Promise.resolve();
		const run = this.chain.then(async () => {
			const file = await this.readFile(this.ownPath);
			file.events.push(...events);
			await writeJsonSafely(this.adapter, this.ownPath, file);
			this.cached = null;
		});
		this.chain = run.catch(() => undefined);
		return run;
	}

	private async readFile(path: string): Promise<QueueFile> {
		const { value } = await readJsonSafely(this.adapter, path);
		const raw = (value as { events?: unknown } | null)?.events;
		return { schemaVersion: SCHEMA_VERSION, events: Array.isArray(raw) ? raw.filter(isQueueEvent) : [] };
	}

	/** Every device's events, without duplicates, oldest first. */
	async loadAll(): Promise<QueueEvent[]> {
		if (this.cached) return this.cached;
		const { files } = await this.adapter.list(this.baseDir);
		const seen = new Map<string, QueueEvent>();
		for (const path of files.filter((f) => /\/queue\.[\w-]+\.json$/.test(f))) {
			for (const event of (await this.readFile(path)).events) {
				seen.set(`${event.activity}|${event.kind}|${event.path}|${event.at}|${event.value ?? ''}`, event);
			}
		}
		this.cached = [...seen.values()].sort((a, b) => a.at - b.at);
		return this.cached;
	}

	/** Forget the cache so the next load re-reads the files (events synced from another device). */
	refresh(): void {
		this.cached = null;
	}
}
