import type { RestoredCheckpointState } from '../core/checkpoint';
import type { TypingStyle } from '../core/settings';
import type { Chunk, MatchOptions, Preset, Source, Thresholds } from '../core/types';
import type { Level } from '../core/types';
import { createLineSession } from './line/session';
import type { LineSessionDeps } from './line/session';
import type { TypingSession } from './types';
import { createWordSession } from './words/session';

/** What every style needs to start a session. */
export interface SessionBase {
	preset: Preset;
	match: MatchOptions;
	thresholds: Thresholds;
	dayStartsAt: number;
	source: Source;
	/** Recall level; only the line style uses it. */
	level: Level;
	/** Optional restored checkpoint state for line sessions. */
	restore?: RestoredCheckpointState;
}

/** Start a session in the chosen style. */
export function createTypingSession(style: TypingStyle, chunks: Chunk[], base: SessionBase, deps: LineSessionDeps): TypingSession {
	switch (style) {
		case 'lines':
			return createLineSession(chunks, { ...base, layout: { kind: 'words' } }, deps);
		case 'words':
			return createWordSession(chunks, { preset: base.preset, match: base.match, thresholds: base.thresholds, dayStartsAt: base.dayStartsAt, source: base.source }, deps);
		case 'race':
			// Race rules: a word has to be right before the space moves you on.
			return createWordSession(chunks, { preset: base.preset, match: base.match, thresholds: base.thresholds, dayStartsAt: base.dayStartsAt, source: base.source, strict: true, mode: 'race' }, deps);
	}
}
