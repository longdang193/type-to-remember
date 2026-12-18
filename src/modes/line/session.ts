import { CHECKPOINT_SCHEMA_VERSION, checkpointConfigKey } from '../../core/checkpoint';
import type {
	AttemptCheckpoint,
	CheckpointCharacterState,
	CheckpointConfig,
	CheckpointCounters,
	CheckpointDocumentRange,
	CheckpointRestartBaseline,
	RestoredCheckpointState,
} from '../../core/checkpoint';
import { syntheticStructuralJoinOffsets } from '../../core/chunk/chunk';
import { layoutLines, layoutLiteralLines, lineCells } from '../../core/chunk/lines';
import { alignOptionalPunctuation, charsMatch, evaluateLine } from '../../core/match/match';
import type { CharState } from '../../core/match/match';
import { toLocalIso, dayKey } from '../../core/stats/day';
import { createKeyRecorder } from '../../core/keys/keystats';
import { accuracy, netWpm, rawWpm } from '../../core/stats/metrics';
import { qualifies } from '../../core/stats/qualify';
import { countWords } from '../../core/text';
import type { Phase, TypingSession, TypingSnapshot } from '../types';
import type {
	Chunk,
	ChunkResult,
	Level,
	LineLayout,
	MatchOptions,
	Preset,
	SessionSummary,
	Source,
	Thresholds,
	WeakWord,
} from '../../core/types';

export type { Preset };

export function presetId(preset: Preset): string {
	switch (preset.kind) {
		case 'none':
			return 'none';
		case 'time':
			return `time-${preset.seconds}`;
		case 'words':
			return `words-${preset.count}`;
	}
}

export interface LineSessionConfig {
	preset: Preset;
	/** How the prompt is cut into lines. Can change while a session runs (see setLineLayout). */
	layout: LineLayout;
	match: MatchOptions;
	thresholds: Thresholds;
	/** Minutes after midnight at which a new day starts. */
	dayStartsAt: number;
	source: Source;
	/** Recall level: 1 copy, 2 fade, 3 hint. Defaults to 1. */
	level?: Level;
	/** Optional checkpoint state to restore into paused mode without replaying keystrokes. */
	restore?: RestoredCheckpointState;
}

/** Everything non-deterministic is injected, so sessions replay exactly in tests. */
export interface LineSessionDeps {
	/** Epoch milliseconds. */
	now(): number;
	newId(): string;
	/** Minutes east of UTC at the given moment. */
	tzOffsetMinutes(at: Date): number;
}

export type { Phase };

export interface LineSnapshot extends TypingSnapshot {
	lines: string[];
	lineIndex: number;
	/** Text typed at the active offset on the active line. */
	typed: string;
	/** Raw characters in the active input, excluding automatically consumed source punctuation. */
	inputValue: string;
	autoConsumedOffsets: number[];
}

export interface LineDocumentLine {
	/** Stable within the selected session content, even when chunk IDs or text repeat. */
	id: string;
	chunkIndex: number;
	lineIndex: number;
	text: string;
	status: 'completed' | 'active' | 'pending';
	typed: string;
	inputValue?: string;
	autoConsumedOffsets?: number[];
	/** Actual typed ranges, indexed by code point within this logical line. */
	typedRanges?: Array<{ start: number; end?: number; text: string }>;
	/** Absolute insertion caret in code points within this logical line. */
	cursor: number;
	charStates: CharState[];
}

export interface LineDocumentChunk {
	chunk: Chunk;
	chunkIndex: number;
	lines: LineDocumentLine[];
}

export interface LineSession extends TypingSession<LineSnapshot> {
	/** Cached ordered presentation state for every selected chunk occurrence. */
	document(): readonly LineDocumentChunk[];
	/** Changes when the logical lines are recut, not when progress changes. */
	documentLayoutVersion(): number;
	/**
	 * Re-cut the lines for a new width. The line being typed on keeps its words once any have been
	 * typed; every line after it, and an untouched active line, is laid out again.
	 */
	setLineLayout(layout: LineLayout): void;
	/** Activate an existing chunk run at the logical line containing its canonical text offset. */
	/** Stop the typing clock without making the correction review read-only. */
	finishTyping(): void;
	/** Replace one previously typed mistake without moving the typing position. */
	correctCharacter(chunkIndex: number, lineIndex: number, charIndex: number, value: string): boolean;
	activatePosition(chunkIndex: number, characterOffset: number): boolean;
	/** Advance one active empty logical line in an exact-code chunk. */
	enter(): boolean;
	tick(): void;
	finish(): void;
	/** Stable attempt/session identifier for this run. */
	attemptId(): string;
	/** Export full resumable checkpoint state, or null before typing has started. */
	toCheckpoint(meta: { notePath: string; markdownFingerprint: string; config: CheckpointConfig }): AttemptCheckpoint | null;
	/** Null when nothing was typed. */
	toSummary(): SessionSummary | null;
}

interface ChunkRun {
	chunk: Chunk;
	chunkIndex: number;
	lines: string[];
	presentation: LineDocumentLine[];
	/** Where each line starts in the chunk text, so the rest can be laid out again. */
	starts: number[];
	lineIndex: number;
	typed: string[];
	inputValue: string;
	activeCharacterOffset: number;
	activeOffsetsByLine: Map<number, number>;
	inputsByOffset: Map<string, string>;
	typedByOffset: Map<string, string>;
	autoConsumedByOffset: Map<string, number[]>;
	emptyRangeEndsByOffset: Map<string, number>;
	autoConsumedOffsets: number[];
	lockedChars: number;
	lockedCorrect: number;
	lockedWords: number;
	keystrokes: number;
	correct: number;
	errors: number;
	/** Wrong keystrokes per expected word, kept per attempt so a restart discards them. */
	mistakes: Map<string, number>;
	/** Session active time when this chunk started, so a restart can rewind. */
	activeAtStart: number;
	metricsKnown: boolean;
	exactCode: boolean;
	/** UTF-16 offsets inside `chunk.text` for synthetic structural join spaces between distinct blocks/items. */
	syntheticJoins: ReadonlySet<number>;
}

function syntheticMaskForText(r: ChunkRun, lineStart: number | undefined, lineText: string): boolean[] {
	const chars = Array.from(lineText);
	if (r.syntheticJoins.size === 0 || lineStart === undefined || !r.chunk.text.startsWith(lineText, lineStart)) {
		return chars.map(() => false);
	}
	const mask: boolean[] = [];
	let utf16 = lineStart;
	for (const ch of chars) {
		mask.push(r.syntheticJoins.has(utf16));
		utf16 += ch.length;
	}
	return mask;
}

function utf16OffsetForCodePoints(text: string, offset: number): number {
	return Array.from(text).slice(0, offset).join('').length;
}

/** The input has already been aligned; never rematch it across inserted separators. */
function alignedLineStates(
	r: ChunkRun, lineStart: number, text: string, typed: string, automatic: readonly number[], match: MatchOptions,
): CharState[] {
	const actual = Array.from(typed);
	const mask = syntheticMaskForText(r, lineStart, text);
	const auto = new Set(automatic);
	const effectiveMatch = matchForRun(r, match);
	let offset = lineStart;
	return Array.from(text, (expected, index) => {
		const character = actual[index];
		const state = character === undefined || mask[index] || auto.has(offset)
			? 'pending'
			: charsMatch(expected, character, effectiveMatch) ? 'correct' : 'wrong';
		offset += expected.length;
		return state;
	});
}

function countSegmentProgress(
	r: ChunkRun,
	lineStart: number | undefined,
	lineText: string,
	typedText: string,
	match: MatchOptions,
): { nonSyntheticCount: number; nonSyntheticCorrect: number; mask: boolean[] } {
	const mask = syntheticMaskForText(r, lineStart, lineText);
	const effectiveMatch = matchForRun(r, match);
	const typedChars = Array.from(typedText);
	const states = Array.from(lineText, (want, index): CharState => {
		const actual = typedChars[index];
		return actual === undefined ? 'pending' : charsMatch(want, actual, effectiveMatch) ? 'correct' : 'wrong';
	});
	let nonSyntheticCount = 0;
	let nonSyntheticCorrect = 0;
	for (let i = 0; i < states.length; i++) {
		const absoluteOffset = (lineStart ?? 0) + Array.from(lineText).slice(0, i).join('').length;
		if (mask[i] || r.autoConsumedOffsets.includes(absoluteOffset)) continue;
		nonSyntheticCount += 1;
		if (states[i] === 'correct') nonSyntheticCorrect += 1;
	}
	return { nonSyntheticCount, nonSyntheticCorrect, mask };
}

function isExactCodeChunk(chunk: Chunk): boolean {
	const pieces = (chunk as Chunk & { pieces?: { sourceBlock?: { codeMode?: string } }[] }).pieces;
	return pieces?.some((piece) => piece.sourceBlock?.codeMode === 'exact') ?? false;
}

function matchForRun(r: ChunkRun, match: MatchOptions): MatchOptions {
	return r.exactCode && !match.punctuationStrict ? { ...match, punctuationStrict: true } : match;
}

function newRun(chunk: Chunk, chunkIndex: number, activeAtStart: number, layout: LineLayout, match: MatchOptions): ChunkRun {
	const exactCode = isExactCodeChunk(chunk);
	const laid = exactCode ? layoutLiteralLines(chunk.text) : layoutLines(chunk.text, layout);
	const run: ChunkRun = {
		chunk,
		chunkIndex,
		lines: laid.map((line) => line.text),
		presentation: [],
		starts: laid.map((line) => line.start),
		lineIndex: 0,
		typed: [],
		inputValue: '',
		activeCharacterOffset: 0,
		activeOffsetsByLine: new Map(),
		inputsByOffset: new Map(),
		typedByOffset: new Map(),
		autoConsumedByOffset: new Map(),
		emptyRangeEndsByOffset: new Map(),
		autoConsumedOffsets: [],
		lockedChars: 0,
		lockedCorrect: 0,
		lockedWords: 0,
		keystrokes: 0,
		correct: 0,
		errors: 0,
		mistakes: new Map<string, number>(),
		activeAtStart,
		metricsKnown: true,
		exactCode,
		syntheticJoins: syntheticStructuralJoinOffsets(chunk),
	};
	run.presentation = run.lines.map((text, lineIndex) => ({
		id: `${chunkIndex}:${lineIndex}`,
		chunkIndex,
		lineIndex,
		text,
		status: 'pending',
		typed: '',
		cursor: 0,
		charStates: evaluateLine(text, '', exactCode && !match.punctuationStrict ? { ...match, punctuationStrict: true } : match),
		inputValue: '',
		autoConsumedOffsets: [],
	}));
	return run;
}

function wordAt(chars: string[], index: number): string {
	let start = index;
	let end = index;
	while (start > 0 && chars[start - 1] !== ' ') start--;
	while (end < chars.length && chars[end] !== ' ') end++;
	return chars
		.slice(start, end)
		.join('')
		.toLowerCase()
		.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function zeroCounters(): CheckpointCounters {
	return {
		keystrokes: 0,
		correctKeystrokes: 0,
		incorrectKeystrokes: 0,
		correctCharacters: 0,
		completedChunks: 0,
		completedWords: 0,
	};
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

function collectWeakWords(runs: Iterable<ChunkRun>): WeakWord[] {
	const mistakes = new Map<string, number>();
	for (const r of runs) {
		for (const [word, count] of r.mistakes) mistakes.set(word, (mistakes.get(word) ?? 0) + count);
	}
	return [...mistakes.entries()]
		.map(([word, errors]) => ({ word, errors }))
		.sort((a, b) => b.errors - a.errors || a.word.localeCompare(b.word))
		.slice(0, 10);
}

function parseIsoOffsetMinutes(iso: string): number | null {
	const match = /([+-])(\d{2}):(\d{2})$/.exec(iso);
	if (!match) return null;
	const sign = match[1] === '-' ? -1 : 1;
	return sign * (Number(match[2]) * 60 + Number(match[3]));
}

function typedWordsInLine(line: LineDocumentLine, requireComplete = true): number {
	if (!line.typed && !line.typedRanges?.some((range) => range.text !== '')) return 0;
	const characters = Array.from(line.text);
	const ranges = line.typedRanges?.length ? line.typedRanges : [{ start: 0, text: line.typed }];
	const covered = new Set<number>();
	for (const range of ranges) {
		const length = Array.from(range.text).length;
		for (let index = 0; index < length; index++) covered.add(range.start + index);
	}
	let words = 0;
	for (let index = 0; index < characters.length;) {
		if (/\s/u.test(characters[index] ?? '')) { index++; continue; }
		const start = index;
		while (index < characters.length && !/\s/u.test(characters[index] ?? '')) index++;
		let typed = 0;
		for (let offset = start; offset < index; offset++) if (covered.has(offset)) typed++;
		if (requireComplete ? typed === index - start : typed > 0) words++;
	}
	return words;
}

function typedAndOffsetForRun(r: ChunkRun, isDone: boolean, isActive: boolean): { typed: string; offset: number; autoConsumedOffsets: number[] } {
	const hasProgress = r.lineIndex > 0 || r.typed.length > 0 || r.inputValue !== '' || r.presentation.some((line) => line.status === 'completed' || line.typed !== '');
	if (!isDone && !isActive && !hasProgress) return { typed: '', offset: 0, autoConsumedOffsets: [] };
	const lastProgressLine = r.presentation.reduce((last, line, index) => line.status === 'completed' || line.typed !== '' ? index : last, r.lineIndex);
	const limit = isDone ? r.lines.length - 1 : Math.max(r.lineIndex, lastProgressLine);
	let out = '';
	let posInChunk = 0;
	let previousLineCovered = true;
	const autoConsumedOffsets: number[] = [];
	for (let i = 0; i <= limit; i++) {
		const lineText = r.lines[i];
		const lineStart = r.starts[i];
		if (lineText === undefined || lineStart === undefined) break;
		const presented = r.presentation[i];
		const typedAt = new Map<number, string>();
		const ranges = presented?.typedRanges?.length
			? presented.typedRanges
			: presented?.typed !== '' ? [{ start: 0, text: presented?.typed ?? '' }] : [];
		for (const range of ranges) {
			for (const [index, character] of Array.from(range.text).entries()) typedAt.set(range.start + index, character);
		}
		if (i === r.lineIndex && !isDone) {
			const activeText = r.typedByOffset.get(`${i}:0`) ?? (r.activeCharacterOffset === 0 ? r.typed.join('') : '');
			for (const [index, character] of Array.from(activeText).entries()) typedAt.set(index, character);
		}
		const expected = Array.from(lineText);
		const prefix: string[] = [];
		while (typedAt.has(prefix.length)) prefix.push(typedAt.get(prefix.length) ?? '');
		const fullLineCovered = expected.length === 0 ? presented?.status === 'completed' : prefix.length === expected.length;
		if (lineStart > posInChunk) {
			if (i > 0 && !previousLineCovered) break;
			out += r.chunk.text.slice(posInChunk, lineStart);
			posInChunk = lineStart;
		}
		out += prefix.join('');
		posInChunk = lineStart + expected.slice(0, prefix.length).join('').length;
		const availableAutoOffsets = isDone || presented?.status === 'completed'
			? presented?.autoConsumedOffsets ?? []
			: r.autoConsumedByOffset.get(`${i}:0`) ?? [];
		autoConsumedOffsets.push(...availableAutoOffsets.filter((offset) => offset >= lineStart && offset < posInChunk));
		previousLineCovered = fullLineCovered;
		if (!fullLineCovered) break;
	}
	if (out.length > r.chunk.text.length) out = out.slice(0, r.chunk.text.length);
	return { typed: out, offset: Math.min(posInChunk, r.chunk.text.length), autoConsumedOffsets };
}

function applyRestoredEntry(r: ChunkRun, typedText: string, completed: boolean, match: MatchOptions, activeLineIndex?: number, autoOffsets: number[] = []): void {
	const typedChars = Array.from(typedText.normalize('NFC'));
	let cursorCp = 0;
	let prevEndUtf16 = 0;
	for (let i = 0; i < r.lines.length; i++) {
		if (activeLineIndex !== undefined && i > activeLineIndex) break;
		const lineText = r.lines[i] ?? '';
		const lineStart = r.starts[i] ?? prevEndUtf16;
		if (lineStart > prevEndUtf16) {
			cursorCp += Array.from(r.chunk.text.slice(prevEndUtf16, lineStart)).length;
		}
		const expectedChars = Array.from(lineText);
		const lineCpLen = expectedChars.length;
		const sliceCp = typedChars.slice(cursorCp, cursorCp + lineCpLen);
		const sliceStr = sliceCp.join('');
		const autoForLine = autoOffsets.filter((offset) => offset >= lineStart && offset < lineStart + lineText.length);
		r.autoConsumedOffsets = autoForLine;
		const syntheticMask = syntheticMaskForText(r, lineStart, lineText);
		const rawChars = Array.from(sliceStr);
		const rawInput: string[] = [];
		let sourceOffset = lineStart;
		for (let rawIndex = 0; rawIndex < rawChars.length; rawIndex++) {
			const ch = rawChars[rawIndex] ?? '';
			if (!autoForLine.includes(sourceOffset) && !syntheticMask[rawIndex]) rawInput.push(ch);
		sourceOffset += expectedChars[rawIndex]?.length ?? ch.length;
		}
		const states = alignedLineStates(r, lineStart, lineText, sliceStr, autoForLine, match);
		const { nonSyntheticCount, nonSyntheticCorrect } = countSegmentProgress(r, lineStart, lineText, sliceStr, match);
		cursorCp += sliceCp.length;
		prevEndUtf16 = lineStart + lineText.length;

		if (completed) {
			const row = r.presentation[i];
			if (row) {
				row.status = 'completed';
				row.typed = sliceStr;
				row.inputValue = rawInput.join('');
				row.autoConsumedOffsets = autoForLine;
				row.cursor = Array.from(sliceStr).length;
				row.charStates = states;
			}
			r.lockedChars += nonSyntheticCount;
			r.lockedCorrect += nonSyntheticCorrect;
			r.lockedWords += countWords(lineText);
			r.lineIndex = r.lines.length;
			r.typed = [];
				r.inputValue = '';
				r.autoConsumedOffsets = [];
			continue;
		}

		const isBeforeActive = activeLineIndex !== undefined && i < activeLineIndex;
		const isActiveLine = activeLineIndex !== undefined && i === activeLineIndex;
		const canLock = isBeforeActive || (activeLineIndex === undefined && (!r.exactCode || lineCpLen > 0) && sliceCp.length === lineCpLen && i + 1 < r.lines.length && (!match.stopOnError || nonSyntheticCorrect === nonSyntheticCount));
		if (canLock) {
			const row = r.presentation[i];
			if (row) {
				row.status = 'completed';
				row.typed = sliceStr;
				row.inputValue = rawInput.join('');
				row.autoConsumedOffsets = autoForLine;
					row.cursor = Array.from(sliceStr).length;
				row.charStates = states;
			}
			r.lockedChars += nonSyntheticCount;
			r.lockedCorrect += nonSyntheticCorrect;
			r.lockedWords += countWords(lineText);
			continue;
		}

		// Active line: if stopOnError prevented locking and wider input remained on the old layout,
		// merge remaining lines of this segment so no typed characters are truncated.
		if (!isActiveLine && match.stopOnError && sliceCp.length === lineCpLen && cursorCp < typedChars.length) {
			const remainingTyped = typedChars.slice(cursorCp - sliceCp.length);
			const tailText = r.chunk.text.slice(lineStart);
			const nextHardBreak = tailText.indexOf('\n');
			const mergedText = nextHardBreak >= 0 ? tailText.slice(0, nextHardBreak) : tailText;
			const mergedLines = nextHardBreak >= 0
				? [...r.lines.slice(0, i), mergedText, ...layoutLines(tailText.slice(nextHardBreak + 1)).map((l) => l.text)]
				: [...r.lines.slice(0, i), mergedText];
			const mergedStarts = nextHardBreak >= 0
				? [...r.starts.slice(0, i), lineStart, ...layoutLines(tailText.slice(nextHardBreak + 1)).map((l) => lineStart + nextHardBreak + 1 + l.start)]
				: [...r.starts.slice(0, i), lineStart];
			r.lines = mergedLines;
			r.starts = mergedStarts;
			r.presentation = r.lines.map((text, idx) => {
				const existing = idx < i ? r.presentation[idx] : undefined;
				if (existing) return existing;
				return {
					id: `${r.chunkIndex}:${idx}`,
					chunkIndex: r.chunkIndex,
					lineIndex: idx,
					text,
					status: 'pending' as const,
					typed: '',
					cursor: 0,
					charStates: evaluateLine(text, '', match),
					inputValue: '',
					autoConsumedOffsets: [],
				};
			});
			r.lineIndex = i;
			r.typed = remainingTyped.slice(0, Array.from(mergedText).length);
			return;
		}

		r.lineIndex = i;
		r.typed = sliceCp;
			r.inputValue = rawInput.join('');
			r.autoConsumedOffsets = autoForLine;
				r.activeOffsetsByLine.set(i, 0);
				r.inputsByOffset.set(`${i}:0`, r.inputValue);
				r.typedByOffset.set(`${i}:0`, sliceStr);
				r.autoConsumedByOffset.set(`${i}:0`, autoForLine.slice());
			const activeRow = r.presentation[i];
			if (activeRow) {
				activeRow.inputValue = r.inputValue;
				activeRow.autoConsumedOffsets = autoForLine;
			}
		return;
	}
}

/**
 * Pure line-by-line state machine (mode 1). The view reports the active input's value and key
 * events; this decides what is correct, when a line locks, and what the summary says.
 */
export function createLineSession(chunks: Chunk[], config: LineSessionConfig, deps: LineSessionDeps): LineSession {
	const restore = config.restore;
	const done = new Set<ChunkRun>();
	let firstUnfinished = 0;
	let keys = createKeyRecorder(restore?.keyTallies ?? []);
	let layout = config.layout;
	const runs = chunks.map((chunk, index) => newRun(chunk, index, 0, layout, config.match));
	let documentLayoutVersion = 0;
	const document: LineDocumentChunk[] = runs.map((r) => ({ chunk: r.chunk, chunkIndex: r.chunkIndex, lines: r.presentation }));
	let fixedAttemptId: string | null = restore?.attemptId ?? null;
	const ensureAttemptId = (): string => {
		if (fixedAttemptId === null) fixedAttemptId = deps.newId();
		return fixedAttemptId;
	};
	let run: ChunkRun | null = runs[0] ?? null;
	let phase: Phase = run ? 'ready' : 'finished';
	let sealed = false;
	let startedAtIso: string | null = restore?.startedAt ?? null;
	let startedAt: number | null = restore ? Date.parse(restore.startedAt) : null;
	if (startedAt !== null && Number.isNaN(startedAt)) startedAt = deps.now();
	let endedAt: number | null = null;
	let activeMs = restore ? restore.activeSeconds * 1000 : 0;
	let resumedAt: number | null = null;
	let restartBaseline: CheckpointRestartBaseline = restore
		? cloneBaseline(restore.restartBaseline)
		: {
				position: { chunkIndex: 0, chunkId: runs[0]?.chunk.id ?? null, characterOffset: 0 },
				activeSeconds: 0,
				counters: zeroCounters(),
				keyTallies: [],
				weakWords: [],
		  };

	if (restore) {
		let lastDone: ChunkRun | undefined;
		run = null;
		for (let i = 0; i < runs.length; i++) {
			const r = runs[i]!;
			const entry = restore.characters[i];
			if (!entry) {
				if (!run) run = r;
				continue;
			}
			const activeLineIndex = restore.position.chunkIndex === i
				? r.starts.reduce((found, start, lineIndex) => start <= restore.position.characterOffset ? lineIndex : found, 0)
				: undefined;
			applyRestoredEntry(r, entry.typed, entry.completed, config.match, activeLineIndex, entry.autoConsumedOffsets);
			if (!entry.completed && activeLineIndex !== undefined && restore.position.characterOffset > entry.typed.length) {
				r.lineIndex = Math.min(activeLineIndex, Math.max(r.lines.length - 1, 0));
				const lineStart = r.starts[r.lineIndex] ?? 0;
				r.activeCharacterOffset = Array.from(r.chunk.text.slice(lineStart, restore.position.characterOffset)).length;
				r.activeOffsetsByLine.set(r.lineIndex, r.activeCharacterOffset);
				r.typed = [];
				r.inputValue = '';
				r.autoConsumedOffsets = [];
			}
			for (let lineIndex = 0; lineIndex < r.presentation.length; lineIndex++) {
				const offsets = r.presentation[lineIndex]?.autoConsumedOffsets ?? [];
				if (offsets.length > 0) r.autoConsumedByOffset.set(`${lineIndex}:0`, offsets.slice());
			}
			if (entry.completed) {
				done.add(r);
				lastDone = r;
			} else if (!run) {
				run = r;
				r.activeAtStart = restore.restartBaseline.activeSeconds * 1000;
			}
		}
		if (!run && runs.length > 0 && restore.position.chunkIndex < runs.length && !restore.characters[restore.position.chunkIndex]?.completed) {
			run = runs[restore.position.chunkIndex] ?? null;
		}
		for (let i = 0; i < runs.length; i++) {
			const r = runs[i]!;
			const metrics = restore.characters[i]?.metrics;
			r.metricsKnown = metrics !== undefined;
			if (metrics) {
				r.keystrokes = metrics.keystrokes;
				r.correct = metrics.correctKeystrokes;
				r.errors = metrics.incorrectKeystrokes;
			}
		}
		const baseWeak = new Map(restore.restartBaseline.weakWords.map((w) => [w.word, w.errors]));
		if (lastDone) {
			for (const [word, errors] of baseWeak) lastDone.mistakes.set(word, errors);
		}
		if (run) {
			for (const { word, errors } of restore.weakWords) {
				const delta = errors - (baseWeak.get(word) ?? 0);
				if (delta > 0) run.mistakes.set(word, delta);
			}
		}
		phase = run ? 'paused' : 'finished';
	}

	const timeLimitMs = config.preset.kind === 'time' ? config.preset.seconds * 1000 : Infinity;

	const syncTime = (): void => {
		if (phase === 'typing' && resumedAt !== null) {
			const now = deps.now();
			activeMs += now - resumedAt;
			resumedAt = now;
		}
	};

	const finishNow = (): void => {
		if (phase === 'finished') return;
		syncTime();
		if (activeMs > timeLimitMs) activeMs = timeLimitMs;
		phase = 'finished';
		endedAt = deps.now();
		resumedAt = null;
	};

	/** Words finished so far, counting only words whose characters have actually been typed. */
	const wordsDone = (): number => {
		let words = 0;
		for (const r of runs) {
			words += r.lockedWords;
			words += r.presentation.reduce((sum, line) => sum + (line.status === 'completed' ? 0 : typedWordsInLine(line)), 0);
		}
		return words;
	};

	const checkLimits = (): void => {
		if (phase !== 'typing') return;
		if (activeMs >= timeLimitMs) finishNow();
		else if (config.preset.kind === 'words' && wordsDone() >= config.preset.count) finishNow();
	};

	const effectiveRanges = (r: ChunkRun, lineIndex: number): Map<number, string> => {
		const characters = new Map<number, string>();
		for (const [key, text] of r.typedByOffset) {
			const range = parseRangeKey(key);
			if (range.lineIndex !== lineIndex) continue;
			for (const [index, character] of Array.from(text).entries()) characters.set(range.start + index, character);
		}
		return characters;
	};

	const autoOffsetsForLine = (r: ChunkRun, lineIndex: number): number[] => [...new Set([...r.autoConsumedByOffset.entries()]
		.filter(([key]) => parseRangeKey(key).lineIndex === lineIndex)
		.flatMap(([, offsets]) => offsets))].sort((a, b) => a - b);

	const uncommittedCorrect = (r: ChunkRun): number => {
		if (r.typedByOffset.size === 0) return 0;
		return r.presentation.reduce((sum, line, lineIndex) => {
			if (line.status === 'completed') return sum;
			const actual = effectiveRanges(r, lineIndex);
			if (actual.size === 0) return sum;
			const automatic = new Set(autoOffsetsForLine(r, lineIndex));
			const start = r.starts[lineIndex] ?? 0;
			const mask = syntheticMaskForText(r, start, line.text);
			const effectiveMatch = matchForRun(r, config.match);
			let offset = start;
			let index = 0;
			for (const expected of line.text) {
				const character = actual.get(index);
				if (character !== undefined && !automatic.has(offset) && !mask[index] && charsMatch(expected, character, effectiveMatch)) sum++;
				offset += expected.length;
				index++;
			}
			return sum;
		}, 0);
	};

	const rangeKey = (lineIndex: number, start: number): string => `${lineIndex}:${start}`;
	const parseRangeKey = (key: string): { lineIndex: number; start: number } => {
		const separator = key.indexOf(':');
		return { lineIndex: Number(key.slice(0, separator)), start: Number(key.slice(separator + 1)) };
	};
	const setOffsetValue = <T>(map: Map<string, T>, key: string, value: T): void => {
		map.delete(key);
		map.set(key, value);
	};

	const refreshActivePresentation = (r: ChunkRun): void => {
		if (done.has(r)) return;
		const line = r.presentation[r.lineIndex];
		if (!line) return;
		for (const other of r.presentation) if (other.status === 'active') other.status = 'pending';
		line.status = 'active';
		const characters = effectiveRanges(r, r.lineIndex);
		const ranges: Array<{ start: number; end?: number; text: string }> = [];
		for (const [index, character] of [...characters].sort(([a], [b]) => a - b)) {
			const last = ranges[ranges.length - 1];
			if (last?.end === index) {
				last.text += character;
				last.end = index + 1;
			} else ranges.push({ start: index, end: index + 1, text: character });
		}
		for (const [key, end] of r.emptyRangeEndsByOffset) {
			const range = parseRangeKey(key);
			if (range.lineIndex === r.lineIndex && end > range.start && !ranges.some((item) => item.start === range.start)) {
				ranges.push({ start: range.start, end, text: '' });
			}
		}
		ranges.sort((a, b) => a.start - b.start);
		line.typedRanges = ranges;
		line.typed = r.typed.join('');
		line.inputValue = r.inputValue;
		line.autoConsumedOffsets = autoOffsetsForLine(r, r.lineIndex).sort((a, b) => a - b);
		line.cursor = r.activeCharacterOffset + r.typed.length;
		const expected = Array.from(line.text);
		const automatic = new Set(line.autoConsumedOffsets);
		const lineStart = r.starts[r.lineIndex] ?? 0;
		const mask = syntheticMaskForText(r, lineStart, line.text);
		const effectiveMatch = matchForRun(r, config.match);
		let offset = lineStart;
		line.charStates = expected.map((want, index) => {
			const actual = characters.get(index);
			const state = actual === undefined || automatic.has(offset) || mask[index] ? 'pending' : charsMatch(want, actual, effectiveMatch) ? 'correct' : 'wrong';
			offset += want.length;
			return state;
		});
	};

	const lineIsFullyTyped = (r: ChunkRun, lineIndex: number): boolean => {
		const text = r.lines[lineIndex];
		if (text === undefined) return false;
		const covered = effectiveRanges(r, lineIndex);
		return Array.from(text).every((_character, index) => covered.has(index));
	};

	const typedLineFromRanges = (r: ChunkRun, lineIndex: number): string => {
		const expected = Array.from(r.lines[lineIndex] ?? '');
		const typed = expected.map(() => '');
		for (const [key, value] of r.typedByOffset) {
			const { lineIndex: rangeLine, start } = parseRangeKey(key);
			if (rangeLine !== lineIndex) continue;
			for (const [index, character] of Array.from(value).entries()) {
				if (start + index < typed.length) typed[start + index] = character;
			}
		}
		return typed.join('');
	};

	const restoreDocumentProgress = (r: ChunkRun): void => {
		const ranges = restore?.documentProgress?.ranges.filter((range) => range.chunkId === r.chunk.id) ?? [];
		if (ranges.length === 0) return;

		const sourceChars = Array.from(r.chunk.text);
		const sourceOffsets: number[] = [];
		let sourceUtf16 = 0;
		for (const character of sourceChars) {
			sourceOffsets.push(sourceUtf16);
			sourceUtf16 += character.length;
		}
		const typedAt = new Map<number, string>();
		const autoAt = new Set<number>();
		for (const [key, value] of r.typedByOffset) {
			const { lineIndex, start } = parseRangeKey(key);
			const lineStart = r.starts[lineIndex];
			const lineText = r.lines[lineIndex];
			if (lineStart === undefined || lineText === undefined) continue;
			const chunkStartCp = Array.from(r.chunk.text.slice(0, lineStart)).length;
			for (const [index, character] of Array.from(value).entries()) typedAt.set(chunkStartCp + start + index, character);
		}
		for (const offsets of r.autoConsumedByOffset.values()) {
			for (const offset of offsets) autoAt.add(Array.from(r.chunk.text.slice(0, offset)).length);
		}

		const usableRanges = ranges.filter((range) => Number.isInteger(range.startOffset) && Number.isInteger(range.endOffset) &&
			range.startOffset >= 0 && range.endOffset > range.startOffset && range.endOffset <= r.chunk.text.length &&
			!(r.chunk.text.charCodeAt(range.startOffset) >= 0xdc00 && r.chunk.text.charCodeAt(range.startOffset) <= 0xdfff &&
				r.chunk.text.charCodeAt(range.startOffset - 1) >= 0xd800 && r.chunk.text.charCodeAt(range.startOffset - 1) <= 0xdbff) &&
			!(r.chunk.text.charCodeAt(range.endOffset) >= 0xdc00 && r.chunk.text.charCodeAt(range.endOffset) <= 0xdfff &&
				r.chunk.text.charCodeAt(range.endOffset - 1) >= 0xd800 && r.chunk.text.charCodeAt(range.endOffset - 1) <= 0xdbff));
		const rangeChars = new Map<CheckpointDocumentRange, string[]>();
		for (const range of usableRanges) rangeChars.set(range, Array.from(range.typed.normalize('NFC')));
		const winnerByCp = new Map<number, CheckpointDocumentRange>();
		for (let index = 0; index < sourceChars.length; index++) {
			const offset = sourceOffsets[index] ?? 0;
			const covering = usableRanges.filter((range) => offset >= range.startOffset && offset < range.endOffset);
			const winner = [...covering].reverse().find((range) => range.completed) ?? covering.at(-1);
			if (!winner) continue;
			winnerByCp.set(index, winner);
			const startCp = Array.from(r.chunk.text.slice(0, winner.startOffset)).length;
			const actual = rangeChars.get(winner)?.[index - startCp];
			if (actual === undefined) typedAt.delete(index);
			else typedAt.set(index, actual);
			if (actual !== undefined && (winner.autoConsumedOffsets ?? []).includes(offset)) autoAt.add(index);
			else autoAt.delete(index);
		}

		for (const map of [r.typedByOffset, r.inputsByOffset, r.autoConsumedByOffset, r.emptyRangeEndsByOffset]) map.clear();
		const linePositions = r.lines.map(() => new Map<number, string>());
		for (const [chunkCp, character] of typedAt) {
			for (let lineIndex = 0; lineIndex < r.lines.length; lineIndex++) {
				const lineStart = r.starts[lineIndex];
				const lineText = r.lines[lineIndex];
				if (lineStart === undefined || lineText === undefined) continue;
				const startCp = Array.from(r.chunk.text.slice(0, lineStart)).length;
				const localCp = chunkCp - startCp;
				if (localCp >= 0 && localCp < Array.from(lineText).length) {
					linePositions[lineIndex]?.set(localCp, character);
					break;
				}
			}
		}
		for (const range of usableRanges) {
			if (range.typed !== '') continue;
			const rangeStartCp = Array.from(r.chunk.text.slice(0, range.startOffset)).length;
			const rangeEndCp = Array.from(r.chunk.text.slice(0, range.endOffset)).length;
			for (let lineIndex = 0; lineIndex < r.lines.length; lineIndex++) {
				const lineStart = r.starts[lineIndex] ?? 0;
				const lineStartCp = Array.from(r.chunk.text.slice(0, lineStart)).length;
				const lineLength = Array.from(r.lines[lineIndex] ?? '').length;
				const start = Math.max(0, rangeStartCp - lineStartCp);
				const end = Math.min(lineLength, rangeEndCp - lineStartCp);
				if (end <= start) continue;
				const key = `${lineIndex}:${start}`;
				r.typedByOffset.set(key, '');
				r.inputsByOffset.set(key, '');
				r.autoConsumedByOffset.set(key, []);
				r.emptyRangeEndsByOffset.set(key, end);
			}
		}

		for (let lineIndex = 0; lineIndex < r.lines.length; lineIndex++) {
			const lineText = r.lines[lineIndex] ?? '';
			const lineStart = r.starts[lineIndex] ?? 0;
			const positions = linePositions[lineIndex] ?? new Map<number, string>();
			const sorted = [...positions.entries()].sort(([a], [b]) => a - b);
			const expected = Array.from(lineText);
			const mask = syntheticMaskForText(r, lineStart, lineText);
			for (let index = 0; index < sorted.length;) {
				const first = sorted[index];
				if (!first) break;
				const start = first[0];
				let text = first[1];
				let end = start + 1;
				index++;
				while (index < sorted.length && sorted[index]?.[0] === end) {
					text += sorted[index]?.[1] ?? '';
					end++;
					index++;
				}
				const key = `${lineIndex}:${start}`;
				const auto = [...autoAt]
					.filter((chunkCp) => chunkCp >= Array.from(r.chunk.text.slice(0, lineStart)).length + start && chunkCp < Array.from(r.chunk.text.slice(0, lineStart)).length + end)
					.map((chunkCp) => sourceOffsets[chunkCp] ?? 0);
				let rawInput = '';
				for (let offset = start; offset < end; offset++) {
					const character = positions.get(offset);
					const absoluteOffset = lineStart + utf16OffsetForCodePoints(lineText, offset);
					if (character !== undefined && !auto.includes(absoluteOffset) && !mask[offset]) rawInput += character;
				}
				r.typedByOffset.set(key, text);
				r.inputsByOffset.set(key, rawInput);
				r.autoConsumedByOffset.set(key, auto);
			}
			const row = r.presentation[lineIndex];
			if (!row) continue;
			const typedRanges: Array<{ start: number; end: number; text: string }> = [];
			for (const [index, character] of sorted) {
				const last = typedRanges.at(-1);
				if (last && last.end === index) {
					last.text += character;
					last.end = index + 1;
				} else typedRanges.push({ start: index, end: index + 1, text: character });
			}
			for (const [key, end] of r.emptyRangeEndsByOffset) {
				const emptyRange = parseRangeKey(key);
				if (emptyRange.lineIndex === lineIndex && end > emptyRange.start && !typedRanges.some((range) => range.start === emptyRange.start)) {
					typedRanges.push({ start: emptyRange.start, end, text: '' });
				}
			}
			typedRanges.sort((a, b) => a.start - b.start);
			row.typedRanges = typedRanges;
			row.typed = typedRanges.find((range) => range.start === 0)?.text ?? '';
			row.autoConsumedOffsets = autoOffsetsForLine(r, lineIndex);
			const automatic = new Set(row.autoConsumedOffsets);
			row.charStates = expected.map((want, index) => {
				const actual = positions.get(index);
				const absoluteOffset = lineStart + utf16OffsetForCodePoints(lineText, index);
				return actual === undefined || automatic.has(absoluteOffset) || mask[index] ? 'pending' : charsMatch(want, actual, matchForRun(r, config.match)) ? 'correct' : 'wrong';
			});
		}

		if (r === run && restore?.position.chunkIndex === r.chunkIndex) {
			const position = restore.position.characterOffset;
			const activeRange = [...usableRanges].reverse().find((range) => {
				if (range.completed || position < range.startOffset) return false;
				const text = rangeChars.get(range) ?? [];
				const startCp = Array.from(r.chunk.text.slice(0, range.startOffset)).length;
				if (winnerByCp.get(startCp) !== range) return false;
				const lineEnd = Math.min(range.endOffset, range.startOffset + utf16OffsetForCodePoints(r.chunk.text.slice(range.startOffset, range.endOffset), text.length));
				return position <= lineEnd;
			});
			if (activeRange) {
				const lineIndex = r.starts.reduce((found, start, index) => start <= activeRange.startOffset ? index : found, 0);
				const lineStart = r.starts[lineIndex] ?? 0;
				r.lineIndex = lineIndex;
				r.activeCharacterOffset = Array.from(r.chunk.text.slice(lineStart, activeRange.startOffset)).length;
				r.activeOffsetsByLine.set(lineIndex, r.activeCharacterOffset);
				const key = `${lineIndex}:${r.activeCharacterOffset}`;
				r.typed = Array.from(r.typedByOffset.get(key) ?? '');
				r.inputValue = r.inputsByOffset.get(key) ?? r.typed.join('');
				r.autoConsumedOffsets = r.autoConsumedByOffset.get(key)?.slice() ?? [];
			}
		}
	};
	if (restore?.documentProgress) for (const r of runs) restoreDocumentProgress(r);
	if (run) refreshActivePresentation(run);

	const allRuns = (): ChunkRun[] => runs;

	const totals = (): { chars: number; correctChars: number; keystrokes: number; correct: number } => {
		let chars = 0;
		let correctChars = 0;
		let keystrokes = 0;
		let correct = 0;
		for (const r of allRuns()) {
			keystrokes += r.keystrokes;
			correct += r.correct;
			chars += r.keystrokes;
			correctChars += r.lockedCorrect + (!done.has(r) ? uncommittedCorrect(r) : 0);
		}
		return { chars, correctChars, keystrokes, correct };
	};

	const completeChunk = (r: ChunkRun): void => {
		done.add(r);
		// Completion only grows, including when a focused attempt finishes out of order.
		while (firstUnfinished < runs.length && done.has(runs[firstUnfinished]!)) firstUnfinished++;
		const next = runs[firstUnfinished];
		if (next) {
			next.activeAtStart = activeMs;
			run = next;
			refreshActivePresentation(next);
			const t = totals();
			restartBaseline = {
				position: { chunkIndex: next.chunkIndex, chunkId: next.chunk.id, characterOffset: 0 },
				activeSeconds: activeMs / 1000,
				counters: {
					keystrokes: t.keystrokes,
					correctKeystrokes: t.correct,
					incorrectKeystrokes: t.keystrokes - t.correct,
					correctCharacters: t.correctChars,
					completedChunks: done.size,
					completedWords: wordsDone(),
				},
				keyTallies: keys.snapshot(),
				weakWords: collectWeakWords(done),
			};
		} else {
			run = null;
			finishNow();
		}
	};

	const lockLine = (r: ChunkRun, line: string, correctChars: number, totalChars?: number): void => {
		if (done.has(r) || r.presentation.slice(0, r.lineIndex).some((previous) => previous.status !== 'completed')) return;
		const presented = r.presentation[r.lineIndex];
		if (presented) {
			presented.status = 'completed';
			presented.typed = typedLineFromRanges(r, r.lineIndex);
			presented.inputValue = r.inputValue;
			presented.autoConsumedOffsets = autoOffsetsForLine(r, r.lineIndex);
			presented.cursor = Array.from(presented.typed).length;
			presented.charStates = alignedLineStates(
				r, r.starts[r.lineIndex] ?? 0, line, presented.typed, presented.autoConsumedOffsets, config.match);
		}
		r.lockedChars += totalChars ?? countSegmentProgress(r, r.starts[r.lineIndex], line, presented?.typed ?? r.typed.join(''), config.match).nonSyntheticCount;
		r.lockedCorrect += correctChars;
		r.lockedWords += countWords(line);
		r.lineIndex += 1;
		r.activeCharacterOffset = r.activeOffsetsByLine.get(r.lineIndex) ?? 0;
		r.typed = Array.from(r.typedByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset)) ?? '');
		r.autoConsumedOffsets = r.autoConsumedByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset))?.slice() ?? [];
		r.inputValue = r.inputsByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset)) ?? r.typed.join('');
		refreshActivePresentation(r);
		const nextLine = r.lines[r.lineIndex];
		if (nextLine !== undefined && nextLine !== '' && lineIsFullyTyped(r, r.lineIndex)) {
			const completeTyped = typedLineFromRanges(r, r.lineIndex);
			const progress = countSegmentProgress(r, r.starts[r.lineIndex], nextLine, completeTyped, config.match);
			if (!config.match.stopOnError || progress.nonSyntheticCorrect === progress.nonSyntheticCount) lockLine(r, nextLine, progress.nonSyntheticCorrect, progress.nonSyntheticCount);
		}
		if (r.lineIndex < r.lines.length) return;
		completeChunk(r);
	};

	const advanceSparseLine = (r: ChunkRun): void => {
		r.lineIndex += 1;
		// Reuse existing progress on the next line, but never its stale caret from an earlier jump.
		const nextLine = r.lines[r.lineIndex] ?? '';
		const covered = effectiveRanges(r, r.lineIndex);
		r.activeCharacterOffset = Array.from(nextLine).findIndex((_character, index) => !covered.has(index));
		if (r.activeCharacterOffset < 0) r.activeCharacterOffset = Array.from(nextLine).length;
		r.activeOffsetsByLine.set(r.lineIndex, r.activeCharacterOffset);
		r.typed = Array.from(r.typedByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset)) ?? '');
		r.autoConsumedOffsets = r.autoConsumedByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset))?.slice() ?? [];
		r.inputValue = r.inputsByOffset.get(rangeKey(r.lineIndex, r.activeCharacterOffset)) ?? r.typed.join('');
		refreshActivePresentation(r);
	};

	/**
	 * The pane got narrower than the line being typed on. Cut it again from its start. Lines the
	 * typed text already fills are locked, and what is left of the typed text carries to the next
	 * line (the space where a line broke is part of the line before it, so it locks with it).
	 * Returns false, leaving everything as it was, if that would lock a line with mistakes while
	 * "stop on error" is on.
	 */
	const reflowActiveLine = (r: ChunkRun, to: LineLayout): boolean => {
		const from = r.starts[r.lineIndex] ?? 0;
		const rest = layoutLines(r.chunk.text.slice(from), to).map((line) => ({ text: line.text, start: line.start + from }));
		const previousAutoConsumedOffsets = r.autoConsumedOffsets.slice();
		let typedChars = r.typed.slice();
		const locks: { text: string; typed: string; correct: number; length: number }[] = [];
		let index = 0;
		while (index < rest.length) {
			const line = rest[index];
			if (!line) break;
			const length = Array.from(line.text).length;
			if (typedChars.length < length) break;
			const typedStr = typedChars.slice(0, length).join('');
			const { nonSyntheticCount, nonSyntheticCorrect } = countSegmentProgress(r, line.start, line.text, typedStr, config.match);
			if (config.match.stopOnError && nonSyntheticCorrect !== nonSyntheticCount) return false;
			locks.push({ text: line.text, typed: typedStr, correct: nonSyntheticCorrect, length: nonSyntheticCount });
			typedChars = typedChars.slice(length);
			index += 1;
		}
		for (const lock of locks) {
			r.lockedChars += lock.length;
			r.lockedCorrect += lock.correct;
			r.lockedWords += countWords(lock.text);
		}
		const completedCount = r.lineIndex;
		r.lines = [...r.lines.slice(0, completedCount), ...rest.map((line) => line.text)];
		r.starts = [...r.starts.slice(0, completedCount), ...rest.map((line) => line.start)];
		const rawForLine = (line: string, start: number, value: string): { inputValue: string; autoConsumedOffsets: number[] } => {
			const lineAuto = previousAutoConsumedOffsets.filter((offset) => offset >= start && offset < start + line.length);
			const syntheticMask = syntheticMaskForText(r, start, line);
			const chars = Array.from(value);
			let offset = start;
			const raw: string[] = [];
			for (let index = 0; index < chars.length; index++) {
				const character = chars[index] ?? '';
				if (!lineAuto.includes(offset) && !syntheticMask[index]) raw.push(character);
				offset += character.length;
			}
			return { inputValue: raw.join(''), autoConsumedOffsets: lineAuto };
		};
		const replacement = rest.map((line, index): LineDocumentLine => {
			const locked = locks[index];
			const isActive = index === locks.length;
			const value = locked?.typed ?? (isActive ? typedChars.join('') : '');
			const raw = rawForLine(line.text, line.start, value);
			return {
				id: `${r.chunkIndex}:${completedCount + index}`,
				chunkIndex: r.chunkIndex,
				lineIndex: completedCount + index,
				text: line.text,
				status: locked ? 'completed' : isActive ? 'active' : 'pending',
				typed: value,
				inputValue: raw.inputValue,
				autoConsumedOffsets: raw.autoConsumedOffsets,
				cursor: Array.from(value).length,
				charStates: alignedLineStates(r, line.start, line.text, value, raw.autoConsumedOffsets, config.match),
			};
		});
		r.presentation.splice(completedCount, r.presentation.length - completedCount, ...replacement);
		r.lineIndex += locks.length;
		r.activeCharacterOffset = 0;
		r.typed = typedChars;
		const activeLine = rest[locks.length];
		const activeRaw = activeLine ? rawForLine(activeLine.text, activeLine.start, typedChars.join('')) : null;
		r.inputValue = activeRaw?.inputValue ?? '';
		r.autoConsumedOffsets = activeRaw?.autoConsumedOffsets ?? [];
		for (const map of [r.typedByOffset, r.inputsByOffset, r.autoConsumedByOffset]) {
			for (const key of [...map.keys()]) if (parseRangeKey(key).lineIndex >= completedCount) map.delete(key);
		}
		for (const key of [...r.emptyRangeEndsByOffset.keys()]) if (parseRangeKey(key).lineIndex >= completedCount) r.emptyRangeEndsByOffset.delete(key);
		for (const lineIndex of [...r.activeOffsetsByLine.keys()]) if (lineIndex >= completedCount) r.activeOffsetsByLine.delete(lineIndex);
		for (let index = 0; index < locks.length; index++) {
			const line = rest[index];
			const locked = locks[index];
			if (!line || !locked) continue;
			const lineIndex = completedCount + index;
			const raw = rawForLine(line.text, line.start, locked.typed);
			r.typedByOffset.set(rangeKey(lineIndex, 0), locked.typed);
			r.inputsByOffset.set(rangeKey(lineIndex, 0), raw.inputValue);
			r.autoConsumedByOffset.set(rangeKey(lineIndex, 0), raw.autoConsumedOffsets);
			r.emptyRangeEndsByOffset.delete(rangeKey(lineIndex, 0));
			r.activeOffsetsByLine.set(lineIndex, 0);
		}
		if (activeLine) {
			const activeIndex = completedCount + locks.length;
			r.typedByOffset.set(rangeKey(activeIndex, 0), typedChars.join(''));
			r.inputsByOffset.set(rangeKey(activeIndex, 0), r.inputValue);
			r.autoConsumedByOffset.set(rangeKey(activeIndex, 0), r.autoConsumedOffsets.slice());
			r.emptyRangeEndsByOffset.delete(rangeKey(activeIndex, 0));
			r.activeOffsetsByLine.set(activeIndex, 0);
		}
		refreshActivePresentation(r);
		if (r.lineIndex >= r.lines.length) completeChunk(r);
		return true;
	};

	const startTyping = (): void => {
		if (phase === 'ready') {
			phase = 'typing';
			ensureAttemptId();
			startedAt = deps.now();
			const startDate = new Date(startedAt);
			startedAtIso = toLocalIso(startDate, deps.tzOffsetMinutes(startDate));
			resumedAt = startedAt;
		}
	};

	const typed = (value: string): void => {
		if (phase === 'finished' || phase === 'paused' || !run || done.has(run)) return;
		startTyping();
		syncTime();
		checkLimits();
		if (phase !== 'typing') return;

		const r = run;
		const line = r.lines[r.lineIndex];
		if (line === undefined) return;
		const activeOffset = r.activeCharacterOffset;
		const activeRangeKey = rangeKey(r.lineIndex, activeOffset);
		r.activeOffsetsByLine.set(r.lineIndex, activeOffset);
		const expected = Array.from(line).slice(activeOffset);
		const expectedPrefix = Array.from(line).slice(0, activeOffset).join('');
		const incoming = value.startsWith(expectedPrefix) ? value.slice(expectedPrefix.length) : value;
		const lineStart = r.starts[r.lineIndex] ?? 0;
		const activeUtf16Offset = utf16OffsetForCodePoints(line, activeOffset);
		const mask = syntheticMaskForText(r, lineStart + activeUtf16Offset, expected.join(''));
		const nextInput = Array.from(incoming.normalize('NFC')).join('');
		const overflowChars = Array.from(nextInput);
		const overflow = overflowChars.length > expected.length && overflowChars.slice(0, expected.length).join('') === expected.join('')
			? overflowChars.slice(expected.length).join('')
			: '';
		const typedLineIndex = r.lineIndex;
		const prevInput = r.inputValue;
		let sourceUtf16 = 0;
		const syntheticOffsets: number[] = [];
		for (let index = 0; index < mask.length; index++) {
			if (mask[index]) syntheticOffsets.push(sourceUtf16);
			sourceUtf16 += expected[index]?.length ?? 0;
		}
		const aligned = r.exactCode
			? { typed: Array.from(nextInput).slice(0, expected.length).join(''), autoConsumedOffsets: [], matchedInput: Array.from(nextInput).slice(0, expected.length), syntheticInputOffsets: [] }
			: alignOptionalPunctuation(expected.join(''), nextInput, config.match, syntheticOffsets);
		const next = Array.from(aligned.typed).slice(0, expected.length);
		const consumedSyntheticInput = new Set(aligned.syntheticInputOffsets);
		const storedInput = Array.from(nextInput).filter((_character, index) => !consumedSyntheticInput.has(index)).join('');

		const isExtension = storedInput.length > prevInput.length && prevInput === storedInput.slice(0, prevInput.length);
		const isTruncation = storedInput.length < prevInput.length && storedInput === prevInput.slice(0, storedInput.length);
		if (isTruncation) {
			if (config.match.backspace || config.match.stopOnError) {
				const previousTyped = r.typedByOffset.get(rangeKey(r.lineIndex, activeOffset)) ?? r.typed.join('');
				r.typed = next;
				r.inputValue = storedInput;
				r.autoConsumedOffsets = aligned.autoConsumedOffsets.map((offset) => lineStart + activeUtf16Offset + offset);
				setOffsetValue(r.inputsByOffset, rangeKey(r.lineIndex, activeOffset), storedInput);
				setOffsetValue(r.typedByOffset, rangeKey(r.lineIndex, activeOffset), r.typed.join(''));
				setOffsetValue(r.autoConsumedByOffset, rangeKey(r.lineIndex, activeOffset), r.autoConsumedOffsets.slice());
				if (storedInput === '' && previousTyped !== '') r.emptyRangeEndsByOffset.set(activeRangeKey, activeOffset + Array.from(previousTyped).length);
				else r.emptyRangeEndsByOffset.delete(activeRangeKey);
				r.autoConsumedOffsets = autoOffsetsForLine(r, r.lineIndex);
				refreshActivePresentation(r);
			}
			return;
		}
		if (!isExtension) return;

		const resultTyped = next;
		const previousAlignedCount = r.exactCode
			? Array.from(prevInput).length
			: alignOptionalPunctuation(expected.join(''), prevInput, config.match, syntheticOffsets).matchedInput.filter((ch) => ch !== '').length;
		const newMatches = aligned.matchedInput.map((ch, index) => ({ ch, index }))
			.filter(({ ch }) => ch !== '').slice(previousAlignedCount);
		for (const { ch: got, index: linePos } of newMatches) {
			const want = expected[linePos] ?? '';
			if (mask[linePos]) continue;
			r.keystrokes += 1;
			const ok = charsMatch(want, got, matchForRun(r, config.match));
			keys.record(want, ok, deps.now());
			if (ok) {
				r.correct += 1;
			} else {
				r.errors += 1;
				const word = wordAt(Array.from(line), activeOffset + linePos);
				if (word !== '') r.mistakes.set(word, (r.mistakes.get(word) ?? 0) + 1);
			}
		}
		r.typed = resultTyped;
		r.inputValue = storedInput;
		setOffsetValue(r.inputsByOffset, rangeKey(r.lineIndex, activeOffset), storedInput);
		setOffsetValue(r.typedByOffset, rangeKey(r.lineIndex, activeOffset), resultTyped.join(''));
		r.autoConsumedOffsets = aligned.autoConsumedOffsets.map((offset) => lineStart + activeUtf16Offset + offset);
		setOffsetValue(r.autoConsumedByOffset, rangeKey(r.lineIndex, activeOffset), r.autoConsumedOffsets.slice());
		r.emptyRangeEndsByOffset.delete(rangeKey(r.lineIndex, activeOffset));
		r.autoConsumedOffsets = autoOffsetsForLine(r, r.lineIndex);
		refreshActivePresentation(r);

		if (lineIsFullyTyped(r, r.lineIndex)) {
			const fullTyped = typedLineFromRanges(r, r.lineIndex);
			const { nonSyntheticCount, nonSyntheticCorrect } = countSegmentProgress(r, r.starts[r.lineIndex], line, fullTyped, config.match);
			if (!config.match.stopOnError || nonSyntheticCorrect === nonSyntheticCount) {
				if (r.presentation.slice(0, r.lineIndex).every((previous) => previous.status === 'completed')) {
					r.typed = Array.from(fullTyped);
					lockLine(r, line, nonSyntheticCorrect, nonSyntheticCount);
				} else if (r.lineIndex + 1 < r.lines.length) {
					// Out-of-order practice can continue without locking or crediting earlier gaps.
					advanceSparseLine(r);
				}
			}
		} else if (activeOffset > 0 && resultTyped.length >= expected.length && r.lineIndex + 1 < r.lines.length) {
			// expected is already sliced at activeOffset; the typed length is measured against that suffix.
			const progress = countSegmentProgress(r, lineStart + activeUtf16Offset, expected.join(''), resultTyped.join(''), config.match);
			if (!config.match.stopOnError || progress.nonSyntheticCorrect === progress.nonSyntheticCount) advanceSparseLine(r);
		}
		checkLimits();
		if (activeOffset > 0 && overflow !== '' && phase === 'typing' && run === r && r.lineIndex > typedLineIndex) typed(overflow);
	};

	const snapshot = (): LineSnapshot => {
		syncTime();
		const t = totals();
		const seconds = activeMs / 1000;
		const current = run;
		const lineCount = current?.lines.length ?? 0;
		return {
			phase,
			chunkIndex: current?.chunkIndex ?? Math.min(done.size, Math.max(chunks.length - 1, 0)),
			chunkCount: chunks.length,
			chunk: current?.chunk ?? null,
			lines: current?.lines ?? [],
			lineIndex: current?.lineIndex ?? 0,
			typed: current?.typed.join('') ?? '',
			inputValue: current?.inputValue ?? '',
			autoConsumedOffsets: current?.autoConsumedOffsets.slice() ?? [],
			activeSeconds: seconds,
			netWpm: netWpm(t.correctChars, seconds),
			rawWpm: rawWpm(t.chars, seconds),
			accuracy: accuracy(t.correct, t.keystrokes),
			chunkProgress: lineCount === 0 ? 1 : (current?.lineIndex ?? 0) / lineCount,
			chunksDone: done.size,
			wordsDone: wordsDone(),
		};
	};

	const toSummary = (): SessionSummary | null => {
		if (startedAt === null) return null;
		syncTime();
		const end = endedAt ?? deps.now();
		const t = totals();
		const seconds = activeMs / 1000;
		const startDate = new Date(startedAt);
		const endDate = new Date(end);

		const chunkResults: ChunkResult[] = allRuns()
			.filter((r) => r.metricsKnown && r.keystrokes > 0)
			.map((r) => {
				const completed = done.has(r);
				const level = config.level ?? 1;
				return {
					chunkId: r.chunk.id,
					notePath: r.chunk.notePath,
					contentHash: r.chunk.contentHash,
					wordsTyped: r.lockedWords + (completed ? 0 : r.presentation.reduce((sum, line) => sum + (line.status === 'completed' ? 0 : typedWordsInLine(line, false)), 0)),
					accuracy: accuracy(r.correct, r.keystrokes),
					errors: r.errors,
					// With the prompt hidden or cut down (level 3), how much of the chunk came out right in the end.
					recallScore: level >= 3 && completed && r.lockedChars > 0 ? r.lockedCorrect / r.lockedChars : null,
					completed,
				};
			});

		const weakWords = collectWeakWords(allRuns());

		const startOffset = startedAtIso ? (parseIsoOffsetMinutes(startedAtIso) ?? deps.tzOffsetMinutes(startDate)) : deps.tzOffsetMinutes(startDate);
		const acc = accuracy(t.correct, t.keystrokes);
		const summary: SessionSummary = {
			sessionId: ensureAttemptId(),
			startedAt: startedAtIso ?? toLocalIso(startDate, deps.tzOffsetMinutes(startDate)),
			endedAt: toLocalIso(endDate, deps.tzOffsetMinutes(endDate)),
			dayKey: dayKey(startDate, config.dayStartsAt, startOffset),
			mode: 'line',
			level: config.level ?? 1,
			preset: presetId(config.preset),
			activeSeconds: seconds,
			chunks: chunkResults,
			netWpm: netWpm(t.correctChars, seconds),
			rawWpm: rawWpm(t.chars, seconds),
			wpmKind: 'live',
			accuracy: acc,
			qualifies: false,
			source: config.source,
		};
		summary.qualifies = qualifies(summary, config.thresholds);
		if (weakWords.length > 0) summary.weakWords = weakWords;
		const weakKeys = keys.toWeakKeys();
		if (weakKeys.length > 0) summary.weakKeys = weakKeys;
		return summary;
	};

	const correctCharacter = (chunkIndex: number, lineIndex: number, charIndex: number, value: string): boolean => {
		const r = runs[chunkIndex];
		const line = r?.presentation[lineIndex];
		const lineStart = r?.starts[lineIndex];
		const replacement = Array.from(value.normalize('NFC'));
		if (!r || !line || lineStart === undefined || sealed || phase === 'paused' || config.match.stopOnError ||
			replacement.length !== 1 || line.charStates[charIndex] !== 'wrong') return false;
		const expected = Array.from(line.text);
		const want = expected[charIndex];
		const offset = lineStart + utf16OffsetForCodePoints(line.text, charIndex);
		const automatic = new Set(line.autoConsumedOffsets);
		const synthetic = syntheticMaskForText(r, lineStart, line.text);
		if (want === undefined || automatic.has(offset) || synthetic[charIndex]) return false;

		const got = replacement[0]!;
		const correct = charsMatch(want, got, matchForRun(r, config.match));
		const now = deps.now();
		r.metricsKnown = true;
		r.keystrokes++;
		keys.record(want, correct, now);
		// Restarting the current chunk must not discard corrections made to a locked earlier chunk.
		if (run && r !== run && done.has(r)) {
			const baselineKeys = createKeyRecorder(restartBaseline.keyTallies);
			baselineKeys.record(want, correct, now);
			restartBaseline.keyTallies = baselineKeys.snapshot();
			restartBaseline.counters.keystrokes++;
			if (correct) {
				restartBaseline.counters.correctKeystrokes++;
				restartBaseline.counters.correctCharacters++;
			} else restartBaseline.counters.incorrectKeystrokes++;
		}
		if (!correct) {
			r.errors++;
			const word = wordAt(expected, charIndex);
			if (word !== '') r.mistakes.set(word, (r.mistakes.get(word) ?? 0) + 1);
			return false;
		}
		r.correct++;
		const replaceCharacter = (text: string, index: number): string => {
			const characters = Array.from(text);
			if (index < 0 || index >= characters.length) return text;
			characters[index] = got;
			return characters.join('');
		};
		const rawIndex = (start: number): number => {
			let raw = 0;
			let absolute = lineStart + utf16OffsetForCodePoints(line.text, start);
			for (let i = start; i < charIndex; i++) {
				if (!synthetic[i] && !automatic.has(absolute)) raw++;
				absolute += expected[i]?.length ?? 0;
			}
			return raw;
		};
		for (const [key, text] of r.typedByOffset) {
			const range = parseRangeKey(key);
			const index = charIndex - range.start;
			if (range.lineIndex !== lineIndex || index < 0 || index >= Array.from(text).length) continue;
			r.typedByOffset.set(key, replaceCharacter(text, index));
			const input = r.inputsByOffset.get(key);
			if (input !== undefined) r.inputsByOffset.set(key, replaceCharacter(input, rawIndex(range.start)));
		}
		const typedStart = Math.max(0, line.cursor - Array.from(line.typed).length);
		const localIndex = charIndex - typedStart;
		if (localIndex >= 0 && localIndex < Array.from(line.typed).length) {
			line.typed = replaceCharacter(line.typed, localIndex);
			if (line.inputValue !== undefined) line.inputValue = replaceCharacter(line.inputValue, rawIndex(typedStart));
		}
		line.typedRanges = line.typedRanges?.map((range) => ({
			...range, text: replaceCharacter(range.text, charIndex - range.start),
		}));
		line.charStates[charIndex] = 'correct';
		if (line.status === 'completed') r.lockedCorrect++;
		if (r.lineIndex === lineIndex) {
			const key = rangeKey(lineIndex, r.activeCharacterOffset);
			r.typed = Array.from(r.typedByOffset.get(key) ?? r.typed.join(''));
			r.inputValue = r.inputsByOffset.get(key) ?? r.inputValue;
			if (r === run) refreshActivePresentation(r);
		}
		return true;
	};

	return {
		style: 'lines',
		document: () => document,
		documentLayoutVersion: () => documentLayoutVersion,
		snapshot,
		typed,
		correctCharacter,
		finishTyping: finishNow,
		pause(): void {
			if (phase !== 'typing') return;
			syncTime();
			phase = 'paused';
			resumedAt = null;
		},
		resume(): void {
			if (phase !== 'paused') return;
			phase = 'typing';
			resumedAt = deps.now();
		},
		restartChunk(): void {
			if (!run || phase === 'finished' || done.has(run)) return;
			activeMs = run.activeAtStart;
			keys = createKeyRecorder(restartBaseline.keyTallies);
			const index = run.chunkIndex;
			const previousLines = document[index]?.lines;
			run = newRun(run.chunk, index, activeMs, layout, config.match);
			if (previousLines) {
				previousLines.splice(0, previousLines.length, ...run.presentation);
				run.presentation = previousLines;
			}
			runs[index] = run;
			refreshActivePresentation(run);
			if (phase === 'paused') {
				phase = 'typing';
			}
			if (phase === 'typing') resumedAt = deps.now();
		},
		enter(): boolean {
			if (phase === 'finished' || phase === 'paused' || !run || !run.exactCode) return false;
			const r = run;
			if (done.has(r) || r.presentation.slice(0, r.lineIndex).some((line) => line.status !== 'completed') || r.lines[r.lineIndex] !== '' || r.lineIndex + 1 >= r.lines.length) return false;
			startTyping();
			syncTime();
			checkLimits();
			if (phase !== 'typing' || run !== r || r.lines[r.lineIndex] !== '') return false;
			lockLine(r, '', 0);
			return true;
		},
		setLineLayout(next: LineLayout): void {
			layout = next;
			const r = run;
			if (!r || phase === 'finished' || done.has(r)) return;
			documentLayoutVersion++;
			for (const future of runs.slice(r.chunkIndex + 1)) {
				if (future.exactCode || done.has(future) || future.typedByOffset.size > 0 || future.presentation.some((line) => line.status === 'completed' || line.typedRanges?.length)) continue;
				const laidFuture = layoutLines(future.chunk.text, next);
				future.lines = laidFuture.map((line) => line.text);
				future.starts = laidFuture.map((line) => line.start);
				future.lineIndex = 0;
				future.presentation.splice(0, future.presentation.length, ...future.lines.map((text, lineIndex) => ({
					id: `${future.chunkIndex}:${lineIndex}`,
					chunkIndex: future.chunkIndex,
					lineIndex,
					text,
					status: 'pending' as const,
					typed: '',
					cursor: 0,
					charStates: evaluateLine(text, '', config.match),
					inputValue: '',
					autoConsumedOffsets: [],
				})));
			}
			if (r.exactCode) return;
			// A line that no longer fits is cut again too, carrying what has been typed onto the new lines.
			const active = r.lines[r.lineIndex];
			const activeRanges = [...r.typedByOffset.entries()].filter(([key, text]) => parseRangeKey(key).lineIndex === r.lineIndex && text !== '');
			const hasSparseActiveProgress = activeRanges.length > 1 || activeRanges.some(([key]) => parseRangeKey(key).start !== 0);
			if (!hasSparseActiveProgress && r.activeCharacterOffset === 0 && r.typed.length > 0 && next.kind === 'width' && active !== undefined && lineCells(active.trimEnd(), next.spaceCells ?? 1) > next.maxCells) {
				if (reflowActiveLine(r, next)) {
					checkLimits();
					return;
				}
			}
			// Otherwise keep every line up to and including the active one once it has been typed on.
			const activeHasProgress = r.activeCharacterOffset > 0 || [...r.typedByOffset.entries()].some(([key, text]) => parseRangeKey(key).lineIndex === r.lineIndex && text !== '') ||
				[...r.emptyRangeEndsByOffset.keys()].some((key) => parseRangeKey(key).lineIndex === r.lineIndex);
			const keep = activeHasProgress ? r.lineIndex + 1 : r.lineIndex;
			const from = r.starts[keep];
			const head = r.lines.slice(0, keep);
			const headStarts = r.starts.slice(0, keep);
			const laid = layoutLines(from === undefined ? '' : r.chunk.text.slice(from), layout);
			r.lines = [...head, ...laid.map((line) => line.text)];
			r.starts = [...headStarts, ...laid.map((line) => line.start + (from ?? 0))];
			const replacement = laid.map((line, index): LineDocumentLine => ({
				id: `${r.chunkIndex}:${keep + index}`,
				chunkIndex: r.chunkIndex,
				lineIndex: keep + index,
				text: line.text,
				status: 'pending',
				typed: '',
				cursor: 0,
				charStates: evaluateLine(line.text, '', config.match),
				inputValue: '',
				autoConsumedOffsets: [],
			}));
			r.presentation.splice(keep, r.presentation.length - keep, ...replacement);
			refreshActivePresentation(r);
		},
		activatePosition(chunkIndex: number, characterOffset: number): boolean {
			const reopenFinished = phase === 'finished';
			if ((reopenFinished && (config.preset.kind !== 'none' || !run)) || !Number.isInteger(chunkIndex) || !Number.isInteger(characterOffset)) return false;
			const target = runs[chunkIndex];
			if (!target || done.has(target) || characterOffset < 0 || characterOffset > target.chunk.text.length) return false;
			const code = target.chunk.text.charCodeAt(characterOffset);
			const previousCode = target.chunk.text.charCodeAt(characterOffset - 1);
			if ((code >= 0xdc00 && code <= 0xdfff && previousCode >= 0xd800 && previousCode <= 0xdbff)
				|| code === 0x0a || code === 0x0d) return false;
			const lineIndex = target.starts.reduce((found, start, index) => start <= characterOffset ? index : found, 0);
			const boundedLineIndex = Math.min(lineIndex, Math.max(target.lines.length - 1, 0));
			if (target.presentation[boundedLineIndex]?.status === 'completed') return false;
			const lineStart = target.starts[boundedLineIndex] ?? 0;
			const activeCharacterOffset = Array.from(target.chunk.text.slice(lineStart, characterOffset)).length;
			if (activeCharacterOffset > Array.from(target.lines[boundedLineIndex] ?? '').length) return false;
			syncTime();
			if (run && run !== target) {
				const oldActive = run.presentation[run.lineIndex];
				if (oldActive?.status === 'active') oldActive.status = 'pending';
			}
			if (target === run) target.activeOffsetsByLine.set(target.lineIndex, target.activeCharacterOffset);
			target.lineIndex = boundedLineIndex;
			target.activeCharacterOffset = activeCharacterOffset;
			target.activeOffsetsByLine.set(target.lineIndex, target.activeCharacterOffset);
			const activeLine = target.presentation[target.lineIndex];
			const activeRangeKey = rangeKey(target.lineIndex, target.activeCharacterOffset);
			let savedTyped = target.typedByOffset.get(activeRangeKey);
			if (savedTyped === undefined) {
				for (const [key, text] of target.typedByOffset) {
					const range = parseRangeKey(key);
					const chars = Array.from(text);
					const splitAt = target.activeCharacterOffset - range.start;
					if (range.lineIndex !== target.lineIndex || splitAt <= 0 || splitAt >= chars.length) continue;
					const lineStart = target.starts[target.lineIndex] ?? 0;
					const lineText = target.lines[target.lineIndex] ?? '';
					const splitOffset = lineStart + utf16OffsetForCodePoints(lineText, target.activeCharacterOffset);
					const oldAuto = target.autoConsumedByOffset.get(key) ?? [];
					const right = chars.slice(splitAt).join('');
					setOffsetValue(target.typedByOffset, key, chars.slice(0, splitAt).join(''));
					setOffsetValue(target.typedByOffset, activeRangeKey, right);
					const leftAuto = oldAuto.filter((offset) => offset < splitOffset);
					const rightAuto = oldAuto.filter((offset) => offset >= splitOffset);
					setOffsetValue(target.autoConsumedByOffset, key, leftAuto);
					setOffsetValue(target.autoConsumedByOffset, activeRangeKey, rightAuto);
					const automatic = new Set(rightAuto);
					const synthetic = syntheticMaskForText(target, lineStart, lineText);
					const toRawInput = (start: number, values: string[], auto: Set<number>): string => values.filter((_character, index) => {
						const cp = start + index;
						const offset = lineStart + utf16OffsetForCodePoints(lineText, cp);
						return !auto.has(offset) && !synthetic[cp];
					}).join('');
					setOffsetValue(target.inputsByOffset, key, toRawInput(range.start, chars.slice(0, splitAt), new Set(leftAuto)));
					const rawRight = toRawInput(target.activeCharacterOffset, chars.slice(splitAt), automatic);
					setOffsetValue(target.inputsByOffset, activeRangeKey, rawRight);
					savedTyped = right;
					break;
				}
			}
			if (savedTyped === undefined) {
				savedTyped = activeLine?.typedRanges?.find((range) => range.start === target.activeCharacterOffset)?.text;
			}
			savedTyped ??= '';
			target.typed = Array.from(savedTyped);
			target.inputValue = target.inputsByOffset.get(rangeKey(target.lineIndex, target.activeCharacterOffset))
				?? (target.activeCharacterOffset === 0 ? savedTyped : undefined)
				?? target.typed.join('');
			target.autoConsumedOffsets = autoOffsetsForLine(target, target.lineIndex);
			run = target;
			refreshActivePresentation(target);
			if (reopenFinished) {
				phase = 'typing';
				endedAt = null;
				resumedAt = deps.now();
			} else if (phase === 'typing') resumedAt = deps.now();
			return true;
		},
		tick(): void {
			syncTime();
			checkLimits();
		},
		attemptId: ensureAttemptId,
		toCheckpoint(meta): AttemptCheckpoint | null {
			if (startedAt === null || startedAtIso === null) return null;
			syncTime();
			const now = deps.now();
			const updatedAt = toLocalIso(new Date(now), deps.tzOffsetMinutes(new Date(now)));
			const t = totals();
			let activeOffset = 0;
			const characters: CheckpointCharacterState[] = runs.map((r) => {
				const isDone = done.has(r);
				const isActive = r === run;
				const { typed: typedStr, autoConsumedOffsets } = typedAndOffsetForRun(r, isDone, isActive);
			if (isActive) {
				const lineStart = r.starts[r.lineIndex] ?? 0;
				activeOffset = lineStart + utf16OffsetForCodePoints(r.lines[r.lineIndex] ?? '', r.activeCharacterOffset + r.typed.length);
			}
				return {
					chunkId: r.chunk.id,
					text: r.chunk.text,
					typed: typedStr,
					autoConsumedOffsets,
					completed: isDone,
					metrics: {
						keystrokes: r.keystrokes,
						correctKeystrokes: r.correct,
						incorrectKeystrokes: r.errors,
						correctCharacters: r.lockedCorrect + (!isDone ? uncommittedCorrect(r) : 0),
					completedWords: r.lockedWords + (!isDone ? r.presentation.reduce((sum, line) => sum + (line.status === 'completed' ? 0 : typedWordsInLine(line, false)), 0) : 0),
					},
				};
			});
			const lastRun = runs[runs.length - 1];
			const position = run
				? { chunkIndex: run.chunkIndex, chunkId: run.chunk.id, characterOffset: activeOffset }
				: lastRun
					? { chunkIndex: lastRun.chunkIndex, chunkId: lastRun.chunk.id, characterOffset: lastRun.chunk.text.length }
					: { chunkIndex: 0, chunkId: null, characterOffset: 0 };
			return {
				schemaVersion: CHECKPOINT_SCHEMA_VERSION,
				notePath: meta.notePath,
				markdownFingerprint: meta.markdownFingerprint,
				config: meta.config,
				configKey: checkpointConfigKey(meta.config),
				attemptId: ensureAttemptId(),
				startedAt: startedAtIso,
				updatedAt,
				position,
				characters,
				documentProgress: restore?.documentProgress,
				counters: {
					keystrokes: t.keystrokes,
					correctKeystrokes: t.correct,
					incorrectKeystrokes: Math.max(0, t.keystrokes - t.correct),
					correctCharacters: t.correctChars,
					completedChunks: done.size,
					completedWords: wordsDone(),
				},
				keyTallies: keys.snapshot(),
				weakWords: collectWeakWords(allRuns()),
				restartBaseline: cloneBaseline(restartBaseline),
				activeSeconds: activeMs / 1000,
			};
		},
		finish(): void {
			sealed = true;
			finishNow();
		},
		toSummary,
	};
}
