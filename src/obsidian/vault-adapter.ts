import type { DataAdapter } from 'obsidian';
import type { FileAdapter } from '../storage/adapter';

/** Wrap Obsidian's DataAdapter as the small FileAdapter the storage layer uses. */
export function toFileAdapter(adapter: DataAdapter): FileAdapter {
	return {
		exists: (path) => adapter.exists(path),
		read: (path) => adapter.read(path),
		write: (path, data) => adapter.write(path, data),
		remove: (path) => adapter.remove(path),
		copy: (from, to) => adapter.copy(from, to),
		mkdir: (path) => adapter.mkdir(path),
		list: (path) => adapter.list(path),
	};
}
