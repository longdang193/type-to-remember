import type { SessionSummary, Thresholds } from '../types';

/** Whether a session counts towards the heatmap and streak: enough accuracy and enough time. */
export function qualifies(
	session: Pick<SessionSummary, 'accuracy' | 'activeSeconds'>,
	thresholds: Thresholds,
): boolean {
	return session.accuracy >= thresholds.minAccuracy && session.activeSeconds >= thresholds.minSeconds;
}
