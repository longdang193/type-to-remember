import type { PathResolver } from '../stats/aliases';
import type { SessionSummary } from '../types';

export interface NoteHistory {
	/** When the note was last practised (ms). */
	lastAt: number;
	/** Mean accuracy of its chunks in that session, 0 to 1. */
	lastAccuracy: number;
}

const DAY_MS = 86_400_000;
const FLOOR = 0.15;
const AGE_WEIGHT = 0.5;
const WEAK_WEIGHT = 0.35;
const AGE_CAP_DAYS = 30;

/** Last practice per note from sessions that count. Stands in for the scheduler until Phase 6. */
export function noteHistory(sessions: readonly SessionSummary[], resolve: PathResolver): Map<string, NoteHistory> {
	const out = new Map<string, NoteHistory>();
	for (const session of sessions) {
		if (!session.qualifies || session.source === 'drill') continue;
		const ended = Date.parse(session.endedAt);
		if (Number.isNaN(ended)) continue;
		const byNote = new Map<string, number[]>();
		for (const chunk of session.chunks) {
			const path = resolve(chunk.notePath, ended);
			const list = byNote.get(path) ?? [];
			list.push(chunk.accuracy);
			byNote.set(path, list);
		}
		for (const [path, accuracies] of byNote) {
			const previous = out.get(path);
			if (previous && previous.lastAt >= ended) continue;
			out.set(path, { lastAt: ended, lastAccuracy: accuracies.reduce((a, b) => a + b, 0) / accuracies.length });
		}
	}
	return out;
}

/**
 * How likely a note is to be drawn in weighted mode: never practised is 1; otherwise a floor (so every
 * note can appear) plus how long since it was practised and how weak the last attempt was.
 */
export function noteWeight(history: NoteHistory | undefined, nowMs: number): number {
	if (!history) return 1;
	const days = Math.max(0, (nowMs - history.lastAt) / DAY_MS);
	const weak = 1 - Math.min(1, Math.max(0, history.lastAccuracy));
	return FLOOR + AGE_WEIGHT * Math.min(days / AGE_CAP_DAYS, 1) + WEAK_WEIGHT * weak;
}

export interface NoteSchedule {
	/** 0 to 1, from the schedule: how well the note is known (chunks never typed count as 0). */
	strength: number;
	dueChunks: number;
	totalChunks: number;
}

/**
 * Weighted mode, once there is a schedule: a note never reviewed is 1; otherwise a floor plus how weak the
 * note is and how many of its chunks are due, so weak and overdue notes come up more but every note can.
 */
export function scheduleWeight(info: NoteSchedule | undefined): number {
	if (!info) return 1;
	const weak = 1 - Math.min(1, Math.max(0, info.strength));
	const due = info.totalChunks === 0 ? 0 : Math.min(1, info.dueChunks / info.totalChunks);
	return FLOOR + AGE_WEIGHT * weak + WEAK_WEIGHT * due;
}
