import { hashText } from './chunk/hash';
import type { KeyTally } from './keys/types';
import type { CharState } from './match/match';
import { charsMatch } from './match/match';
import type { ExtractOptions, MatchOptions, SessionSummary } from './types';

export const CHECKPOINT_SCHEMA_VERSION = 4;
export const CHECKPOINT_PIPELINE_KEY = 'whole-note-inline-copy-v2';

export interface CheckpointConfig {
	level: 1;
	preset: string;
	extraction: ExtractOptions;
	matching: MatchOptions;
	pipelineKey: string;
}

export interface CheckpointCharacterState {
	chunkId: string;
	text: string;
	/** Completed prompt text or the active prompt's partial input; later input remains empty. */
	typed: string;
	/** Absolute UTF-16 offsets of automatically consumed punctuation in the canonical chunk text. */
	autoConsumedOffsets?: number[];
	completed: boolean;
	/** Exact per-chunk counters. Absent on version 1 checkpoints, where history is unknown. */
	metrics?: CheckpointChunkMetrics;
}

export interface CheckpointChunkMetrics {
	keystrokes: number;
	correctKeystrokes: number;
	incorrectKeystrokes: number;
	correctCharacters: number;
	completedWords: number;
}

export interface CheckpointDocumentProgress {
	activeSentenceId: string | null;
	ranges: CheckpointDocumentRange[];
}

export interface CheckpointDocumentRange {
	rangeId: string;
	chunkId: string;
	/** UTF-16 offsets into the canonical practice text stored for chunkId. */
	startOffset: number;
	endOffset: number;
	typed: string;
	/** Absolute UTF-16 offsets in the canonical chunk text, parallel to the aligned typed prefix. */
	autoConsumedOffsets?: number[];
	completed: boolean;
}

export interface CheckpointPosition {
	chunkIndex: number;
	chunkId: string | null;
	/** UTF-16 offset within the active canonical chunk text. */
	characterOffset: number;
}

export interface CheckpointCounters {
	keystrokes: number;
	correctKeystrokes: number;
	incorrectKeystrokes: number;
	correctCharacters: number;
	completedChunks: number;
	completedWords: number;
}

export interface CheckpointRestartBaseline {
	position: CheckpointPosition;
	activeSeconds: number;
	counters: CheckpointCounters;
	keyTallies: KeyTally[];
	weakWords: Array<{ word: string; errors: number }>;
}

export interface FrozenCheckpointSummary {
	sessionId: string;
	endedAt: string;
	dayKey: string;
	monthKey: string;
	summary: SessionSummary;
}

export interface AttemptCheckpoint {
	schemaVersion: number;
	notePath: string;
	markdownFingerprint: string;
	config: CheckpointConfig;
	configKey: string;
	attemptId: string;
	startedAt: string;
	updatedAt: string;
	position: CheckpointPosition;
	characters: CheckpointCharacterState[];
	/** Canonical non-contiguous range progress; absent in checkpoints created before schema version 3. */
	documentProgress?: CheckpointDocumentProgress;
	counters: CheckpointCounters;
	keyTallies: KeyTally[];
	weakWords: Array<{ word: string; errors: number }>;
	restartBaseline: CheckpointRestartBaseline;
	activeSeconds: number;
	frozenSummary?: FrozenCheckpointSummary;
}

export interface RestoredCheckpointState {
	attemptId: string;
	startedAt: string;
	position: CheckpointPosition;
	characters: Array<CheckpointCharacterState & { states: CharState[] }>;
	documentProgress?: CheckpointDocumentProgress;
	metricsKnown: boolean;
	counters: CheckpointCounters;
	keyTallies: KeyTally[];
	weakWords: Array<{ word: string; errors: number }>;
	restartBaseline: CheckpointRestartBaseline;
	activeSeconds: number;
	/** Runtime-only timing is always cleared so offline time is excluded. */
	previousKeyAt: null;
}

/** Hashes the raw Markdown as supplied; line endings, frontmatter, and whitespace are significant. */
export function fingerprintMarkdown(markdown: string): string {
	return `raw-v1:${markdown.length}:${hashText(markdown)}`;
}

/** Fixed-order encoding makes equivalent extraction and matching rules share one compatibility key. */
export function checkpointConfigKey(config: CheckpointConfig): string {
	const key: unknown[] = [
		config.pipelineKey,
		config.level,
		config.preset,
		config.extraction.headings,
		config.extraction.lists,
		config.extraction.listMarkers,
		config.extraction.quotes,
		config.extraction.callouts,
		config.extraction.tables,
		config.extraction.math,
		config.extraction.codeBlocks,
		config.matching.caseSensitive,
		config.matching.punctuationStrict,
		config.matching.backspace,
		config.matching.stopOnError,
	];
	// Keep legacy non-Type-Block keys stable; the new eligibility affects only
	// attempts that explicitly select Type Blocks.
	if (config.extraction.typeBlock === true) key.push('ad-type-v1');
	return JSON.stringify(key);
}

export function checkpointIsCompatible(
	checkpoint: AttemptCheckpoint,
	markdown: string,
	config: CheckpointConfig,
): boolean {
	return (checkpoint.schemaVersion === 1 || checkpoint.schemaVersion === 2 || checkpoint.schemaVersion === 3 || checkpoint.schemaVersion === CHECKPOINT_SCHEMA_VERSION) &&
		checkpoint.markdownFingerprint === fingerprintMarkdown(markdown) &&
		checkpoint.configKey === checkpointConfigKey(config) &&
		checkpoint.configKey === checkpointConfigKey(checkpoint.config);
}

export function serializeAttemptCheckpoint(checkpoint: AttemptCheckpoint): string {
	if (!isAttemptCheckpoint(checkpoint)) throw new Error('Invalid attempt checkpoint');
	return JSON.stringify(checkpoint);
}

export function parseAttemptCheckpoint(serialized: string): AttemptCheckpoint | null {
	try {
		const value: unknown = JSON.parse(serialized);
		return isAttemptCheckpoint(value) ? value : null;
	} catch {
		return null;
	}
}

/** Rebuild character presentation from persisted input without replaying keystrokes or elapsed time. */
export function restoreCheckpointState(checkpoint: AttemptCheckpoint): RestoredCheckpointState {
	const characters = checkpoint.characters.map((entry) => {
		const typed = Array.from(entry.typed.normalize('NFC'));
		const autoConsumed = new Set(entry.autoConsumedOffsets ?? []);
		let sourceOffset = 0;
		return {
			...entry,
			autoConsumedOffsets: entry.autoConsumedOffsets?.slice(),
			states: Array.from(entry.text, (expected, index): CharState => {
				const actual = typed[index];
				const isAutoConsumed = autoConsumed.has(sourceOffset);
				sourceOffset += expected.length;
				return actual === undefined || isAutoConsumed ? 'pending' : charsMatch(expected, actual, checkpoint.config.matching) ? 'correct' : 'wrong';
			}),
		};
	});
	return {
		attemptId: checkpoint.attemptId,
		startedAt: checkpoint.startedAt,
		position: { ...checkpoint.position },
		characters,
		documentProgress: checkpoint.documentProgress === undefined ? undefined : {
			activeSentenceId: checkpoint.documentProgress.activeSentenceId,
			ranges: checkpoint.documentProgress.ranges.map((range) => ({
				...range,
				autoConsumedOffsets: range.autoConsumedOffsets?.slice(),
			})),
		},
		metricsKnown: checkpoint.characters.every((entry) => entry.metrics !== undefined),
		counters: { ...checkpoint.counters },
		keyTallies: checkpoint.keyTallies.map((tally) => ({ ...tally })),
		weakWords: checkpoint.weakWords.map((word) => ({ ...word })),
		restartBaseline: cloneBaseline(checkpoint.restartBaseline),
		activeSeconds: checkpoint.activeSeconds,
		previousKeyAt: null,
	};
}

/** Freeze the summary's date bucket with its identity so retries never drift across local midnight/month. */
export function freezeCheckpointSummary(summary: SessionSummary, attemptId = summary.sessionId): FrozenCheckpointSummary {
	const monthKey = summary.dayKey.slice(0, 7);
	if (attemptId === '' || !/^\d{4}-\d{2}-\d{2}$/.test(summary.dayKey) || !/^\d{4}-\d{2}$/.test(monthKey)) {
		throw new Error('Cannot freeze a summary without a stable session id and day key');
	}
	const frozenSummary = structuredClone(summary);
	frozenSummary.sessionId = attemptId;
	return {
		sessionId: attemptId,
		endedAt: summary.endedAt,
		dayKey: summary.dayKey,
		monthKey,
		summary: frozenSummary,
	};
}

export function isAttemptCheckpoint(value: unknown): value is AttemptCheckpoint {
	if (!isRecord(value) || (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3 && value.schemaVersion !== CHECKPOINT_SCHEMA_VERSION)) return false;
	if (typeof value.notePath !== 'string' || typeof value.markdownFingerprint !== 'string' ||
		typeof value.configKey !== 'string' || typeof value.attemptId !== 'string' ||
		typeof value.startedAt !== 'string' || typeof value.updatedAt !== 'string' ||
		typeof value.activeSeconds !== 'number' || value.activeSeconds < 0 ||
		!isCheckpointConfig(value.config) || value.configKey !== checkpointConfigKey(value.config) ||
		!isPosition(value.position) || !isCounters(value.counters) ||
		!Array.isArray(value.characters) || !value.characters.every(isCharacterState) ||
		!Array.isArray(value.keyTallies) || !value.keyTallies.every(isKeyTally) ||
		!Array.isArray(value.weakWords) || !value.weakWords.every(isWeakWord) ||
		!isBaseline(value.restartBaseline) || !positionMatches(value.position, value.characters) ||
		(value.schemaVersion < 3 && value.documentProgress !== undefined) ||
		(value.documentProgress !== undefined && !isDocumentProgress(value.documentProgress, value.characters))) return false;
	return value.frozenSummary === undefined ||
		(isFrozenSummary(value.frozenSummary) && value.frozenSummary.sessionId === value.attemptId);
}

function isDocumentProgress(value: unknown, characters: CheckpointCharacterState[]): value is CheckpointDocumentProgress {
	if (!isRecord(value) || !(value.activeSentenceId === null || (typeof value.activeSentenceId === 'string' && value.activeSentenceId.trim() !== '')) ||
		!Array.isArray(value.ranges)) return false;
	const rangeIds = new Set<string>();
	for (const range of value.ranges) {
		if (!isRecord(range) || typeof range.rangeId !== 'string' || range.rangeId.trim() === '' || rangeIds.has(range.rangeId) ||
			typeof range.chunkId !== 'string' || range.chunkId.trim() === '' || typeof range.typed !== 'string' || typeof range.completed !== 'boolean' ||
			!Number.isInteger(range.startOffset) || !Number.isInteger(range.endOffset)) return false;
		const chunk = characters.find((entry) => entry.chunkId === range.chunkId);
		const start = range.startOffset as number;
		const end = range.endOffset as number;
		if (!chunk || start < 0 || end <= start || end > chunk.text.length ||
			!isCodePointBoundary(chunk.text, start) || !isCodePointBoundary(chunk.text, end)) return false;
		const expected = Array.from(chunk.text.slice(start, end).normalize('NFC'));
		const typed = Array.from(range.typed.normalize('NFC'));
		if (typed.length > expected.length) return false;
		if (range.completed && typed.length !== expected.length) return false;
		if (!isAutoConsumedOffsets(range.autoConsumedOffsets, chunk.text, start, end, typed.length)) return false;
		rangeIds.add(range.rangeId);
	}
	return true;
}

function isCodePointBoundary(text: string, offset: number): boolean {
	if (offset === 0 || offset === text.length) return true;
	const before = text.charCodeAt(offset - 1);
	const after = text.charCodeAt(offset);
	return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCheckpointConfig(value: unknown): value is CheckpointConfig {
	if (!isRecord(value) || value.level !== 1 || typeof value.preset !== 'string' || typeof value.pipelineKey !== 'string' ||
		!isRecord(value.extraction) || !isRecord(value.matching)) return false;
	const extraction = value.extraction;
	const matching = value.matching;
	return ['headings', 'lists', 'listMarkers', 'quotes', 'callouts', 'tables', 'math'].every((key) => typeof extraction[key] === 'boolean') &&
		['caseSensitive', 'punctuationStrict', 'backspace', 'stopOnError'].every((key) => typeof matching[key] === 'boolean') &&
		(extraction.codeBlocks === 'skip' || extraction.codeBlocks === 'exact' || extraction.codeBlocks === 'comments');
}

function isPosition(value: unknown): value is CheckpointPosition {
	return isRecord(value) && Number.isInteger(value.chunkIndex) && (value.chunkIndex as number) >= 0 &&
		(value.chunkId === null || typeof value.chunkId === 'string') &&
		Number.isInteger(value.characterOffset) && (value.characterOffset as number) >= 0;
}

function isCounters(value: unknown): value is CheckpointCounters {
	return isRecord(value) && ['keystrokes', 'correctKeystrokes', 'incorrectKeystrokes', 'correctCharacters', 'completedChunks', 'completedWords']
		.every((key) => Number.isInteger(value[key]) && (value[key] as number) >= 0);
}

function isCharacterState(value: unknown): value is CheckpointCharacterState {
	return isRecord(value) && typeof value.chunkId === 'string' && typeof value.text === 'string' &&
		typeof value.typed === 'string' && typeof value.completed === 'boolean' &&
		Array.from(value.typed.normalize('NFC')).length <= Array.from(value.text.normalize('NFC')).length &&
		isAutoConsumedOffsets(value.autoConsumedOffsets, value.text, 0, value.text.length, Array.from(value.typed.normalize('NFC')).length) &&
		(value.metrics === undefined || isChunkMetrics(value.metrics));
}

function isAutoConsumedOffsets(value: unknown, text: string, start: number, end: number, prefixLength: number): boolean {
	if (value === undefined) return true;
	if (!Array.isArray(value) || value.length > prefixLength) return false;
	let previous = -1;
	for (const offset of value) {
		if (typeof offset !== 'number' || !Number.isInteger(offset) || offset <= previous || offset < start || offset >= end || !isCodePointBoundary(text, offset)) return false;
		const cp = String.fromCodePoint(text.codePointAt(offset) ?? 0);
		if (!/^\p{P}$/u.test(cp)) return false;
		previous = offset;
	}
	return true;
}

function isChunkMetrics(value: unknown): value is CheckpointChunkMetrics {
	return isRecord(value) && ['keystrokes', 'correctKeystrokes', 'incorrectKeystrokes', 'correctCharacters', 'completedWords']
		.every((key) => Number.isInteger(value[key]) && (value[key] as number) >= 0);
}

function positionMatches(position: CheckpointPosition, characters: CheckpointCharacterState[]): boolean {
	if (position.chunkId === null) return characters.length === 0 && position.chunkIndex === 0 && position.characterOffset === 0;
	const active = characters[position.chunkIndex];
	return active?.chunkId === position.chunkId && position.characterOffset <= active.text.length;
}

function isKeyTally(value: unknown): value is KeyTally {
	return isRecord(value) && typeof value.key === 'string' && value.key !== '' &&
		['strokes', 'errors', 'timedStrokes', 'totalMilliseconds'].every((key) => Number.isFinite(value[key]) && (value[key] as number) >= 0);
}

function isWeakWord(value: unknown): value is { word: string; errors: number } {
	return isRecord(value) && typeof value.word === 'string' && Number.isInteger(value.errors) && (value.errors as number) >= 0;
}

function isBaseline(value: unknown): value is CheckpointRestartBaseline {
	return isRecord(value) && isPosition(value.position) && typeof value.activeSeconds === 'number' && value.activeSeconds >= 0 &&
		isCounters(value.counters) && Array.isArray(value.keyTallies) && value.keyTallies.every(isKeyTally) &&
		Array.isArray(value.weakWords) && value.weakWords.every(isWeakWord);
}

function isFrozenSummary(value: unknown): value is FrozenCheckpointSummary {
	if (!isRecord(value) || typeof value.sessionId !== 'string' || typeof value.endedAt !== 'string' ||
		typeof value.dayKey !== 'string' || typeof value.monthKey !== 'string' || !isRecord(value.summary)) return false;
	return value.sessionId !== '' && value.summary.sessionId === value.sessionId && value.summary.endedAt === value.endedAt &&
		value.summary.dayKey === value.dayKey && Array.isArray(value.summary.chunks) &&
		value.monthKey === value.dayKey.slice(0, 7);
}

function cloneBaseline(baseline: CheckpointRestartBaseline): CheckpointRestartBaseline {
	return {
		position: { ...baseline.position },
		activeSeconds: baseline.activeSeconds,
		counters: { ...baseline.counters },
		keyTallies: baseline.keyTallies.map((tally) => ({ ...tally })),
		weakWords: baseline.weakWords.map((word) => ({ ...word })),
	};
}
