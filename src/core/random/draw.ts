import { pickNote } from './pick';
import type { DrawContext } from './pick';
import { takeChunks } from './pick';
import type { RandomMode } from './types';
import type { Chunk } from '../types';
import type { SelectionSpec } from '../picker/selection';

export interface DrawInput {
	mode: RandomMode;
	/** 0 draws one whole note; otherwise this many chunks. */
	chunks: number;
	paths: readonly string[];
	/** Notes already drawn in the current shuffle-bag round. */
	seen: readonly string[];
	minNoteWords: number;
	ctx: DrawContext;
	/** Load a note's chunks; undefined if the note is gone. */
	load: (path: string) => Promise<readonly Chunk[] | undefined>;
}

export interface DrawResult {
	spec: SelectionSpec;
	seen: string[];
	/** Notes passed over because they were missing or too short. */
	skipped: number;
	/** Fewer chunks than asked for were available. */
	short: boolean;
}

const words = (chunks: readonly Chunk[]): number => chunks.reduce((sum, chunk) => sum + chunk.wordCount, 0);

/**
 * Draw notes by the chosen mode until there are enough chunks. A note that is missing or too short is
 * passed over and another is drawn. When several chunks are wanted, one note supplies at most a third of
 * them (rounded up) so the draw mixes notes, unless there are too few notes for that.
 */
export async function drawRandom(input: DrawInput): Promise<DrawResult> {
	const entries: SelectionSpec['entries'] = [];
	const remaining = new Set(input.paths);
	let seen = [...input.seen];
	let skipped = 0;
	let needed = input.chunks === 0 ? 1 : input.chunks;
	const cap = input.chunks === 0 ? Number.POSITIVE_INFINITY : input.paths.length >= 3 ? Math.max(1, Math.ceil(input.chunks / 3)) : input.chunks;

	while (needed > 0 && remaining.size > 0) {
		const pick = pickNote(input.mode, [...remaining], seen, input.ctx);
		if (!pick) break;
		seen = pick.seen;
		remaining.delete(pick.path);
		const chunks = await input.load(pick.path);
		if (!chunks || chunks.length === 0 || words(chunks) < input.minNoteWords) {
			skipped++;
			continue;
		}
		if (input.chunks === 0) {
			entries.push({ path: pick.path });
			needed = 0;
		} else {
			const taken = takeChunks(chunks, needed, cap, input.ctx.rng);
			entries.push({ path: pick.path, chunkIds: taken.map((chunk) => chunk.id) });
			needed -= taken.length;
		}
	}
	const inPool = new Set(input.paths);
	return { spec: { entries, source: 'random' }, seen: seen.filter((path) => inPool.has(path)), skipped, short: input.chunks > 0 && needed > 0 };
}
