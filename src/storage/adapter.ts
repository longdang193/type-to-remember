/** The small slice of Obsidian's DataAdapter the storage layer needs, so it can be tested in memory. */
export interface FileAdapter {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<string>;
	write(path: string, data: string): Promise<void>;
	remove(path: string): Promise<void>;
	copy(from: string, to: string): Promise<void>;
	mkdir(path: string): Promise<void>;
	list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

/** In-memory adapter for tests. `copy` overwrites, as Obsidian's does not, so callers must remove first. */
export class MemoryAdapter implements FileAdapter {
	readonly files = new Map<string, string>();
	private readonly folders = new Set<string>();

	exists(path: string): Promise<boolean> {
		return Promise.resolve(this.files.has(path) || this.folders.has(path));
	}

	read(path: string): Promise<string> {
		const data = this.files.get(path);
		return data === undefined ? Promise.reject(new Error(`ENOENT: ${path}`)) : Promise.resolve(data);
	}

	write(path: string, data: string): Promise<void> {
		this.files.set(path, data);
		return Promise.resolve();
	}

	remove(path: string): Promise<void> {
		this.files.delete(path);
		return Promise.resolve();
	}

	copy(from: string, to: string): Promise<void> {
		const data = this.files.get(from);
		if (data === undefined) return Promise.reject(new Error(`ENOENT: ${from}`));
		if (this.files.has(to)) return Promise.reject(new Error('Destination file already exists!'));
		this.files.set(to, data);
		return Promise.resolve();
	}

	mkdir(path: string): Promise<void> {
		this.folders.add(path);
		return Promise.resolve();
	}

	list(path: string): Promise<{ files: string[]; folders: string[] }> {
		const prefix = path.endsWith('/') ? path : `${path}/`;
		const files = [...this.files.keys()].filter((f) => f.startsWith(prefix) && !f.slice(prefix.length).includes('/'));
		return Promise.resolve({ files, folders: [] });
	}
}
