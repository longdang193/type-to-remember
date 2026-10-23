/** Whether `path` is the folder itself or lies beneath it. */
export function isUnder(path: string, folder: string): boolean {
	return path === folder || path.startsWith(`${folder}/`);
}

/** The new path after renaming `from` to `to` (a file or a folder), or null if unaffected. */
export function renamedPath(path: string, from: string, to: string): string | null {
	if (path === from) return to;
	if (path.startsWith(`${from}/`)) return `${to}${path.slice(from.length)}`;
	return null;
}

/** Re-key a map after a rename. Keys equal to or under `from` move; others stay. */
export function remapKeys<T>(map: Map<string, T>, from: string, to: string): void {
	const moves: [string, string][] = [];
	for (const key of map.keys()) {
		const next = renamedPath(key, from, to);
		if (next !== null) moves.push([key, next]);
	}
	// Read every value before deleting, so a move onto a key that is also moving cannot clobber it.
	const values = moves.map(([oldKey]) => map.get(oldKey) as T);
	for (const [oldKey] of moves) map.delete(oldKey);
	moves.forEach(([, newKey], i) => map.set(newKey, values[i] as T));
}

/** Drop keys equal to or under `path`. Returns how many were removed. */
export function removeKeys<T>(map: Map<string, T>, path: string): number {
	let removed = 0;
	for (const key of [...map.keys()]) {
		if (isUnder(key, path)) {
			map.delete(key);
			removed++;
		}
	}
	return removed;
}

/** Re-key a set the same way. */
export function remapSet(set: Set<string>, from: string, to: string): void {
	const moved: string[] = [];
	for (const item of [...set]) {
		const next = renamedPath(item, from, to);
		if (next !== null) {
			set.delete(item);
			moved.push(next);
		}
	}
	for (const item of moved) set.add(item);
}
