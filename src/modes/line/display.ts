import type { Preset } from '../../core/types';
import type { LineSnapshot } from './session';

/** One decimal, rounded down, so a single mistake never reads as 100%. */
export function formatPercent(value: number): string {
	return `${Math.floor(value * 1000) / 10}%`;
}

/** m:ss, rounding partial seconds up so a countdown never shows 0:00 early. */
export function formatTime(seconds: number): string {
	const whole = Math.max(0, Math.ceil(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** What the clock shows: time left for a time limit, time spent otherwise. */
export function clockSeconds(preset: Preset, activeSeconds: number): number {
	return preset.kind === 'time' ? Math.max(0, preset.seconds - activeSeconds) : Math.floor(activeSeconds);
}

/** Progress text: chunk position, plus words against the target for a word limit. */
export function progressText(
	preset: Preset,
	snap: Pick<LineSnapshot, 'chunkIndex' | 'chunksDone' | 'chunkCount' | 'wordsDone'>,
): string {
	const position = Math.min(Math.max(snap.chunkIndex + 1, 0), snap.chunkCount);
	const chunk = `Chunk ${position} of ${snap.chunkCount}`;
	if (preset.kind !== 'words') return chunk;
	return `${chunk} · ${Math.min(snap.wordsDone, preset.count)} of ${preset.count} words`;
}
