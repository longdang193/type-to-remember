import type { ChunkLimits, ExtractOptions, MatchOptions, Thresholds } from './types';

export const DEFAULT_EXTRACT_OPTIONS: ExtractOptions = {
	headings: true,
	lists: true,
	listMarkers: false,
	quotes: true,
	callouts: true,
	tables: false,
	math: false,
	codeBlocks: 'skip',
	typeBlock: false,
};

export const DEFAULT_CHUNK_LIMITS: ChunkLimits = {
	minWords: 30,
	targetMaxWords: 80,
	hardCapWords: 120,
};

export const DEFAULT_MATCH_OPTIONS: MatchOptions = {
	caseSensitive: false,
	punctuationStrict: false,
	backspace: true,
	stopOnError: false,
};

export const DEFAULT_THRESHOLDS: Thresholds = {
	minAccuracy: 0.7,
	minSeconds: 20,
};

/** A note with fewer typeable words than this is not practisable. */
export const MIN_NOTE_WORDS = 20;

/** "Day starts at" 04:00, in minutes after midnight. */
export const DEFAULT_DAY_STARTS_AT = 4 * 60;
