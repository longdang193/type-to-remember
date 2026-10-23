import type { ChunkRecord, Scheduler } from './types';

export interface NoteStrength {
	/** 0 to 1: the mean chance of recalling each chunk. Chunks never typed count as 0. */
	strength: number;
	/** Chunks with a schedule. */
	learned: number;
	total: number;
}

/** How well a note is known, from the schedule of the chunks it has now. */
export function noteStrength(
	chunkIds: readonly string[],
	records: ReadonlyMap<string, ChunkRecord>,
	scheduler: Scheduler,
	day: string,
): NoteStrength {
	if (chunkIds.length === 0) return { strength: 0, learned: 0, total: 0 };
	let sum = 0;
	let learned = 0;
	for (const id of chunkIds) {
		const record = records.get(id);
		if (!record) continue;
		learned += 1;
		sum += scheduler.retrievability(record, day);
	}
	return { strength: sum / chunkIds.length, learned, total: chunkIds.length };
}
