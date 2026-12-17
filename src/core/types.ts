/** Fixed contracts between layers (see initial-details/05-data-contracts.md). */
import type { KeyStat } from './keys/types';

export type Mode = 'line' | 'words' | 'race' | 'inline' | 'chat';
export type Level = 1 | 2 | 3 | 4 | 5;
export type WpmKind = 'live' | 'estimated';
export type Source = 'note' | 'multi' | 'random' | 'drill';

/** How long a session lasts: a time limit, a word count, or until the note is done. */
export type Preset = { kind: 'none' } | { kind: 'time'; seconds: number } | { kind: 'words'; count: number };

/**
 * How the prompt text is cut into display lines. "words" gives 5 to 8 words per line whatever the
 * pane width. "width" fills each line with whole words up to `maxCells` monospace cells.
 */
export type LineLayout = { kind: 'words' } | { kind: 'width'; maxCells: number; spaceCells?: number };

export type CodeBlockMode = 'skip' | 'exact' | 'comments';

export interface ExtractOptions {
	headings: boolean;
	lists: boolean;
	/** Keep list markers ("-", "1.") as a prefix. Default off. */
	listMarkers: boolean;
	quotes: boolean;
	callouts: boolean;
	tables: boolean;
	math: boolean;
	codeBlocks: CodeBlockMode;
	typeBlock?: boolean;
}

/** A source block is one encountered Markdown occurrence; identical text has distinct ids. */
export interface SourceBlockIdentity {
	occurrence: number;
	kind: 'paragraph' | 'heading' | 'list-item' | 'quote' | 'table' | 'code' | 'math';
}

/** Half-open UTF-16 offsets in the original Markdown and the canonical practice text. */
export interface ProvenanceSpan {
	practiceStart: number;
	practiceEnd: number;
	/** Half-open code-point offsets for character-level feedback. */
	feedbackStart: number;
	feedbackEnd: number;
	sourceStart: number;
	sourceEnd: number;
	block: SourceBlockIdentity;
	/** Generated delimiters/spacing have no corresponding Markdown characters. */
	synthetic?: boolean;
}

/** Code-point offsets for character-level feedback; JS string slices remain UTF-16 based. */
export interface ProvenanceMap {
	status: 'mapped' | 'failed';
	spans: ProvenanceSpan[];
	failure?: string;
}

/** A heading and the typeable paragraphs beneath it, before chunking. */
export interface Section {
	headingPath: string[];
	/** Heading text to type as the first line, or null when headings are off or there is none. */
	heading: string | null;
	paragraphs: string[];
	/** Per-paragraph mappings, aligned by index with `paragraphs`. */
	provenance?: ProvenanceMap[];
	/** Mapping for the typed heading; headingPath remains descriptive metadata. */
	headingProvenance?: ProvenanceMap;
}

export interface ChunkLimits {
	minWords: number;
	targetMaxWords: number;
	hardCapWords: number;
}

/** Output of the content pipeline. */
export interface Chunk {
	/** contentHash plus a duplicate ordinal within the note, so renames keep progress. */
	id: string;
	notePath: string;
	headingPath: string[];
	/** Typeable text. A heading line, when typed, is separated from the body by "\n". */
	text: string;
	/** Body words only; typed headings are not counted. */
	wordCount: number;
	keyTerms: string[];
	contentHash: string;
	index: number;
	/** May be absent for legacy callers or failed maps; fall back to whole-line feedback. */
	provenance?: ProvenanceMap;
}

export interface MatchOptions {
	caseSensitive: boolean;
	punctuationStrict: boolean;
	backspace: boolean;
	/** Block line completion until every character matches. */
	stopOnError: boolean;
}

export interface Thresholds {
	/** 0 to 1. */
	minAccuracy: number;
	minSeconds: number;
}

export interface WeakWord {
	word: string;
	errors: number;
}

export interface ChunkResult {
	chunkId: string;
	notePath: string;
	contentHash: string;
	wordsTyped: number;
	/** 0 to 1, correct keystrokes over all keystrokes for this chunk. */
	accuracy: number;
	/** Count of wrong keystrokes. */
	errors: number;
	/** Null at levels 1 and 2 (prompt visible). */
	recallScore: number | null;
	/** The whole chunk was typed. Absent in sessions saved before spaced repetition; those count as completed. */
	completed?: boolean;
}

/** Output of any typing mode. One per session; never per keystroke. */
export interface SessionSummary {
	sessionId: string;
	/** Local time with offset, e.g. 2026-10-22T18:30:00+01:00. */
	startedAt: string;
	endedAt: string;
	/** Local date (YYYY-MM-DD) after applying the "day starts at" setting. */
	dayKey: string;
	mode: Mode;
	level: Level;
	/** "none", "time-60" or "words-50". */
	preset: string;
	/** Excludes pauses. */
	activeSeconds: number;
	chunks: ChunkResult[];
	netWpm: number;
	rawWpm: number;
	wpmKind: WpmKind;
	/** 0 to 1. */
	accuracy: number;
	qualifies: boolean;
	source: Source;
	weakWords?: WeakWord[];
	/** The keys that went worst this session: most often wrong, then slowest (at most ten). */
	weakKeys?: KeyStat[];
}
