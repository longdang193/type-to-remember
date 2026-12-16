import { layoutLines, lineCells } from '../../core/chunk/lines';
import { charsMatch, evaluateLine } from '../../core/match/match';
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
}

export interface LineDocumentLine {
	/** Stable within the selected session content, even when chunk IDs or text repeat. */
	id: string;
	chunkIndex: number;
	lineIndex: number;
	text: string;
	status: 'completed' | 'active' | 'pending';
	typed: string;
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
	tick(): void;
	finish(): void;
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
}

function newRun(chunk: Chunk, chunkIndex: number, activeAtStart: number, layout: LineLayout, match: MatchOptions): ChunkRun {
	const laid = layoutLines(chunk.text, layout);
	const run: ChunkRun = {
		chunk,
		chunkIndex,
		lines: laid.map((line) => line.text),
		presentation: [],
		starts: laid.map((line) => line.start),
		lineIndex: 0,
		typed: [],
		lockedChars: 0,
		lockedCorrect: 0,
		lockedWords: 0,
		keystrokes: 0,
		correct: 0,
		errors: 0,
		mistakes: new Map<string, number>(),
		activeAtStart,
	};
	run.presentation = run.lines.map((text, lineIndex) => ({
		id: `${chunkIndex}:${lineIndex}`,
		chunkIndex,
		lineIndex,
		text,
		status: 'pending',
		typed: '',
		cursor: 0,
		charStates: evaluateLine(text, '', match),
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

/**
 * Pure line-by-line state machine (mode 1). The view reports the active input's value and key
 * events; this decides what is correct, when a line locks, and what the summary says.
 */
export function createLineSession(chunks: Chunk[], config: LineSessionConfig, deps: LineSessionDeps): LineSession {
	const done: ChunkRun[] = [];
	const keys = createKeyRecorder();
	let layout = config.layout;
	const runs = chunks.map((chunk, index) => newRun(chunk, index, 0, layout, config.match));
	const document: LineDocumentChunk[] = runs.map((r) => ({ chunk: r.chunk, chunkIndex: r.chunkIndex, lines: r.presentation }));
	let run: ChunkRun | null = runs[0] ?? null;
	let phase: Phase = run ? 'ready' : 'finished';
	let startedAt: number | null = null;
	let endedAt: number | null = null;
	let activeMs = 0;
	let resumedAt: number | null = null;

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
		return evaluateLine(line, r.typed.join(''), config.match).filter((s) => s === 'correct').length;
	};

	const refreshActivePresentation = (r: ChunkRun): void => {
		const line = r.presentation[r.lineIndex];
		if (!line) return;
		line.status = 'active';
		line.typed = r.typed.join('');
		line.cursor = line.typed.length;
		line.charStates = evaluateLine(line.text, line.typed, config.match);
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
		} else {
			run = null;
			finishNow();
		}
	};

	const lockLine = (r: ChunkRun, line: string, correctChars: number): void => {
		const presented = r.presentation[r.lineIndex];
		if (presented) {
			presented.status = 'completed';
			presented.typed = r.typed.join('');
			presented.cursor = presented.typed.length;
			presented.charStates = evaluateLine(line, presented.typed, config.match);
		}
		r.lockedChars += Array.from(line).length;
		r.lockedCorrect += correctChars;
		r.lockedWords += countWords(line);
		r.lineIndex += 1;
		r.typed = [];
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
		let typedChars = r.typed.slice();
		const locks: { text: string; typed: string; correct: number; length: number }[] = [];
		let index = 0;
		while (index < rest.length) {
			const line = rest[index];
			if (!line) break;
			const length = Array.from(line.text).length;
			if (typedChars.length < length) break;
			const correct = evaluateLine(line.text, typedChars.slice(0, length).join(''), config.match).filter((s) => s === 'correct').length;
			if (config.match.stopOnError && correct !== length) return false;
			locks.push({ text: line.text, typed: typedChars.slice(0, length).join(''), correct, length });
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
		const replacement = rest.map((line, index): LineDocumentLine => {
			const locked = locks[index];
			const isActive = index === locks.length;
			const value = locked?.typed ?? (isActive ? typedChars.join('') : '');
			return {
				id: `${r.chunkIndex}:${completedCount + index}`,
				chunkIndex: r.chunkIndex,
				lineIndex: completedCount + index,
				text: line.text,
				status: locked ? 'completed' : isActive ? 'active' : 'pending',
				typed: value,
				cursor: value.length,
				charStates: evaluateLine(line.text, value, config.match),
			};
		});
		r.presentation.splice(completedCount, r.presentation.length - completedCount, ...replacement);
		r.lineIndex += locks.length;
		r.typed = typedChars;
		refreshActivePresentation(r);
		if (r.lineIndex >= r.lines.length) completeChunk(r);
		return true;
	};

	const typed = (value: string): void => {
		if (phase === 'finished' || phase === 'paused' || !run) return;
		if (phase === 'ready') {
			phase = 'typing';
			startedAt = deps.now();
			resumedAt = startedAt;
		}
		syncTime();
		checkLimits();
		if (phase !== 'typing') return;

		const r = run;
		const line = r.lines[r.lineIndex];
		if (line === undefined) return;
		const expected = Array.from(line);
		const next = Array.from(value.normalize('NFC')).slice(0, expected.length);
		const prev = r.typed;

		const isExtension = next.length > prev.length && prev.every((ch, i) => ch === next[i]);
		const isTruncation = next.length < prev.length && next.every((ch, i) => ch === prev[i]);
		if (isTruncation) {
			if (config.match.backspace || config.match.stopOnError) {
				r.typed = next;
				refreshActivePresentation(r);
			}
			return;
		}
		if (!isExtension) return;

		for (let i = prev.length; i < next.length; i++) {
			const want = expected[i] ?? '';
			const got = next[i] ?? '';
			r.keystrokes += 1;
			const ok = charsMatch(want, got, config.match);
			keys.record(want, ok, deps.now());
			if (ok) {
				r.correct += 1;
			} else {
				r.errors += 1;
				const word = wordAt(expected, i);
				if (word !== '') r.mistakes.set(word, (r.mistakes.get(word) ?? 0) + 1);
			}
		}
		r.typed = next;
		refreshActivePresentation(r);

		if (next.length === expected.length) {
			const states = evaluateLine(line, next.join(''), config.match);
			const correctChars = states.filter((s) => s === 'correct').length;
			if (!config.match.stopOnError || correctChars === expected.length) lockLine(r, line, correctChars);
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
			.filter((r) => r.keystrokes > 0)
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

		const mistakes = new Map<string, number>();
		for (const r of allRuns()) {
			for (const [word, count] of r.mistakes) mistakes.set(word, (mistakes.get(word) ?? 0) + count);
		}
		const weakWords: WeakWord[] = [...mistakes.entries()]
			.map(([word, errors]) => ({ word, errors }))
			.sort((a, b) => b.errors - a.errors || a.word.localeCompare(b.word))
			.slice(0, 10);

		const acc = accuracy(t.correct, t.keystrokes);
		const summary: SessionSummary = {
			sessionId: deps.newId(),
			startedAt: toLocalIso(startDate, deps.tzOffsetMinutes(startDate)),
			endedAt: toLocalIso(endDate, deps.tzOffsetMinutes(endDate)),
			dayKey: dayKey(startDate, config.dayStartsAt, deps.tzOffsetMinutes(startDate)),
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
		setLineLayout(next: LineLayout): void {
			layout = next;
			const r = run;
			if (!r || phase === 'finished') return;
			for (const future of runs.slice(r.chunkIndex + 1)) {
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
				})));
			}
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
			}));
			r.presentation.splice(keep, r.presentation.length - keep, ...replacement);
			refreshActivePresentation(r);
		},
		tick(): void {
			syncTime();
			checkLimits();
		},
		finish: finishNow,
		toSummary,
	};
}
