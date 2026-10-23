import type { App } from 'obsidian';
import { dueByNote, dueChunks, weakChunks } from '../core/schedule/due';
import type { DueChunk, NoteDue } from '../core/schedule/due';
import { noteSessionGrades, suggestLevel } from '../core/schedule/levels';
import type { LevelSuggestion } from '../core/schedule/levels';
import { replaySessions } from '../core/schedule/replay';
import type { Replay } from '../core/schedule/replay';
import { sm2 } from '../core/schedule/sm2';
import { noteStrength } from '../core/schedule/strength';
import type { NoteStrength } from '../core/schedule/strength';
import type { SelectionSpec } from '../core/picker/selection';
import { dayStartMinutes, toExtractOptions } from '../core/settings';
import { dayKey } from '../core/stats/day';
import type { SessionSummary } from '../core/types';
import type { AliasLog } from '../storage/alias-log';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import type { NoteChunks } from './note-chunks';

export interface ScheduleDeps {
	now(): number;
	tzOffsetMinutes(at: Date): number;
}

export interface ScheduleView {
	replay: Replay;
	today: string;
	/** Chunk ids each reviewed note has now. */
	currentIds: Map<string, Set<string>>;
	due: DueChunk[];
	weak: { chunkId: string; notePath: string; ease: number; lapses: number }[];
	byNote: NoteDue[];
	strength: Map<string, NoteStrength>;
}

/**
 * Spaced-repetition state for the views. The schedule is not stored: it is worked out by replaying the
 * session history, so it is always in step with the session files, on every device.
 */
export class ScheduleService {
	private cached: Promise<ScheduleView> | null = null;
	private readonly listeners = new Set<() => void>();

	constructor(
		private readonly app: App,
		private readonly noteChunks: NoteChunks,
		private readonly history: SessionHistory,
		private readonly aliases: AliasLog,
		private readonly settings: SettingsStore,
		private readonly deps: ScheduleDeps,
	) {
		history.onChange(() => this.invalidate());
		aliases.onChange(() => this.invalidate());
	}

	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Forget what was worked out; the next read replays again. */
	invalidate(): void {
		this.cached = null;
		for (const listener of this.listeners) listener();
	}

	today(): string {
		const at = new Date(this.deps.now());
		return dayKey(at, dayStartMinutes(this.settings.get()), this.deps.tzOffsetMinutes(at));
	}

	view(): Promise<ScheduleView> {
		this.cached ??= this.compute();
		return this.cached;
	}

	private async compute(): Promise<ScheduleView> {
		const [sessions, resolve] = await Promise.all([this.history.loadAll(), this.aliases.resolver()]);
		const replay = replaySessions(sessions, sm2, resolve);
		const today = this.today();

		// Only the notes that have a schedule need their current chunks.
		const paths = new Set<string>();
		for (const record of replay.chunks.values()) paths.add(record.notePath);
		const options = toExtractOptions(this.settings.get());
		const currentIds = new Map<string, Set<string>>();
		for (const path of paths) {
			const file = this.app.vault.getFileByPath(path);
			if (!file) continue;
			try {
				currentIds.set(path, new Set((await this.noteChunks.chunksFor(file, options)).map((chunk) => chunk.id)));
			} catch (error) {
				console.error('[type-to-remember] could not read a note for the schedule', error);
			}
		}

		const due = dueChunks(replay.chunks, currentIds, sm2, today);
		const weak = weakChunks(replay.chunks, currentIds, today);
		const strength = new Map<string, NoteStrength>();
		for (const [path, ids] of currentIds) strength.set(path, noteStrength([...ids], replay.chunks, sm2, today));
		return { replay, today, currentIds, due, weak, byNote: dueByNote(due, weak), strength };
	}

	/** What to practise now: the most overdue chunks, grouped by note, up to the session limit. */
	async dueSelection(): Promise<SelectionSpec | null> {
		const { due } = await this.view();
		if (due.length === 0) return null;
		const limit = this.settings.get().dueSessionChunks;
		const byPath = new Map<string, string[]>();
		for (const item of due.slice(0, limit)) {
			const list = byPath.get(item.notePath) ?? [];
			list.push(item.chunkId);
			byPath.set(item.notePath, list);
		}
		return { entries: [...byPath].map(([path, chunkIds]) => ({ path, chunkIds })) };
	}

	/** The due chunks of one note, as a selection. */
	async dueSelectionFor(path: string): Promise<SelectionSpec | null> {
		const { due } = await this.view();
		const ids = due.filter((d) => d.notePath === path).map((d) => d.chunkId);
		return ids.length === 0 ? null : { entries: [{ path, chunkIds: ids }] };
	}

	/** A level suggestion after a session, when it covered a single note. */
	async suggestionFor(summary: SessionSummary): Promise<LevelSuggestion | null> {
		const paths = new Set(summary.chunks.map((c) => c.notePath));
		if (paths.size !== 1) return null;
		const [path] = [...paths];
		if (path === undefined) return null;
		const { replay } = await this.view();
		const level = summary.level;
		const resolved = [...replay.chunks.values()].find((r) => summary.chunks.some((c) => c.chunkId === r.chunkId))?.notePath ?? path;
		return suggestLevel(level, noteSessionGrades(replay.reviews, resolved, level));
	}
}
