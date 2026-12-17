import { CHECKPOINT_SCHEMA_VERSION, checkpointConfigKey } from '../../core/checkpoint';
import type {
	AttemptCheckpoint,
	CheckpointCharacterState,
	CheckpointConfig,
	CheckpointCounters,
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
	/** Text typed on the active line. */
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
	/**
	 * Re-cut the lines for a new width. The line being typed on keeps its words once any have been
	 * typed; every line after it, and an untouched active line, is laid out again.
	 */
	setLineLayout(layout: LineLayout): void;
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

function collectWeakWords(runs: readonly ChunkRun[]): WeakWord[] {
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

function typedAndOffsetForRun(r: ChunkRun, isDone: boolean, isActive: boolean): { typed: string; offset: number; autoConsumedOffsets: number[] } {
	if (!isDone && !isActive) return { typed: '', offset: 0, autoConsumedOffsets: [] };
	const limit = isDone ? r.lines.length - 1 : r.lineIndex;
	let out = '';
	let posInChunk = 0;
		const autoConsumedOffsets: number[] = [];
	for (let i = 0; i <= limit; i++) {
		const lineText = r.lines[i];
		const lineStart = r.starts[i];
		if (lineText === undefined || lineStart === undefined) break;
		if (lineStart > posInChunk) out += r.chunk.text.slice(posInChunk, lineStart);
		const lineTyped = i < r.lineIndex || isDone ? (r.presentation[i]?.typed ?? '') : r.typed.join('');
		autoConsumedOffsets.push(...(r.presentation[i]?.autoConsumedOffsets ?? []));
		const typedCpLen = Array.from(lineTyped).length;
		out += lineTyped;
		posInChunk = lineStart + Array.from(lineText).slice(0, typedCpLen).join('').length;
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
		const states = evaluateLine(lineText, rawInput.join(''), matchForRun(r, match));
		const { nonSyntheticCount, nonSyntheticCorrect } = countSegmentProgress(r, lineStart, lineText, sliceStr, match);
		cursorCp += sliceCp.length;
		prevEndUtf16 = lineStart + lineText.length;

		if (completed) {
			const row = r.presentation[i];
			if (row) {
				row.status = 'completed';
				row.typed = sliceStr;
				row.cursor = sliceStr.length;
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
				row.cursor = sliceStr.length;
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
	const done: ChunkRun[] = [];
	let keys = createKeyRecorder(restore?.keyTallies ?? []);
	let layout = config.layout;
	const runs = chunks.map((chunk, index) => newRun(chunk, index, 0, layout, config.match));
	const document: LineDocumentChunk[] = runs.map((r) => ({ chunk: r.chunk, chunkIndex: r.chunkIndex, lines: r.presentation }));
	let fixedAttemptId: string | null = restore?.attemptId ?? null;
	const ensureAttemptId = (): string => {
		if (fixedAttemptId === null) fixedAttemptId = deps.newId();
		return fixedAttemptId;
	};
	let run: ChunkRun | null = runs[0] ?? null;
	let phase: Phase = run ? 'ready' : 'finished';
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
		run = null;
		for (let i = 0; i < runs.length; i++) {
			const r = runs[i]!;
			const entry = restore.characters[i];
			if (!entry) {
				if (!run) run = r;
				continue;
			}
			const activeLineIndex = r.exactCode && restore.position.chunkIndex === i
				? r.starts.reduce((found, start, lineIndex) => start <= restore.position.characterOffset ? lineIndex : found, 0)
				: undefined;
			applyRestoredEntry(r, entry.typed, entry.completed, config.match, activeLineIndex, entry.autoConsumedOffsets);
			if (entry.completed) {
				done.push(r);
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
		if (done.length > 0) {
			const lastDone = done[done.length - 1]!;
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

	/** Words finished so far: completed lines, plus words on the active line whose last letter has been typed. */
	const wordsDone = (): number => {
		let words = done.reduce((sum, r) => sum + r.lockedWords, 0);
		if (run) {
			words += run.lockedWords;
			const line = run.lines[run.lineIndex];
			if (line !== undefined) {
				const expected = Array.from(line);
				for (let i = 0; i < expected.length; i++) {
					const endsWord = expected[i] !== ' ' && (i + 1 === expected.length || expected[i + 1] === ' ');
					if (endsWord && run.typed.length >= i + 1) words += 1;
				}
			}
		}
		return words;
	};

	const checkLimits = (): void => {
		if (phase !== 'typing') return;
		if (activeMs >= timeLimitMs) finishNow();
		else if (config.preset.kind === 'words' && wordsDone() >= config.preset.count) finishNow();
	};

	const partialCorrect = (r: ChunkRun): number => {
		const line = r.lines[r.lineIndex];
		if (line === undefined) return 0;
		return countSegmentProgress(r, r.starts[r.lineIndex], line, r.typed.join(''), config.match).nonSyntheticCorrect;
	};

	const refreshActivePresentation = (r: ChunkRun): void => {
		const line = r.presentation[r.lineIndex];
		if (!line) return;
		line.status = 'active';
		line.typed = r.typed.join('');
		line.inputValue = r.inputValue;
		line.autoConsumedOffsets = r.autoConsumedOffsets.slice();
		line.cursor = line.typed.length;
		line.charStates = evaluateLine(line.text, line.inputValue ?? '', matchForRun(r, config.match));
	};
	if (run) refreshActivePresentation(run);

	const allRuns = (): ChunkRun[] => (run ? [...done, run] : done);

	const totals = (): { chars: number; correctChars: number; keystrokes: number; correct: number } => {
		let chars = 0;
		let correctChars = 0;
		let keystrokes = 0;
		let correct = 0;
		for (const r of allRuns()) {
			keystrokes += r.keystrokes;
			correct += r.correct;
			chars += r.keystrokes;
			correctChars += r.lockedCorrect + (r === run ? partialCorrect(r) : 0);
		}
		return { chars, correctChars, keystrokes, correct };
	};

	const completeChunk = (r: ChunkRun): void => {
		done.push(r);
		const next = runs[done.length];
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
					completedChunks: done.length,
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
		const presented = r.presentation[r.lineIndex];
		if (presented) {
			presented.status = 'completed';
			presented.typed = r.typed.join('');
			presented.inputValue = r.inputValue;
			presented.autoConsumedOffsets = r.autoConsumedOffsets.slice();
			presented.cursor = presented.typed.length;
			presented.charStates = evaluateLine(line, presented.inputValue ?? '', matchForRun(r, config.match));
		}
		r.lockedChars += totalChars ?? countSegmentProgress(r, r.starts[r.lineIndex], line, presented?.typed ?? r.typed.join(''), config.match).nonSyntheticCount;
		r.lockedCorrect += correctChars;
		r.lockedWords += countWords(line);
		r.lineIndex += 1;
		r.typed = [];
		r.autoConsumedOffsets = [];
		r.inputValue = '';
		refreshActivePresentation(r);
		if (r.lineIndex < r.lines.length) return;
		completeChunk(r);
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
				cursor: value.length,
				charStates: evaluateLine(line.text, value, config.match),
			};
		});
		r.presentation.splice(completedCount, r.presentation.length - completedCount, ...replacement);
		r.lineIndex += locks.length;
		r.typed = typedChars;
		const activeLine = rest[locks.length];
		const activeRaw = activeLine ? rawForLine(activeLine.text, activeLine.start, typedChars.join('')) : null;
		r.inputValue = activeRaw?.inputValue ?? '';
		r.autoConsumedOffsets = activeRaw?.autoConsumedOffsets ?? [];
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
		if (phase === 'finished' || phase === 'paused' || !run) return;
		startTyping();
		syncTime();
		checkLimits();
		if (phase !== 'typing') return;

		const r = run;
		const line = r.lines[r.lineIndex];
		if (line === undefined) return;
		const expected = Array.from(line);
		const mask = syntheticMaskForText(r, r.starts[r.lineIndex], line);
		const nextInput = Array.from(value.normalize('NFC')).join('');
		const prevInput = r.inputValue;
		let sourceUtf16 = 0;
		const syntheticOffsets: number[] = [];
		for (let index = 0; index < mask.length; index++) {
			if (mask[index]) syntheticOffsets.push(sourceUtf16);
			sourceUtf16 += expected[index]?.length ?? 0;
		}
		const aligned = r.exactCode
			? { typed: Array.from(nextInput).slice(0, expected.length).join(''), autoConsumedOffsets: [], matchedInput: Array.from(nextInput).slice(0, expected.length), syntheticInputOffsets: [] }
			: alignOptionalPunctuation(line, nextInput, config.match, syntheticOffsets);
		const next = Array.from(aligned.typed).slice(0, expected.length);
		const consumedSyntheticInput = new Set(aligned.syntheticInputOffsets);
		const storedInput = Array.from(nextInput).filter((_character, index) => !consumedSyntheticInput.has(index)).join('');

		const isExtension = storedInput.length > prevInput.length && prevInput === storedInput.slice(0, prevInput.length);
		const isTruncation = storedInput.length < prevInput.length && storedInput === prevInput.slice(0, storedInput.length);
		if (isTruncation) {
			if (config.match.backspace || config.match.stopOnError) {
				r.typed = next;
				r.inputValue = storedInput;
				r.autoConsumedOffsets = aligned.autoConsumedOffsets.map((offset) => (r.starts[r.lineIndex] ?? 0) + offset);
				refreshActivePresentation(r);
			}
			return;
		}
		if (!isExtension) return;

		const resultTyped = next;
		const previousAlignedCount = r.exactCode
			? Array.from(prevInput).length
			: alignOptionalPunctuation(line, prevInput, config.match, syntheticOffsets).matchedInput.filter((ch) => ch !== '').length;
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
				const word = wordAt(expected, linePos);
				if (word !== '') r.mistakes.set(word, (r.mistakes.get(word) ?? 0) + 1);
			}
		}
		r.typed = resultTyped;
		r.inputValue = storedInput;
		r.autoConsumedOffsets = aligned.autoConsumedOffsets.map((offset) => (r.starts[r.lineIndex] ?? 0) + offset);
		refreshActivePresentation(r);

		if (r.typed.length === expected.length) {
			const { nonSyntheticCount, nonSyntheticCorrect } = countSegmentProgress(r, r.starts[r.lineIndex], line, r.typed.join(''), config.match);
			if (!config.match.stopOnError || nonSyntheticCorrect === nonSyntheticCount) {
				lockLine(r, line, nonSyntheticCorrect, nonSyntheticCount);
			}
		}
		checkLimits();
	};

	const snapshot = (): LineSnapshot => {
		syncTime();
		const t = totals();
		const seconds = activeMs / 1000;
		const current = run;
		const lineCount = current?.lines.length ?? 0;
		return {
			phase,
			chunkIndex: Math.min(done.length, Math.max(chunks.length - 1, 0)),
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
			chunksDone: done.length,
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
				const partial = r === run ? r.typed.join('') : '';
				const completed = done.includes(r);
				const level = config.level ?? 1;
				return {
					chunkId: r.chunk.id,
					notePath: r.chunk.notePath,
					contentHash: r.chunk.contentHash,
					wordsTyped: r.lockedWords + countWords(partial),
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

	return {
		style: 'lines',
		document: () => document,
		snapshot,
		typed,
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
			if (!run || phase === 'finished') return;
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
			if (r.lines[r.lineIndex] !== '' || r.lineIndex + 1 >= r.lines.length) return false;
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
			if (!r || phase === 'finished') return;
			for (const future of runs.slice(r.chunkIndex + 1)) {
				if (future.exactCode) continue;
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
			if (r.typed.length > 0 && next.kind === 'width' && active !== undefined && lineCells(active.trimEnd(), next.spaceCells ?? 1) > next.maxCells) {
				if (reflowActiveLine(r, next)) {
					checkLimits();
					return;
				}
			}
			// Otherwise keep every line up to and including the active one once it has been typed on.
			const keep = r.typed.length === 0 ? r.lineIndex : r.lineIndex + 1;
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
				const isDone = done.includes(r);
				const isActive = r === run;
				const { typed: typedStr, offset, autoConsumedOffsets } = typedAndOffsetForRun(r, isDone, isActive);
				if (isActive) activeOffset = offset;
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
						correctCharacters: r.lockedCorrect + (isActive ? partialCorrect(r) : 0),
						completedWords: r.lockedWords + (isActive ? countWords(r.typed.join('')) : 0),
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
					completedChunks: done.length,
					completedWords: wordsDone(),
				},
				keyTallies: keys.snapshot(),
				weakWords: collectWeakWords(allRuns()),
				restartBaseline: cloneBaseline(restartBaseline),
				activeSeconds: activeMs / 1000,
			};
		},
		finish: finishNow,
		toSummary,
	};
}
