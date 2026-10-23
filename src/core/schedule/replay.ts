import type { PathResolver } from '../stats/aliases';
import type { SessionSummary } from '../types';
import { gradeChunk } from './grade';
import type { ChunkRecord, Grade, Scheduler } from './types';

/** One counted review of a chunk, kept so level suggestions can look back. */
export interface ReviewEntry {
	chunkId: string;
	notePath: string;
	sessionId: string;
	endedMs: number;
	day: string;
	grade: Grade;
	level: number;
}

export interface Replay {
	/** The state of every chunk that has been reviewed. */
	chunks: Map<string, ChunkRecord>;
	/** Every review that moved a chunk's schedule, oldest first. */
	reviews: ReviewEntry[];
}

/**
 * Work out each chunk's schedule by replaying every session in time order. Nothing is stored: the
 * session files are the record, so two devices that have synced the same files agree exactly.
 *
 * Only chunks that were typed to the end count. A chunk is updated once per day, except that an
 * Again always counts. Sessions saved before the `completed` flag existed count as completed.
 */
export function replaySessions(sessions: readonly SessionSummary[], scheduler: Scheduler, resolve: PathResolver): Replay {
	const ordered = sessions
		.map((session) => ({ session, ended: Date.parse(session.endedAt) }))
		// A key drill is practice on words, not on a note's chunks, so it never moves a schedule.
		.filter((item) => !Number.isNaN(item.ended) && item.session.source !== 'drill')
		.sort((a, b) => a.ended - b.ended || a.session.sessionId.localeCompare(b.session.sessionId));

	const chunks = new Map<string, ChunkRecord>();
	const reviews: ReviewEntry[] = [];
	for (const { session, ended } of ordered) {
		for (const result of session.chunks) {
			if (result.completed === false) continue;
			const grade = gradeChunk({ accuracy: result.accuracy, recallScore: result.recallScore, level: session.level });
			const previous = chunks.get(result.chunkId);
			if (previous && previous.lastDay === session.dayKey && grade !== 'again') continue;
			const notePath = resolve(result.notePath, ended);
			const next = scheduler.review(previous ?? null, grade, session.dayKey);
			chunks.set(result.chunkId, { ...next, chunkId: result.chunkId, notePath });
			reviews.push({ chunkId: result.chunkId, notePath, sessionId: session.sessionId, endedMs: ended, day: session.dayKey, grade, level: session.level });
		}
	}
	return { chunks, reviews };
}
