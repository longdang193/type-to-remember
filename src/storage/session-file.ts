import type { SessionSummary } from '../core/types';

export const SESSION_SCHEMA_VERSION = 1;

export interface SessionFile {
	schemaVersion: number;
	sessions: SessionSummary[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Cheap shape check so one bad entry never takes down a whole month. */
export function isSessionSummary(value: unknown): value is SessionSummary {
	return (
		isRecord(value) &&
		typeof value.sessionId === 'string' &&
		typeof value.startedAt === 'string' &&
		typeof value.endedAt === 'string' &&
		typeof value.dayKey === 'string' &&
		typeof value.mode === 'string' &&
		typeof value.activeSeconds === 'number' &&
		Array.isArray(value.chunks)
	);
}

/**
 * Bring any stored shape up to the current schema.
 * v0 was a bare array of sessions; v1 wraps it with schemaVersion. Unusable input gives an empty
 * file, and entries that fail the shape check are dropped.
 */
export function migrateSessionFile(raw: unknown): SessionFile {
	let sessions: unknown[] = [];
	if (Array.isArray(raw)) sessions = raw;
	else if (isRecord(raw) && Array.isArray(raw.sessions)) sessions = raw.sessions;
	return { schemaVersion: SESSION_SCHEMA_VERSION, sessions: sessions.filter(isSessionSummary) };
}
