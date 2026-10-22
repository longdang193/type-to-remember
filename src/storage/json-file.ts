import type { FileAdapter } from './adapter';

/**
 * Write JSON so a crash never leaves the only copy half written. Obsidian's adapter cannot rename
 * over an existing file, so: write a complete temp file, move the old file aside as .bak, write
 * the target, then drop the temp file. A reader can recover from either leftover.
 */
export async function writeJsonSafely(adapter: FileAdapter, path: string, value: unknown): Promise<void> {
	const tmp = `${path}.tmp`;
	const bak = `${path}.bak`;
	await adapter.write(tmp, JSON.stringify(value));
	if (await adapter.exists(path)) {
		if (await adapter.exists(bak)) await adapter.remove(bak);
		await adapter.copy(path, bak);
	}
	await adapter.write(path, JSON.stringify(value));
	await adapter.remove(tmp);
}

async function tryParse(adapter: FileAdapter, path: string): Promise<unknown> {
	if (!(await adapter.exists(path))) return undefined;
	try {
		return JSON.parse(await adapter.read(path)) as unknown;
	} catch {
		return undefined;
	}
}

export interface ReadResult {
	/** Parsed content, or null when there is nothing usable. */
	value: unknown;
	/** True when the main file was unreadable and a leftover temp or backup was used instead. */
	recovered: boolean;
}

/**
 * Read JSON written by writeJsonSafely. If the main file is missing, empty or corrupt, fall back to
 * the temp file (newest complete write) then the .bak. A corrupt main file is kept as .corrupt, never overwritten silently.
 */
export async function readJsonSafely(adapter: FileAdapter, path: string): Promise<ReadResult> {
	const main = await tryParse(adapter, path);
	if (main !== undefined) return { value: main, recovered: false };

	const mainExists = await adapter.exists(path);
	for (const fallback of [`${path}.tmp`, `${path}.bak`]) {
		const value = await tryParse(adapter, fallback);
		if (value !== undefined) {
			if (mainExists) await preserveCorrupt(adapter, path);
			return { value, recovered: true };
		}
	}
	if (mainExists) await preserveCorrupt(adapter, path);
	return { value: null, recovered: mainExists };
}

async function preserveCorrupt(adapter: FileAdapter, path: string): Promise<void> {
	const corrupt = `${path}.corrupt`;
	try {
		if (await adapter.exists(corrupt)) await adapter.remove(corrupt);
		await adapter.copy(path, corrupt);
	} catch {
		// Keeping the evidence is best effort; reading must not fail because of it.
	}
}
