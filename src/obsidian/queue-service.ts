import { getAllTags } from 'obsidian';
import type { App, TFile } from 'obsidian';
import type { QueueDetail } from '../core/queue/table';
import { parseQueue } from '../core/queue/parse';
import { flagAction } from '../core/queue/flags';
import { computeQueue } from '../core/queue/state';
import type { QueueContext, QueuedInput } from '../core/queue/state';
import { TYPING_ACTIVITY } from '../core/queue/types';
import type { QueueEvent, QueueEventKind, QueueNote } from '../core/queue/types';
import { dayStartMinutes, toExtractOptions } from '../core/settings';
import type { PluginSettings } from '../core/settings';
import { dayKey } from '../core/stats/day';
import { nextDueDay } from '../core/queue/repeat';
import type { AliasLog } from '../storage/alias-log';
import type { QueueLog } from '../storage/queue-log';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import { earliestDue } from '../core/schedule/due';
import type { NoteChunks } from './note-chunks';
import type { ScheduleService } from './schedule-service';

export interface QueueDeps {
	now(): number;
	tzOffsetMinutes(at: Date): number;
}

const REFRESH_DELAY_MS = 300;
/** The plugin's own write to a note takes a moment to show up in the metadata cache. */
const FLAG_GRACE_MS = 30_000;
const DONE_PROPERTY = `queue_${TYPING_ACTIVITY}_done`;

/**
 * Keeps the queue up to date. The properties in your notes say what is queued (read only); the plugin's
 * own log says what has been finished. Writing to a note happens only when you add or remove a note
 * yourself, or when you have turned on "Write queue status to notes".
 */
export class QueueService {
	private notes: QueueNote[] = [];
	private timer: number | null = null;
	private running = false;
	private again = false;
	private readonly listeners = new Set<() => void>();
	private readonly finishListeners = new Set<(finished: QueueNote) => void>();
	private spaced: ScheduleService | null = null;
	private autoDue: ((path: string) => string | null) | undefined;

	constructor(
		private readonly app: App,
		private readonly noteChunks: NoteChunks,
		private readonly history: SessionHistory,
		private readonly aliases: AliasLog,
		private readonly log: QueueLog,
		private readonly settings: SettingsStore,
		private readonly deps: QueueDeps,
	) {}

	/** For `queue_repeat: auto`, which follows the spaced-repetition schedule. */
	useSchedule(schedule: ScheduleService): void {
		this.spaced = schedule;
	}

	get queue(): readonly QueueNote[] {
		return this.notes;
	}

	/** The note to practise next, if any. */
	next(after?: string): QueueNote | null {
		return this.notes.find((n) => n.state === 'waiting' && n.path !== after) ?? null;
	}

	/** What the table shows beyond the queue itself: tags, when and how often a note was finished, and its schedule. */
	async details(): Promise<Map<string, QueueDetail>> {
		const [events, resolve] = await Promise.all([this.log.loadAll(), this.aliases.resolver()]);
		const view = this.spaced ? await this.spaced.view() : null;
		const finished = new Map<string, number[]>();
		for (const e of events) {
			if (e.activity !== TYPING_ACTIVITY || e.kind !== 'finished') continue;
			const path = resolve(e.path, e.at);
			const list = finished.get(path) ?? [];
			list.push(e.at);
			finished.set(path, list);
		}
		const out = new Map<string, QueueDetail>();
		for (const note of this.notes) {
			const file = this.app.vault.getFileByPath(note.path);
			const cache = file ? this.app.metadataCache.getFileCache(file) : null;
			const times = finished.get(note.path) ?? [];
			const strength = view?.strength.get(note.path);
			out.set(note.path, {
				tags: (cache ? (getAllTags(cache) ?? []) : []).map((tag) => tag.replace(/^#/, '')),
				lastFinished: times.length > 0 ? Math.max(...times) : null,
				timesFinished: times.length,
				strength: strength && strength.learned > 0 ? strength.strength : null,
				dueChunks: view ? view.due.filter((d) => d.notePath === note.path).length : null,
			});
		}
		return out;
	}

	get(path: string): QueueNote | undefined {
		return this.notes.find((n) => n.path === path);
	}

	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Called when a queued note is recorded as finished. */
	onFinish(listener: (finished: QueueNote) => void): () => void {
		this.finishListeners.add(listener);
		return () => this.finishListeners.delete(listener);
	}

	schedule(delay = REFRESH_DELAY_MS): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			this.timer = null;
			void this.refresh();
		}, delay);
	}

	stop(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = null;
		this.listeners.clear();
		this.finishListeners.clear();
	}

	// ---- actions (each is something you asked for) -------------------------------------------

	async add(file: TFile): Promise<void> {
		const { queueProperty } = this.settings.get();
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			const current = fm[queueProperty];
			if (Array.isArray(current)) {
				if (!current.some((item) => typeof item === 'string' && item.toLowerCase() === TYPING_ACTIVITY)) current.push(TYPING_ACTIVITY);
			} else {
				fm[queueProperty] = true;
			}
		});
		await this.record('requeued', file.path);
		await this.refresh();
	}

	async remove(file: TFile): Promise<void> {
		const { queueProperty } = this.settings.get();
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			const current = fm[queueProperty];
			if (Array.isArray(current)) {
				const rest = current.filter((item) => !(typeof item === 'string' && item.toLowerCase() === TYPING_ACTIVITY));
				if (rest.length > 0) fm[queueProperty] = rest;
				else delete fm[queueProperty];
			} else {
				delete fm[queueProperty];
			}
		});
		await this.refresh();
	}

	async skip(path: string): Promise<void> {
		await this.record('skipped', path);
		await this.refresh();
	}

	/** Start a finished (or resting) note's round again. */
	async queueAgain(path: string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (file && this.get(path)?.spec.done) {
			// Clear a done mark left in the note, or it would finish the new round straight away.
			await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				fm[DONE_PROPERTY] = false;
			});
			await this.log.append([{ path, kind: 'flag', at: this.deps.now(), activity: TYPING_ACTIVITY, value: false }]);
		}
		await this.record('requeued', path);
		await this.refresh();
	}

	// ---- refresh -----------------------------------------------------------------------------

	private record(kind: QueueEventKind, path: string): Promise<void> {
		return this.log.append([{ path, kind, at: this.deps.now(), activity: TYPING_ACTIVITY }]);
	}

	async refresh(): Promise<void> {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = true;
		try {
			do {
				this.again = false;
				await this.refreshOnce();
			} while (this.again);
		} catch (error) {
			console.error('[type-to-remember] could not update the queue', error);
		} finally {
			this.running = false;
		}
		for (const listener of this.listeners) listener();
	}

	/** What the notes' properties say is queued. */
	private scan(settings: PluginSettings): { file: TFile; input: QueuedInput }[] {
		const out: { file: TFile; input: QueuedInput }[] = [];
		for (const file of this.app.vault.getMarkdownFiles()) {
			const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!fm) continue;
			const spec = parseQueue(fm[settings.queueProperty], fm[settings.queueRepeatProperty], TYPING_ACTIVITY, {
				due: fm[settings.queueDueProperty],
				done: fm[DONE_PROPERTY],
			});
			if (spec) out.push({ file, input: { path: file.path, spec, chunkIds: null } });
		}
		return out;
	}

	private context(settings: PluginSettings, events: QueueEvent[], sessions: QueueContext['sessions'], resolve: QueueContext['resolvePath']): QueueContext {
		const dayStart = dayStartMinutes(settings);
		const dayOf = (ms: number): string => {
			const at = new Date(ms);
			return dayKey(at, dayStart, this.deps.tzOffsetMinutes(at));
		};
		return {
			activity: TYPING_ACTIVITY,
			events,
			sessions,
			resolvePath: resolve,
			todayKey: dayOf(this.deps.now()),
			dayOf,
			dayStartMs: (day) => {
				const [y, m, d] = day.split('-').map(Number);
				return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 0, dayStart).getTime();
			},
			autoDue: this.autoDue,
		};
	}

	private async refreshOnce(): Promise<void> {
		const settings = this.settings.get();
		const found = this.scan(settings);
		const schedule = this.spaced && found.some((f) => f.input.spec.repeat.kind === 'auto') ? await this.spaced.view() : null;
		this.autoDue = schedule ? (path) => earliestDue([...(schedule.currentIds.get(path) ?? [])], schedule.replay.chunks) : undefined;
		const resolve = await this.aliases.resolver();
		const sessions = await this.history.loadAll();
		let events = await this.log.loadAll();

		// Notes the plugin has not seen queued yet start their first round now.
		const known = new Set(events.filter((e) => e.activity === TYPING_ACTIVITY && (e.kind === 'entered' || e.kind === 'requeued')).map((e) => resolve(e.path, e.at)));
		const fresh = found.filter((f) => !known.has(f.file.path));
		if (fresh.length > 0) {
			const at = this.deps.now();
			await this.log.append(fresh.map((f) => ({ path: f.file.path, kind: 'entered', at, activity: TYPING_ACTIVITY })));
			events = await this.log.loadAll();
		}

		const options = toExtractOptions(settings);
		for (const f of found) f.input.chunkIds = (await this.noteChunks.chunksFor(f.file, options)).map((c) => c.id);
		const ctx = this.context(settings, events, sessions, resolve);
		let notes = computeQueue(found.map((f) => f.input), ctx);

		// The done property works both ways: marking a note done there finishes it here, and clearing it starts it again.
		const flagEvents: QueueEvent[] = [];
		const clear: TFile[] = [];
		const now = this.deps.now();
		for (const f of found) {
			const note = notes.find((n) => n.path === f.file.path);
			if (!note) continue;
			const own = events.filter((e) => e.activity === TYPING_ACTIVITY && resolve(e.path, e.at) === f.file.path);
			const lastFlag = own.filter((e) => e.kind === 'flag').sort((a, b) => b.at - a.at)[0]?.value ?? false;
			const lastFinished = own.filter((e) => e.kind === 'finished').sort((a, b) => b.at - a.at)[0]?.at ?? null;
			const action = flagAction({ observed: f.input.spec.done, last: lastFlag, state: note.state, lastFinishedAt: lastFinished, now, graceMs: FLAG_GRACE_MS, mirror: settings.queueMirror });
			const event = (kind: QueueEvent['kind'], extra: Partial<QueueEvent> = {}): QueueEvent => ({ path: f.file.path, kind, at: now, activity: TYPING_ACTIVITY, ...extra });
			if (action.logFlag !== null) flagEvents.push(event('flag', { value: action.logFlag }));
			if (action.finish) flagEvents.push(event('finished', { manual: true }));
			if (action.requeue) flagEvents.push(event('requeued'));
			if (action.clearInNote) clear.push(f.file);
		}
		for (const file of clear) {
			try {
				await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
					fm[DONE_PROPERTY] = false;
				});
			} catch (error) {
				console.error('[type-to-remember] could not reset the done property in a note', error);
			}
		}
		if (flagEvents.length > 0) {
			await this.log.append(flagEvents);
			events = await this.log.loadAll();
			notes = computeQueue(found.map((f) => f.input), this.context(settings, events, sessions, resolve));
			for (const e of flagEvents) {
				const after = e.kind === 'finished' ? notes.find((n) => n.path === e.path) : undefined;
				if (after) for (const listener of this.finishListeners) listener(after);
			}
		}

		// Record notes whose every chunk has now been typed.
		const complete = notes.filter((n) => n.complete);
		if (complete.length > 0) {
			const at = this.deps.now();
			await this.log.append(complete.map((n) => ({ path: n.path, kind: 'finished', at, activity: TYPING_ACTIVITY })));
			events = await this.log.loadAll();
			notes = computeQueue(found.map((f) => f.input), this.context(settings, events, sessions, resolve));
			for (const n of complete) {
				const after = notes.find((x) => x.path === n.path);
				const file = found.find((f) => f.file.path === n.path)?.file;
				if (settings.queueMirror && file && after) await this.mirror(file, after, ctx.dayOf(at));
				if (after) for (const listener of this.finishListeners) listener(after);
			}
		}
		this.notes = notes;
	}

	/** Optional, off by default: copy the status into the note's properties. */
	private async mirror(file: TFile, note: QueueNote, finishedDay: string): Promise<void> {
		const due = nextDueDay(note.spec.repeat, finishedDay);
		try {
			await this.log.append([{ path: file.path, kind: 'flag', at: this.deps.now(), activity: TYPING_ACTIVITY, value: true }]);
			await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				fm[DONE_PROPERTY] = true;
				fm[`queue_${TYPING_ACTIVITY}_last`] = finishedDay;
				if (due) fm[`queue_${TYPING_ACTIVITY}_next`] = due;
				else delete fm[`queue_${TYPING_ACTIVITY}_next`];
			});
		} catch (error) {
			console.error('[type-to-remember] could not write queue status to a note', error);
		}
	}
}
