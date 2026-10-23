import type { TypingStyle } from '../core/settings';
import type { Chunk, SessionSummary } from '../core/types';

export type Phase = 'ready' | 'typing' | 'paused' | 'finished';

/** What every typing style can report about a running session; the frame (stats, results) uses only this. */
export interface TypingSnapshot {
	phase: Phase;
	chunkIndex: number;
	chunkCount: number;
	chunk: Chunk | null;
	activeSeconds: number;
	netWpm: number;
	rawWpm: number;
	accuracy: number;
	/** 0 to 1 through the current chunk. */
	chunkProgress: number;
	/** Chunks completed so far, out of chunkCount. */
	chunksDone: number;
	/** Words completed so far. */
	wordsDone: number;
}

/** What any typing style offers the practice view. Styles differ inside; the contract in and out is the same. */
export interface TypingSession<S extends TypingSnapshot = TypingSnapshot> {
	/** Which style this session runs in. */
	readonly style: TypingStyle;
	snapshot(): S;
	/** The value of the style's input after the user typed. */
	typed(value: string): void;
	pause(): void;
	resume(): void;
	restartChunk(): void;
	tick(): void;
	finish(): void;
	/** Null when nothing was typed. */
	toSummary(): SessionSummary | null;
}
