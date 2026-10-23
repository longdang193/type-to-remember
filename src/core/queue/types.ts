/** The activity this plugin queues for. Other plugins that follow the same convention use their own name. */
export const TYPING_ACTIVITY = 'typing';

export type Repeat =
	| { kind: 'never' }
	| { kind: 'days'; days: number }
	| { kind: 'monthly' }
	/** Follows the spaced-repetition schedule; treated like "never" until that exists. */
	| { kind: 'auto' };

/** What a note's frontmatter says about the queue. Only read, never written by the plugin on its own. */
export interface QueueSpec {
	/** Lower comes first; null when the note only says `queue: true`. */
	order: number | null;
	repeat: Repeat;
	/** A fixed day (YYYY-MM-DD) before which the note waits; null when there is none. */
	due: string | null;
	/** What `queue_<activity>_done` says in the note. */
	done: boolean;
}

export type QueueEventKind = 'entered' | 'finished' | 'requeued' | 'skipped' | 'flag';

/** One line of the plugin's own queue record. */
export interface QueueEvent {
	path: string;
	kind: QueueEventKind;
	/** Milliseconds since the epoch. */
	at: number;
	activity: string;
	/** For `flag` events: what the done property said when it was seen to change. */
	value?: boolean;
	/** For `finished` events: you marked it done in the note rather than typing it. */
	manual?: boolean;
}

export const QUEUE_EVENT_KINDS: readonly QueueEventKind[] = ['entered', 'finished', 'requeued', 'skipped', 'flag'];

export function isQueueEvent(value: unknown): value is QueueEvent {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.path === 'string' &&
		typeof v.activity === 'string' &&
		typeof v.at === 'number' &&
		Number.isFinite(v.at) &&
		(v.value === undefined || typeof v.value === 'boolean') &&
		(v.manual === undefined || typeof v.manual === 'boolean') &&
		QUEUE_EVENT_KINDS.some((kind) => kind === v.kind)
	);
}

/**
 * waiting: still to do. scheduled: not before its fixed date. resting: finished, comes back on its
 * due day. done: finished, no repeat.
 */
export type QueueState = 'waiting' | 'scheduled' | 'resting' | 'done';

export interface QueueNote {
	path: string;
	spec: QueueSpec;
	state: QueueState;
	/** The day a scheduled note starts or a resting note returns; null otherwise. */
	dueDay: string | null;
	/** Waiting, and its fixed date has passed. */
	overdue: boolean;
	/** The finish was marked in the note, not typed. */
	marked: boolean;
	/** When the current round started (ms); null until the plugin has recorded the note as queued. */
	cycleStart: number | null;
	typed: number;
	total: number;
	/** Every chunk was typed this round, but the finish has not been recorded yet. */
	complete: boolean;
}
