import type { Chunk, SessionSummary } from '../types';

export type NoteStatus = 'new' | 'practised' | 'updated';

export interface NoteStatusInfo {
	status: NoteStatus;
	/** Current chunks that have never been typed. */
	newChunks: number;
}

/**
 * New: nothing in this note was ever typed. Updated: some chunk you typed has since changed or gone
 * AND there is now a chunk you have not typed (an edit, not just a deletion). Otherwise practised.
 * Null while the note's chunks are not loaded yet and the answer needs them.
 */
export function noteStatus(
	chunks: readonly Chunk[] | undefined,
	practised: ReadonlySet<string> | undefined,
): NoteStatusInfo | null {
	if (!practised || practised.size === 0) return { status: 'new', newChunks: chunks?.length ?? 0 };
	if (!chunks) return null;
	const current = new Set(chunks.map((chunk) => chunk.id));
	const newChunks = chunks.filter((chunk) => !practised.has(chunk.id)).length;
	let goneBefore = false;
	for (const id of practised) {
		if (!current.has(id)) {
			goneBefore = true;
			break;
		}
	}
	return { status: goneBefore && newChunks > 0 ? 'updated' : 'practised', newChunks };
}

/**
 * Chunk ids typed in qualifying sessions, per note. `resolvePath` follows renames so a renamed
 * note keeps its history.
 */
export function practisedChunkIds(
	sessions: readonly SessionSummary[],
	resolvePath: (path: string, atMs: number) => string = (path) => path,
): Map<string, Set<string>> {
	const out = new Map<string, Set<string>>();
	for (const session of sessions) {
		if (!session.qualifies || session.source === 'drill') continue;
		const at = Date.parse(session.endedAt);
		for (const chunk of session.chunks) {
			const path = resolvePath(chunk.notePath, Number.isNaN(at) ? 0 : at);
			let ids = out.get(path);
			if (!ids) {
				ids = new Set();
				out.set(path, ids);
			}
			ids.add(chunk.chunkId);
		}
	}
	return out;
}
