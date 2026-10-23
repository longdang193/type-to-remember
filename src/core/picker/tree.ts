import type { FolderNode, NoteRecord } from './types';

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural, case-insensitive order: "note 2" before "note 10". */
export function naturalCompare(a: string, b: string): number {
	return collator.compare(a, b);
}

export function makeRecord(path: string, optIn: NoteRecord['optIn']): NoteRecord {
	const slash = path.lastIndexOf('/');
	const file = slash >= 0 ? path.slice(slash + 1) : path;
	return {
		path,
		name: file.replace(/\.md$/i, ''),
		folder: slash >= 0 ? path.slice(0, slash) : '',
		optIn,
	};
}

/** Folder tree of the given notes. Folders come first, then notes, each in natural order. */
export function buildFolderTree(notes: Iterable<NoteRecord>): FolderNode {
	const root: FolderNode = { path: '', name: '', folders: [], notes: [] };
	const byPath = new Map<string, FolderNode>([['', root]]);

	const folderFor = (path: string): FolderNode => {
		const existing = byPath.get(path);
		if (existing) return existing;
		const slash = path.lastIndexOf('/');
		const parent = folderFor(slash >= 0 ? path.slice(0, slash) : '');
		const node: FolderNode = { path, name: slash >= 0 ? path.slice(slash + 1) : path, folders: [], notes: [] };
		parent.folders.push(node);
		byPath.set(path, node);
		return node;
	};

	for (const note of notes) folderFor(note.folder).notes.push(note);

	const sort = (node: FolderNode): void => {
		node.folders.sort((a, b) => naturalCompare(a.name, b.name));
		node.notes.sort((a, b) => naturalCompare(a.name, b.name));
		node.folders.forEach(sort);
	};
	sort(root);
	return root;
}

/** Every note under a folder, in display order. */
export function descendantNotes(folder: FolderNode): NoteRecord[] {
	const out: NoteRecord[] = [];
	const walk = (node: FolderNode): void => {
		for (const sub of node.folders) walk(sub);
		out.push(...node.notes);
	};
	walk(folder);
	return out;
}

/** Note paths in the order the tree shows them (folders first at every level). */
export function treeOrder(root: FolderNode): string[] {
	return descendantNotes(root).map((note) => note.path);
}

export function findFolder(root: FolderNode, path: string): FolderNode | null {
	if (path === '') return root;
	let node: FolderNode | undefined = root;
	let prefix = '';
	for (const part of path.split('/')) {
		prefix = prefix === '' ? part : `${prefix}/${part}`;
		node = node.folders.find((f) => f.path === prefix);
		if (!node) return null;
	}
	return node;
}
