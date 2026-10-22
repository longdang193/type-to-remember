import type { SessionSummary } from '../core/types';
import type { FileAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';
import { migrateSessionFile } from './session-file';
import type { SessionFile } from './session-file';

/** "2026-10" from a day key like "2026-10-22". */
export function monthOf(dayKey: string): string {
	return dayKey.slice(0, 7);
}

/**
 * Per-device monthly session files: `sessions/YYYY-MM.<deviceId>.json`. Each device writes only its
 * own file, so a sync service never sees two devices change the same file. Loading merges all of
 * a month's files by sessionId.
 */
export class SessionLog {
	private queue: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly adapter: FileAdapter,
		/** The plugin folder; session files live in its `sessions` subfolder. */
		private readonly baseDir: string,
		private readonly deviceId: string,
	) {}

	private get dir(): string {
		return `${this.baseDir}/sessions`;
	}

	private ownPath(month: string): string {
		return `${this.dir}/${month}.${this.deviceId}.json`;
	}

	/** Append one summary to this device's file for the session's month. Writes are serialised. */
	append(summary: SessionSummary): Promise<void> {
		const run = this.queue.then(() => this.appendNow(summary));
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async appendNow(summary: SessionSummary): Promise<void> {
		if (!(await this.adapter.exists(this.dir))) await this.adapter.mkdir(this.dir);
		const path = this.ownPath(monthOf(summary.dayKey));
		const file = await this.readFile(path);
		if (file.sessions.some((s) => s.sessionId === summary.sessionId)) return;
		file.sessions.push(summary);
		await writeJsonSafely(this.adapter, path, file);
	}

	private async readFile(path: string): Promise<SessionFile> {
		const { value } = await readJsonSafely(this.adapter, path);
		return migrateSessionFile(value);
	}

	/** Every session for a month across all devices, merged by sessionId and sorted by start time. */
	async loadMonth(month: string): Promise<SessionSummary[]> {
		if (!(await this.adapter.exists(this.dir))) return [];
		const { files } = await this.adapter.list(this.dir);
		const pattern = new RegExp(`/${month}\\.[\\w-]+\\.json$`);
		const merged = new Map<string, SessionSummary>();
		for (const path of files.filter((f) => pattern.test(f))) {
			for (const session of (await this.readFile(path)).sessions) {
				if (!merged.has(session.sessionId)) merged.set(session.sessionId, session);
			}
		}
		return [...merged.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	}
}
