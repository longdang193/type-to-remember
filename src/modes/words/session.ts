import { alignOptionalPunctuation, charsMatch } from '../../core/match/match';
import { createKeyRecorder } from '../../core/keys/keystats';
import { toLocalIso, dayKey } from '../../core/stats/day';
import { accuracy, netWpm, rawWpm } from '../../core/stats/metrics';
import { qualifies } from '../../core/stats/qualify';
import type { Chunk, ChunkResult, MatchOptions, Preset, SessionSummary, Source, Thresholds, WeakWord } from '../../core/types';
import type { LineSessionDeps } from '../line/session';
import type { Phase, TypingSession, TypingSnapshot } from '../types';

export type WordState = 'correct' | 'wrong' | 'pending';

export interface WordSessionConfig {
	preset: Preset;
	match: MatchOptions;
	thresholds: Thresholds;
	/** Minutes after midnight at which a new day starts. */
	dayStartsAt: number;
	source: Source;
	/**
	 * Race rules: a space commits a word only when it is exactly right, so a mistake has to be fixed before
	 * you move on. Backspace always works.
	 */
	strict?: boolean;
	/** What the summary calls this mode. Defaults to the word box. */
	mode?: 'words' | 'race';
}

export interface WordSnapshot extends TypingSnapshot {
	/** The words of the current chunk. */
	words: string[];
	/** The word being typed. */
	wordIndex: number;
	/** What has been typed of that word so far. */
	typed: string;
	/** How each word of the chunk went so far. */
	states: WordState[];
	/** Seconds spent on this chunk so far (active time). */
	chunkSeconds: number;
	/** Characters in the chunk's text, words and the spaces between them. */
	chunkChars: number;
	/** How far through those characters you are: finished words and their spaces, plus the right letters of the current word. */
	progressChars: number;
}

export type WordSession = TypingSession<WordSnapshot>;

interface WordRun {
	chunk: Chunk;
	words: string[];
	index: number;
	typed: string[];
	states: WordState[];
	keystrokes: number;
	correct: number;
	errors: number;
	/** Characters (and the space after each) of the words typed right. */
	correctChars: number;
	/** Wrong keystrokes in the word being typed, kept so a wrong word can be noted. */
	wordErrors: number;
	mistakes: Map<string, number>;
	/** Session active time when this chunk started, so a restart can rewind. */
	activeAtStart: number;
}

/** The words of a chunk: whatever is between white space, so a heading is words like any other. */
export function splitWords(text: string): string[] {
	return text.split(/\s+/).filter((word) => word !== '');
}

function newRun(chunk: Chunk, activeAtStart: number): WordRun {
	const words = splitWords(chunk.text);
	return {
		chunk,
		words,
		index: 0,
		typed: [],
		states: words.map(() => 'pending'),
		keystrokes: 0,
		correct: 0,
		errors: 0,
		correctChars: 0,
		wordErrors: 0,
		mistakes: new Map<string, number>(),
		activeAtStart,
	};
}

/** Characters of the chunk that are done: finished words with their spaces, plus the right letters typed of the current word. */
function progressOf(r: WordRun): number {
	let chars = 0;
	for (let i = 0; i < r.index; i++) chars += Array.from(r.words[i] ?? '').length + 1;
	const expected = Array.from(r.words[r.index] ?? '');
	for (let i = 0; i < r.typed.length && i < expected.length; i++) {
		if (r.typed[i] !== expected[i]) break;
		chars += 1;
	}
	return chars;
}

const plain = (word: string): string => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/**
 * Pure word-box state machine (10FastFingers style). You type one word at a time; a space commits it,
 * right or wrong, and you cannot go back to an earlier word. The last word of a chunk commits by itself
 * when it is as long as the word it stands for. Accuracy counts every keystroke, as in the line mode.
 */
export function createWordSession(chunks: Chunk[], config: WordSessionConfig, deps: LineSessionDeps): WordSession {
	const done: WordRun[] = [];
	const keys = createKeyRecorder();
	let run: WordRun | null = chunks[0] ? newRun(chunks[0], 0) : null;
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

	const allRuns = (): WordRun[] => (run ? [...done, run] : done);
	const committed = (r: WordRun): number => r.states.filter((s) => s !== 'pending').length;
	const wordsDone = (): number => allRuns().reduce((sum, r) => sum + committed(r), 0);

	const checkLimits = (): void => {
		if (phase !== 'typing') return;
		if (activeMs >= timeLimitMs) finishNow();
		else if (config.preset.kind === 'words' && wordsDone() >= config.preset.count) finishNow();
	};

	const totals = (): { chars: number; correctChars: number; keystrokes: number; correct: number } => {
		let chars = 0;
		let correctChars = 0;
		let keystrokes = 0;
		let correct = 0;
		for (const r of allRuns()) {
			keystrokes += r.keystrokes;
			correct += r.correct;
			chars += r.keystrokes;
			correctChars += r.correctChars;
		}
		return { chars, correctChars, keystrokes, correct };
	};

	const isRight = (expected: string, typedWord: string): boolean => {
		const e = Array.from(expected);
		const aligned = config.match.punctuationStrict ? { typed: typedWord } : alignOptionalPunctuation(expected, typedWord, config.match);
		const t = Array.from(aligned.typed);
		return e.length === t.length && e.every((ch, i) => charsMatch(ch, t[i] ?? '', config.match));
	};
	const isComplete = (expected: string, input: string): boolean => {
		const aligned = config.match.punctuationStrict ? input : alignOptionalPunctuation(expected, input, config.match).typed;
		return Array.from(aligned).length >= Array.from(expected).length;
	};

	/** Settle the word being typed: it is right or wrong, and the next word is up. */
	const commit = (r: WordRun, typedWord: string): void => {
		const expected = r.words[r.index] ?? '';
		const right = isRight(expected, typedWord);
		r.states[r.index] = right ? 'correct' : 'wrong';
		if (right) r.correctChars += Array.from(expected).length + (r.index < r.words.length - 1 ? 1 : 0);
		if (r.wordErrors > 0 || !right) {
			const key = plain(expected);
			if (key !== '') r.mistakes.set(key, (r.mistakes.get(key) ?? 0) + Math.max(1, r.wordErrors));
		}
		r.wordErrors = 0;
		r.index += 1;
		r.typed = [];
		if (r.index < r.words.length) return;
		done.push(r);
		const next = chunks[done.length];
		if (next) run = newRun(next, activeMs);
		else {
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
		const expected = Array.from(r.words[r.index] ?? '');
		const normalised = value.normalize('NFC');
		const space = normalised.search(/\s/);
		const prev = r.typed;

		if (space === 0) return; // a space with nothing before it does nothing
		const next = Array.from(space > 0 ? normalised.slice(0, space) : normalised);

		const isExtension = next.length > prev.length && prev.every((ch, i) => ch === next[i]);
		const isTruncation = next.length < prev.length && next.every((ch, i) => ch === prev[i]);
		if (isTruncation) {
			if (config.match.backspace || config.strict) r.typed = next;
			return;
		}
		const unchanged = next.length === prev.length && prev.every((ch, i) => ch === next[i]);
		if (!isExtension && !unchanged) return;

		for (let i = prev.length; i < next.length; i++) {
			const ok = i < expected.length && charsMatch(expected[i] ?? '', next[i] ?? '', config.match);
			keys.record(expected[i] ?? '', ok, deps.now());
			r.keystrokes += 1;
			if (ok) r.correct += 1;
			else {
				r.errors += 1;
				r.wordErrors += 1;
			}
		}
		r.typed = next;

		const word = r.words[r.index] ?? '';
		if (space > 0) {
			if (config.strict && !isRight(word, next.join(''))) {
				// Race rules: the word is not right yet, so the space is a mistake and nothing moves on.
				r.keystrokes += 1;
				r.errors += 1;
				return;
			}
			// The space itself is a keystroke, and a right one.
			r.keystrokes += 1;
			r.correct += 1;
			commit(r, next.join(''));
		} else if (r.index === r.words.length - 1 && isComplete(r.words[r.index] ?? '', next.join(''))) {
			if (!config.strict || isRight(word, next.join(''))) commit(r, next.join(''));
		}
		checkLimits();
	};

	const snapshot = (): WordSnapshot => {
		syncTime();
		const t = totals();
		const seconds = activeMs / 1000;
		const current = run;
		return {
			phase,
			chunkIndex: Math.min(done.length, Math.max(chunks.length - 1, 0)),
			chunkCount: chunks.length,
			chunk: current?.chunk ?? null,
			activeSeconds: seconds,
			netWpm: netWpm(t.correctChars, seconds),
			rawWpm: rawWpm(t.chars, seconds),
			accuracy: accuracy(t.correct, t.keystrokes),
			chunkProgress: current && current.words.length > 0 ? current.index / current.words.length : 1,
			chunksDone: done.length,
			wordsDone: wordsDone(),
			words: current?.words ?? [],
			wordIndex: current?.index ?? 0,
			typed: current?.typed.join('') ?? '',
			states: current?.states.slice() ?? [],
			chunkSeconds: current ? Math.max(0, activeMs - current.activeAtStart) / 1000 : 0,
			chunkChars: current ? current.words.join(' ').length : 0,
			progressChars: current ? progressOf(current) : 0,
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
			.map((r) => ({
				chunkId: r.chunk.id,
				notePath: r.chunk.notePath,
				contentHash: r.chunk.contentHash,
				wordsTyped: committed(r),
				accuracy: accuracy(r.correct, r.keystrokes),
				errors: r.errors,
				recallScore: null,
				completed: done.includes(r),
			}));

		const mistakes = new Map<string, number>();
		for (const r of allRuns()) for (const [word, count] of r.mistakes) mistakes.set(word, (mistakes.get(word) ?? 0) + count);
		const weakWords: WeakWord[] = [...mistakes.entries()]
			.map(([word, errors]) => ({ word, errors }))
			.sort((a, b) => b.errors - a.errors || a.word.localeCompare(b.word))
			.slice(0, 10);

		const summary: SessionSummary = {
			sessionId: deps.newId(),
			startedAt: toLocalIso(startDate, deps.tzOffsetMinutes(startDate)),
			endedAt: toLocalIso(endDate, deps.tzOffsetMinutes(endDate)),
			dayKey: dayKey(startDate, config.dayStartsAt, deps.tzOffsetMinutes(startDate)),
			mode: config.mode ?? 'words',
			level: 1,
			preset: presetName(config.preset),
			activeSeconds: seconds,
			chunks: chunkResults,
			netWpm: netWpm(t.correctChars, seconds),
			rawWpm: rawWpm(t.chars, seconds),
			wpmKind: 'live',
			accuracy: accuracy(t.correct, t.keystrokes),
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
		style: config.mode ?? 'words',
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
			if (phase === 'paused') phase = 'typing';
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

function presetName(preset: Preset): string {
	switch (preset.kind) {
		case 'none':
			return 'none';
		case 'time':
			return `time-${preset.seconds}`;
		case 'words':
			return `words-${preset.count}`;
	}
}
