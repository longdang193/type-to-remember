import type { FileAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';

interface BagFile {
	schemaVersion: number;
	/** Pool key to the notes already drawn this round. Oldest first. */
	bags: Record<string, string[]>;
}

const SCHEMA_VERSION = 1;
const MAX_BAGS = 20;

/**
 * Which notes the shuffle bag has already drawn, per pool. Kept in one file per device
 * (`random-bag.<deviceId>.json`) and never merged, because two devices drawing from their own bags is fine.
 */
export class RandomBagStore {
	private bags: Record<string, string[]> | null = null;
	private chain: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly adapter: FileAdapter,
		private readonly baseDir: string,
		deviceId: string,
	) {
		this.path = `${baseDir}/random-bag.${deviceId}.json`;
	}

	private readonly path: string;

	private async load(): Promise<Record<string, string[]>> {
		if (this.bags) return this.bags;
		const { value } = await readJsonSafely(this.adapter, this.path);
		const raw = (value as { bags?: unknown } | null)?.bags;
		const bags: Record<string, string[]> = {};
		if (typeof raw === 'object' && raw !== null) {
			for (const [key, list] of Object.entries(raw)) {
				if (Array.isArray(list)) bags[key] = list.filter((p): p is string => typeof p === 'string');
			}
		}
		this.bags = bags;
		return bags;
	}

	async get(key: string): Promise<string[]> {
		return [...((await this.load())[key] ?? [])];
	}

	set(key: string, seen: readonly string[]): Promise<void> {
		const run = this.chain.then(async () => {
			const bags = await this.load();
			delete bags[key];
			bags[key] = [...seen];
			for (const old of Object.keys(bags).slice(0, Math.max(0, Object.keys(bags).length - MAX_BAGS))) delete bags[old];
			const file: BagFile = { schemaVersion: SCHEMA_VERSION, bags };
			await writeJsonSafely(this.adapter, this.path, file);
		});
		this.chain = run.catch(() => undefined);
		return run;
	}
}
