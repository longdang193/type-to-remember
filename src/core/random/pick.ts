import type { Chunk } from '../types';
import { noteWeight } from './weights';
import type { NoteHistory } from './weights';
import type { RandomMode, Rng } from './types';

export interface DrawContext {
	history: ReadonlyMap<string, NoteHistory>;
	nowMs: number;
	rng: Rng;
	/** Weight of a note in weighted mode; defaults to the history-based weight. */
	weight?: (path: string) => number;
}

/** Take one item at random, weighting by `weight` (all weights must be above zero). */
function weightedIndex(weights: readonly number[], rng: Rng): number {
	const total = weights.reduce((a, b) => a + b, 0);
	let at = rng.next() * total;
	for (let i = 0; i < weights.length; i++) {
		at -= weights[i] ?? 0;
		if (at < 0) return i;
	}
	return weights.length - 1;
}

/** Fisher–Yates shuffle into a new array. */
export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng.next() * (i + 1));
		[out[i], out[j]] = [out[j] as T, out[i] as T];
	}
	return out;
}

/**
 * Pick one note from `candidates`. In bag mode, `seen` holds the notes already drawn this round; the
 * bag starts over when every candidate has been seen. (Callers drop notes that left the pool.) Returns the pick and the updated `seen`.
 */
export function pickNote(
	mode: RandomMode,
	candidates: readonly string[],
	seen: readonly string[],
	ctx: DrawContext,
): { path: string; seen: string[] } | null {
	if (candidates.length === 0) return null;
	switch (mode) {
		case 'random':
			return { path: candidates[Math.floor(ctx.rng.next() * candidates.length)] as string, seen: [...seen] };
		case 'weighted': {
			const weights = candidates.map((path) => ctx.weight?.(path) ?? noteWeight(ctx.history.get(path), ctx.nowMs));
			return { path: candidates[weightedIndex(weights, ctx.rng)] as string, seen: [...seen] };
		}
		case 'neglected': {
			// Never practised first (in random order), then the longest since last practised.
			const order = shuffled(candidates, ctx.rng).sort((a, b) => (ctx.history.get(a)?.lastAt ?? -Infinity) - (ctx.history.get(b)?.lastAt ?? -Infinity));
			return { path: order[0] as string, seen: [...seen] };
		}
		case 'bag': {
			const taken = new Set(seen);
			let left = candidates.filter((path) => !taken.has(path));
			let used = [...seen];
			if (left.length === 0) {
				left = [...candidates];
				used = [];
			}
			const path = left[Math.floor(ctx.rng.next() * left.length)] as string;
			return { path, seen: [...used, path] };
		}
	}
}

/**
 * Choose up to `needed` chunks of one note at random, kept in the note's order. `cap` stops one
 * note supplying the whole draw.
 */
export function takeChunks(chunks: readonly Chunk[], needed: number, cap: number, rng: Rng): Chunk[] {
	const take = Math.max(0, Math.min(needed, cap, chunks.length));
	const chosen = new Set(shuffled(chunks.map((_, i) => i), rng).slice(0, take));
	return chunks.filter((_, i) => chosen.has(i));
}
