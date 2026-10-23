import { diffDays } from '../stats/calendar';
import type { ChunkRecord, Scheduler } from './types';

export interface DueChunk {
	chunkId: string;
	notePath: string;
	dueDay: string;
	/** Days past the due day (0 on the day itself). */
	overdueDays: number;
	retrievability: number;
}

/** Ease at or below this, or two lapses, marks a chunk as weak. */
export const WEAK_EASE = 1.8;
export const WEAK_LAPSES = 2;

export function isWeak(record: ChunkRecord): boolean {
	return record.ease <= WEAK_EASE || record.lapses >= WEAK_LAPSES;
}

/**
 * Chunks due on or before `day`, most overdue first. Only chunks the note still has count, so a chunk
 * whose text was edited away no longer shows up. Chunks never typed are not due; they are "new".
 */
export function dueChunks(
	records: ReadonlyMap<string, ChunkRecord>,
	currentIds: ReadonlyMap<string, ReadonlySet<string>>,
	scheduler: Scheduler,
	day: string,
): DueChunk[] {
	const out: DueChunk[] = [];
	for (const [path, ids] of currentIds) {
		for (const id of ids) {
			const record = records.get(id);
			if (!record || record.dueDay > day) continue;
			out.push({
				chunkId: id,
				notePath: path,
				dueDay: record.dueDay,
				overdueDays: diffDays(day, record.dueDay),
				retrievability: scheduler.retrievability(record, day),
			});
		}
	}
	return out.sort((a, b) => b.overdueDays - a.overdueDays || a.retrievability - b.retrievability || a.chunkId.localeCompare(b.chunkId));
}

/** Weak chunks that are not already due. */
export function weakChunks(
	records: ReadonlyMap<string, ChunkRecord>,
	currentIds: ReadonlyMap<string, ReadonlySet<string>>,
	day: string,
): { chunkId: string; notePath: string; ease: number; lapses: number }[] {
	const out: { chunkId: string; notePath: string; ease: number; lapses: number }[] = [];
	for (const [path, ids] of currentIds) {
		for (const id of ids) {
			const record = records.get(id);
			if (record && record.dueDay > day && isWeak(record)) out.push({ chunkId: id, notePath: path, ease: record.ease, lapses: record.lapses });
		}
	}
	return out.sort((a, b) => a.ease - b.ease || b.lapses - a.lapses || a.chunkId.localeCompare(b.chunkId));
}

export interface NoteDue {
	path: string;
	due: number;
	weak: number;
	/** The most overdue chunk, in days. */
	overdueDays: number;
}

/** Due and weak counts per note, notes with something to do only, most overdue first. */
export function dueByNote(due: readonly DueChunk[], weak: readonly { notePath: string }[]): NoteDue[] {
	const notes = new Map<string, NoteDue>();
	const get = (path: string): NoteDue => {
		let n = notes.get(path);
		if (!n) {
			n = { path, due: 0, weak: 0, overdueDays: 0 };
			notes.set(path, n);
		}
		return n;
	};
	for (const d of due) {
		const n = get(d.notePath);
		n.due += 1;
		n.overdueDays = Math.max(n.overdueDays, d.overdueDays);
	}
	for (const w of weak) get(w.notePath).weak += 1;
	return [...notes.values()].sort((a, b) => b.due - a.due || b.overdueDays - a.overdueDays || b.weak - a.weak || a.path.localeCompare(b.path));
}

/** The earliest day any chunk of the note is due, for the queue's `auto` repeat. Null when none has a schedule. */
export function earliestDue(ids: readonly string[], records: ReadonlyMap<string, ChunkRecord>): string | null {
	let best: string | null = null;
	for (const id of ids) {
		const record = records.get(id);
		if (record && (best === null || record.dueDay < best)) best = record.dueDay;
	}
	return best;
}
