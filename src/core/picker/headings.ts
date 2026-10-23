import type { Chunk } from '../types';
import { HEADING_SEPARATOR } from './types';

export interface HeadingNode {
	/** Full heading path, e.g. ["Networking", "TCP"]. */
	path: string[];
	label: string;
	/** Chunks under this heading, including those under its sub-headings. */
	chunkCount: number;
	words: number;
	children: HeadingNode[];
}

export const headingKey = (path: readonly string[]): string => path.join(HEADING_SEPARATOR);
export const parseHeadingKey = (key: string): string[] => key.split(HEADING_SEPARATOR);

/** Whether `path` is `prefix` or lies beneath it. */
export function startsWithPath(path: readonly string[], prefix: readonly string[]): boolean {
	return prefix.length <= path.length && prefix.every((part, i) => path[i] === part);
}

/**
 * The headings of a note as a nested tree, taken from its chunks so each heading always matches
 * something that can be practised. Counts include everything beneath a heading.
 */
export function headingTree(chunks: readonly Chunk[]): HeadingNode[] {
	const roots: HeadingNode[] = [];
	for (const chunk of chunks) {
		let level = roots;
		chunk.headingPath.forEach((label, depth) => {
			let node = level.find((n) => n.label === label);
			if (!node) {
				node = { path: chunk.headingPath.slice(0, depth + 1), label, chunkCount: 0, words: 0, children: [] };
				level.push(node);
			}
			node.chunkCount += 1;
			node.words += chunk.wordCount;
			level = node.children;
		});
	}
	return roots;
}

/** Chunks that sit under a heading (or all of them when no heading is given). */
export function chunksUnder(chunks: readonly Chunk[], headingPath: readonly string[]): Chunk[] {
	return chunks.filter((chunk) => startsWithPath(chunk.headingPath, headingPath));
}
