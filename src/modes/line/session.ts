import { splitIntoLines } from '../../core/chunk/lines';
import { charsMatch, evaluateLine } from '../../core/match/match';
import { toLocalIso, dayKey } from '../../core/stats/day';
import { accuracy, netWpm, rawWpm } from '../../core/stats/metrics';
import { qualifies } from '../../core/stats/qualify';
import { countWords } from '../../core/text';
import type { Chunk, ChunkResult, MatchOptions, SessionSummary, Source, Thresholds, WeakWord } from '../../core/types';

export type Preset = { kind: 'none' } | { kind: 'time'; seconds: number } | { kind: 'words'; count: number };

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
	match: MatchOptions;
	thresholds: Thresholds;
	/** Minutes after midnight at which a new day starts. */
	dayStartsAt: number;
	source: Source;
}

/** Everything non-deterministic is injected, so sessions replay exactly in tests. */
export interface LineSessionDeps {
	/** Epoch milliseconds. */
	now(): number;
	newId(): string;
	/** Minutes east of UTC at the given moment. */
	tzOffsetMinutes(at: Date): number;
}

export type Phase = 'ready' | 'typing' | 'paused' | 'finished';

export interface LineSnapshot {
	phase: Phase;
	chunkIndex: number;
	chunkCount: number;
	chunk: Chunk | null;
	lines: string[];
	lineIndex: number;
	/** Text typed on the active line. */
	typed: string;
	activeSeconds: number;
	netWpm: number;
	rawWpm: number;
	accuracy: number;
	/** 0 to 1 through the current chunk, by lines. */
	chunkProgress: number;
	/** Chunks completed so far, out of chunkCount. */
	chunksDone: number;
	/** Words completed so far (completed lines). */
	wordsDone: number;
}

export interface LineSession {
	snapshot(): LineSnapshot;
	typed(value: string): void;
	pause(): void;
	resume(): void;
	restartChunk(): void;
	tick(): void;
	finish(): void;
	/** Null when nothing was typed. */
	toSummary(): SessionSummary | null;
}

interface ChunkRun {
	chunk: Chunk;
	lines: string[];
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

function newRun(chunk: Chunk, activeAtStart: number): ChunkRun {
	return {
		chunk,
		lines: splitIntoLines(chunk.text),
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
	let run: ChunkRun | null = chunks[0] ? newRun(chunks[0], 0) : null;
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

	const wordsDone = (): number =>
		done.reduce((sum, r) => sum + r.lockedWords, 0) + (run?.lockedWords ?? 0);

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

	const lockLine = (r: ChunkRun, line: string, correctChars: number): void => {
		r.lockedChars += Array.from(line).length;
		r.lockedCorrect += correctChars;
		r.lockedWords += countWords(line);
		r.lineIndex += 1;
		r.typed = [];
		if (r.lineIndex < r.lines.length) return;
		done.push(r);
		const next = chunks[done.length];
		if (next) {
			run = newRun(next, activeMs);
		} else {
			run = null;
			finishNow();
		}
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
			if (config.match.backspace || config.match.stopOnError) r.typed = next;
			return;
		}
		if (!isExtension) return;

		for (let i = prev.length; i < next.length; i++) {
			const want = expected[i] ?? '';
			const got = next[i] ?? '';
			r.keystrokes += 1;
			if (charsMatch(want, got, config.match)) {
				r.correct += 1;
			} else {
				r.errors += 1;
				const word = wordAt(expected, i);
				if (word !== '') r.mistakes.set(word, (r.mistakes.get(word) ?? 0) + 1);
			}
		}
		r.typed = next;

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
				return {
					chunkId: r.chunk.id,
					notePath: r.chunk.notePath,
					contentHash: r.chunk.contentHash,
					wordsTyped: r.lockedWords + countWords(partial),
					accuracy: accuracy(r.correct, r.keystrokes),
					errors: r.errors,
					recallScore: null,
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
			level: 1,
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
		return summary;
	};

	return {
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
			run = newRun(run.chunk, activeMs);
			if (phase === 'paused') {
				phase = 'typing';
			}
			if (phase === 'typing') resumedAt = deps.now();
		},
		tick(): void {
			syncTime();
			checkLimits();
		},
		finish: finishNow,
		toSummary,
	};
}
