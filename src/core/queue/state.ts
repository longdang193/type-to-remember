import { addDays } from '../stats/calendar';
import { nextDueDay } from './repeat';
import type { QueueEvent, QueueNote, QueueSpec } from './types';
import type { SessionSummary } from '../types';

export interface QueuedInput {
	path: string;
	spec: QueueSpec;
	/** Ids of the note's chunks as they are now; null while they are not loaded. */
	chunkIds: readonly string[] | null;
}

export interface QueueContext {
	activity: string;
	events: readonly QueueEvent[];
	sessions: readonly SessionSummary[];
	resolvePath: (path: string, atMs: number) => string;
	todayKey: string;
	/** The local day a time falls on. */
	dayOf: (ms: number) => string;
	/** When a local day begins, in ms. */
	dayStartMs: (day: string) => number;
	/** For `queue_repeat: auto`: the earliest day a chunk of the note is due, from the schedule. */
	autoDue?: (path: string) => string | null;
}

function latest(events: readonly QueueEvent[], kinds: readonly QueueEvent['kind'][]): number | null {
	let at: number | null = null;
	for (const event of events) if (kinds.includes(event.kind) && (at === null || event.at > at)) at = event.at;
	return at;
}

/** Chunk ids typed in qualifying sessions that ended after `since`, for one note. */
export function typedSince(sessions: readonly SessionSummary[], resolve: (path: string, atMs: number) => string, path: string, since: number): Set<string> {
	const out = new Set<string>();
	for (const session of sessions) {
		if (!session.qualifies) continue;
		const ended = Date.parse(session.endedAt);
		if (Number.isNaN(ended) || ended <= since) continue;
		for (const chunk of session.chunks) if (resolve(chunk.notePath, ended) === path) out.add(chunk.chunkId);
	}
	return out;
}

/**
 * The day a finished note comes back. `auto` follows the schedule (the earliest chunk due), but never
 * on or before the day it was finished, or the note would finish again at once.
 */
function nextReturn(input: QueuedInput, ctx: QueueContext, finishedDay: string): string | null {
	if (input.spec.repeat.kind !== 'auto') return nextDueDay(input.spec.repeat, finishedDay);
	const due = ctx.autoDue?.(input.path) ?? null;
	if (due === null) return null;
	return due > finishedDay ? due : addDays(finishedDay, 1);
}

/** Where one note stands in the queue. */
export function queueNote(input: QueuedInput, own: readonly QueueEvent[], ctx: QueueContext): QueueNote {
	const { due } = input.spec;
	const total = input.chunkIds?.length ?? 0;
	const base = { path: input.path, spec: input.spec, total, overdue: false, marked: false };
	const scheduled = due !== null && ctx.todayKey < due;
	const entered = latest(own, ['entered', 'requeued']);
	if (entered === null) {
		const state = scheduled ? 'scheduled' : 'waiting';
		return { ...base, state, dueDay: scheduled ? due : null, cycleStart: null, typed: 0, complete: false, overdue: !scheduled && due !== null };
	}

	let cycleStart = entered;
	let finishedAt = latest(own.filter((e) => e.at >= entered), ['finished']);
	// A fixed date later than the finish starts a new round on that date.
	if (due !== null && (finishedAt === null || due > ctx.dayOf(finishedAt))) {
		if (finishedAt !== null) finishedAt = null;
		cycleStart = Math.max(cycleStart, ctx.dayStartMs(due));
	}
	if (scheduled) return { ...base, state: 'scheduled', dueDay: due, cycleStart, typed: 0, complete: false };

	if (finishedAt !== null) {
		const marked = own.some((e) => e.kind === 'finished' && e.at === finishedAt && e.manual === true);
		const next = nextReturn(input, ctx, ctx.dayOf(finishedAt));
		if (next === null) return { ...base, marked, state: 'done', dueDay: null, cycleStart, typed: total, complete: false };
		if (ctx.todayKey < next) return { ...base, marked, state: 'resting', dueDay: next, cycleStart, typed: total, complete: false };
		cycleStart = Math.max(cycleStart, ctx.dayStartMs(next));
	}

	const typed = input.chunkIds ? typedSince(ctx.sessions, ctx.resolvePath, input.path, cycleStart) : new Set<string>();
	const count = input.chunkIds ? input.chunkIds.filter((id) => typed.has(id)).length : 0;
	const complete = input.chunkIds !== null && input.chunkIds.length > 0 && count === input.chunkIds.length;
	const overdue = due !== null && ctx.todayKey > due && finishedAt === null;
	return { ...base, state: 'waiting', dueDay: null, cycleStart, typed: count, complete, overdue };
}

/** Skipped notes go behind the others; then numbered notes by number, then the rest by path. */
export function sortWaiting(notes: readonly QueueNote[], events: readonly QueueEvent[], activity: string): QueueNote[] {
	const skippedAt = (note: QueueNote): number => {
		let at = 0;
		for (const e of events) {
			if (e.kind === 'skipped' && e.activity === activity && e.path === note.path && e.at > (note.cycleStart ?? 0)) at = Math.max(at, e.at);
		}
		return at;
	};
	const keyed = notes.map((note) => ({ note, skipped: skippedAt(note) }));
	keyed.sort((a, b) => {
		if ((a.skipped > 0) !== (b.skipped > 0)) return a.skipped > 0 ? 1 : -1;
		const ao = a.note.spec.order ?? Number.POSITIVE_INFINITY;
		const bo = b.note.spec.order ?? Number.POSITIVE_INFINITY;
		if (ao !== bo) return ao < bo ? -1 : 1;
		if (a.skipped !== b.skipped) return a.skipped - b.skipped;
		return a.note.path.localeCompare(b.note.path);
	});
	return keyed.map((k) => k.note);
}

/** Every queued note's state; waiting notes come first, in the order to practise them. */
export function computeQueue(inputs: readonly QueuedInput[], ctx: QueueContext): QueueNote[] {
	const mine = ctx.events
		.filter((e) => e.activity === ctx.activity)
		.map((e) => ({ ...e, path: ctx.resolvePath(e.path, e.at) }));
	const notes = inputs.map((input) => queueNote(input, mine.filter((e) => e.path === input.path), ctx));
	const scheduledNotes = notes.filter((n) => n.state === 'scheduled').sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? '') || a.path.localeCompare(b.path));
	const waiting = sortWaiting(notes.filter((n) => n.state === 'waiting'), mine, ctx.activity);
	const resting = notes.filter((n) => n.state === 'resting').sort((a, b) => (a.dueDay ?? '').localeCompare(b.dueDay ?? '') || a.path.localeCompare(b.path));
	const done = notes.filter((n) => n.state === 'done').sort((a, b) => a.path.localeCompare(b.path));
	return [...waiting, ...scheduledNotes, ...resting, ...done];
}
