import type { QueueState } from './types';

/**
 * The done property in a note (`queue_typing_done`) works both ways. A change from not done to done
 * marks a waiting note finished; a change back (or deleting it) starts the round again. The plugin
 * remembers the last value it saw, so a stale value left over from an earlier round does nothing.
 */
export interface FlagInput {
	/** What the note says now. */
	observed: boolean;
	/** The last value the plugin recorded. */
	last: boolean;
	state: QueueState;
	/** When this note's latest finish was recorded. */
	lastFinishedAt: number | null;
	now: number;
	/** The plugin's own write to the note takes a moment to show up; changes inside this window are left alone. */
	graceMs: number;
	/** The plugin is allowed to write the done property. */
	mirror: boolean;
}

export interface FlagAction {
	/** Record this value as the last one seen. */
	logFlag: boolean | null;
	/** Record a finish that you marked in the note. */
	finish: boolean;
	/** Start the round again. */
	requeue: boolean;
	/** Set the done property back to false in the note (a new round began and it still says true). */
	clearInNote: boolean;
}

const NOTHING: FlagAction = { logFlag: null, finish: false, requeue: false, clearInNote: false };

export function flagAction(input: FlagInput): FlagAction {
	const { observed, last, state } = input;
	if (observed === last) {
		return observed && state === 'waiting' && input.mirror ? { ...NOTHING, logFlag: false, clearInNote: true } : NOTHING;
	}
	if (observed) return { ...NOTHING, logFlag: true, finish: state === 'waiting' };
	// The property went from true to false or was deleted.
	const recent = input.lastFinishedAt !== null && input.now - input.lastFinishedAt < input.graceMs;
	if (recent && (state === 'done' || state === 'resting')) return NOTHING;
	return { ...NOTHING, logFlag: false, requeue: state === 'done' || state === 'resting' };
}
