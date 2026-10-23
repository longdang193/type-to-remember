import type { SessionSummary } from '../types';

/** Pace used when there is nothing to base one on: a comfortable typing speed, in words per minute. */
export const DEFAULT_PACE_WPM = 40;
const RECENT_RACES = 10;

/** How far through a text of `chars` characters someone typing at `wpm` would be after `seconds` (0 to 1). A word is 5 characters. */
export function paceProgress(wpm: number, seconds: number, chars: number): number {
	if (!(chars > 0) || !(wpm > 0) || !(seconds > 0)) return 0;
	const typed = (wpm * 5 * seconds) / 60;
	return Math.min(1, typed / chars);
}

/** The average net speed of your most recent races that counted, or the fallback when there are none. */
export function averagePace(sessions: readonly SessionSummary[], fallback = DEFAULT_PACE_WPM): number {
	const races = sessions
		.filter((s) => s.mode === 'race' && s.qualifies && s.netWpm > 0)
		.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt))
		.slice(0, RECENT_RACES);
	if (races.length === 0) return fallback;
	return races.reduce((sum, s) => sum + s.netWpm, 0) / races.length;
}

/** The pace marker's speed: the setting if you set one, otherwise your average from earlier races. */
export function resolvePace(setting: number, sessions: readonly SessionSummary[]): number {
	return setting > 0 ? setting : Math.round(averagePace(sessions));
}
