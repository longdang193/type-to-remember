import { describe, expect, it } from 'vitest';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import type { Chunk, MatchOptions, Preset } from '../../core/types';
import type { LineSessionDeps } from '../line/session';
import { createWordSession, splitWords } from './session';
import type { WordSession } from './session';

class FakeClock {
	constructor(public ms = Date.UTC(2026, 9, 22, 10, 0, 0)) {}
	advance(seconds: number): void {
		this.ms += seconds * 1000;
	}
}

function makeDeps(clock: FakeClock): LineSessionDeps {
	let n = 0;
	return { now: () => clock.ms, newId: () => `session-${++n}`, tzOffsetMinutes: () => 60 };
}

function makeChunk(text: string, index = 0): Chunk {
	return {
		id: `hash${index}:0`,
		notePath: 'n.md',
		headingPath: [],
		text,
		wordCount: text.split(/\s+/).length,
		keyTerms: [],
		contentHash: `hash${index}`,
		index,
	};
}

function setup(chunks: Chunk[], over: { preset?: Preset; match?: Partial<MatchOptions> } = {}): { session: WordSession; clock: FakeClock } {
	const clock = new FakeClock();
	const session = createWordSession(
		chunks,
		{
			preset: over.preset ?? { kind: 'none' },
			match: { ...DEFAULT_MATCH_OPTIONS, ...over.match },
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
		},
		makeDeps(clock),
	);
	return { session, clock };
}

/** Type one character at a time, as a real input would; the input empties when a word is committed. */
function typeChars(session: WordSession, text: string): void {
	let value = session.snapshot().typed;
	for (const ch of text) {
		value += ch;
		session.typed(value);
		value = session.snapshot().typed;
	}
}

const FOUR = 'alpha bravo charlie delta';

describe('splitWords', () => {
	it('splits on any white space and drops empties', () => {
		expect(splitWords('  one two\tthree\nfour  ')).toEqual(['one', 'two', 'three', 'four']);
		expect(splitWords('')).toEqual([]);
	});
});

describe('word session', () => {
	it('uses optional punctuation at word edges in Words and Race with the shared matcher setting', () => {
		const { session } = setup([makeChunk('hello, world!')]);
		typeChars(session, 'hello world');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.accuracy).toBe(1);
	});
	it('starts ready on the first word, with no summary before typing', () => {
		const { session } = setup([makeChunk(FOUR)]);
		const snap = session.snapshot();
		expect(snap).toMatchObject({ phase: 'ready', wordIndex: 0, typed: '', words: ['alpha', 'bravo', 'charlie', 'delta'], wordsDone: 0 });
		expect(snap.states).toEqual(['pending', 'pending', 'pending', 'pending']);
		expect(session.toSummary()).toBeNull();
	});

	it('starts the timer on the first keystroke, not before', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		clock.advance(30);
		session.tick();
		expect(session.snapshot().activeSeconds).toBe(0);
		session.typed('a');
		clock.advance(5);
		expect(session.snapshot().activeSeconds).toBe(5);
	});

	it('commits a right word on a space and moves to the next', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha ');
		const snap = session.snapshot();
		expect(snap.wordIndex).toBe(1);
		expect(snap.typed).toBe('');
		expect(snap.states[0]).toBe('correct');
		expect(snap.wordsDone).toBe(1);
	});

	it('commits a wrong word too, marks it wrong, and does not wait for a fix', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpxa ');
		expect(session.snapshot().states[0]).toBe('wrong');
		expect(session.snapshot().wordIndex).toBe(1);
	});

	it('commits a word typed short or long as wrong', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alp ');
		typeChars(session, 'bravoo ');
		expect(session.snapshot().states.slice(0, 2)).toEqual(['wrong', 'wrong']);
	});

	it('lets you backspace inside a word, and counts the mistake all the same', () => {
		const { session } = setup([makeChunk(FOUR)]);
		session.typed('a');
		session.typed('ax');
		session.typed('a');
		session.typed('al');
		const snap = session.snapshot();
		expect(snap.typed).toBe('al');
		expect(snap.accuracy).toBeCloseTo(2 / 3);
	});

	it('blocks backspace when it is turned off', () => {
		const { session } = setup([makeChunk(FOUR)], { match: { backspace: false } });
		session.typed('a');
		session.typed('al');
		session.typed('a');
		expect(session.snapshot().typed).toBe('al');
	});

	it('ignores a space typed before any letter', () => {
		const { session } = setup([makeChunk(FOUR)]);
		session.typed(' ');
		expect(session.snapshot().wordIndex).toBe(0);
		expect(session.snapshot().typed).toBe('');
	});

	it('rejects edits that are not an append or a truncation', () => {
		const { session } = setup([makeChunk(FOUR)]);
		session.typed('alp');
		session.typed('xlp');
		expect(session.snapshot().typed).toBe('alp');
	});

	it('counts letters past the end of a word as mistakes', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alphaXY ');
		const summary = session.toSummary();
		expect(summary?.chunks[0]?.errors).toBe(2);
	});

	it('is not case sensitive unless asked', () => {
		const lenient = setup([makeChunk(FOUR)]);
		typeChars(lenient.session, 'ALPHA ');
		expect(lenient.session.snapshot().states[0]).toBe('correct');
		const strict = setup([makeChunk(FOUR)], { match: { caseSensitive: true } });
		typeChars(strict.session, 'ALPHA ');
		expect(strict.session.snapshot().states[0]).toBe('wrong');
	});

	it('commits the last word of a chunk by itself when it is long enough, and finishes', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha bravo charlie delta');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().chunksDone).toBe(1);
		expect(session.toSummary()?.chunks[0]?.completed).toBe(true);
	});

	it('lets a short last word be committed with a space', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha bravo charlie del ');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().states).toEqual([]);
	});

	it('moves on to the next chunk', () => {
		const { session } = setup([makeChunk(FOUR, 0), makeChunk('echo foxtrot', 1)]);
		typeChars(session, 'alpha bravo charlie delta');
		const snap = session.snapshot();
		expect(snap.chunksDone).toBe(1);
		expect(snap.chunk?.id).toBe('hash1:0');
		expect(snap.words).toEqual(['echo', 'foxtrot']);
		expect(snap.phase).toBe('typing');
	});

	it('computes accuracy from keystrokes, counting each space as a right one', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha bravx ');
		const summary = session.toSummary();
		// alpha (5) + space + bravx (5, one wrong) + space = 12 keystrokes, 11 right
		expect(summary?.accuracy).toBeCloseTo(11 / 12);
		expect(summary?.chunks[0]?.errors).toBe(1);
	});

	it('computes WPM from the characters of the words typed right, with their spaces', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha ');
		clock.advance(30);
		typeChars(session, 'bravo ');
		const summary = session.toSummary();
		// alpha + space + bravo + space = 12 right characters over 30 s: 12 / 5 / 0.5 = 4.8 wpm
		expect(summary?.netWpm).toBeCloseTo(4.8);
		expect(summary?.rawWpm).toBeCloseTo(4.8);
	});

	it('keeps raw above net when words are wrong', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpxa ');
		clock.advance(30);
		const summary = session.toSummary();
		expect(summary?.rawWpm).toBeGreaterThan(summary?.netWpm ?? 0);
		expect(summary?.netWpm).toBe(0);
	});

	it('finishes a word limit on the committed word', () => {
		const { session } = setup([makeChunk(FOUR)], { preset: { kind: 'words', count: 2 } });
		typeChars(session, 'alpha ');
		expect(session.snapshot().phase).toBe('typing');
		typeChars(session, 'bravo ');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.chunks[0]?.wordsTyped).toBe(2);
		expect(session.toSummary()?.preset).toBe('words-2');
	});

	it('ends mid-chunk when a time preset runs out, recording partial progress', () => {
		const { session, clock } = setup([makeChunk(FOUR)], { preset: { kind: 'time', seconds: 15 } });
		typeChars(session, 'alpha ');
		clock.advance(10);
		session.tick();
		expect(session.snapshot().phase).toBe('typing');
		clock.advance(10);
		session.tick();
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().activeSeconds).toBe(15);
		const summary = session.toSummary();
		expect(summary?.chunks[0]).toMatchObject({ wordsTyped: 1, completed: false });
	});

	it('pauses and excludes paused time', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		session.typed('a');
		clock.advance(4);
		session.pause();
		clock.advance(100);
		expect(session.snapshot().activeSeconds).toBe(4);
		session.typed('al');
		expect(session.snapshot().typed).toBe('a');
		session.resume();
		clock.advance(3);
		expect(session.snapshot().activeSeconds).toBe(7);
	});

	it('restarts the chunk: words, keystrokes and its time are discarded', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha bra');
		clock.advance(12);
		session.restartChunk();
		const snap = session.snapshot();
		expect(snap.wordIndex).toBe(0);
		expect(snap.typed).toBe('');
		expect(snap.states.every((s) => s === 'pending')).toBe(true);
		expect(snap.activeSeconds).toBe(0);
		expect(snap.accuracy).toBe(0);
	});

	it('notes the words that were mistyped', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpxa bravo chorlie ');
		expect(session.toSummary()?.weakWords).toEqual([
			{ word: 'alpha', errors: 1 },
			{ word: 'charlie', errors: 1 },
		]);
	});

	it('writes a summary that keeps the shared contract', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpha bravo charlie delta');
		const summary = session.toSummary();
		expect(summary).toMatchObject({ mode: 'words', level: 1, wpmKind: 'live', source: 'note', preset: 'none', accuracy: 1 });
		expect(summary?.chunks[0]).toMatchObject({ chunkId: 'hash0:0', notePath: 'n.md', recallScore: null, completed: true, wordsTyped: 4 });
		expect(summary?.sessionId).toBe('session-1');
	});

	it('handles a chunk with no words', () => {
		const { session } = setup([makeChunk('   ')]);
		expect(session.snapshot().words).toEqual([]);
	});
});

describe('race rules (strict)', () => {
	function strict(chunks: Chunk[], over: { match?: Partial<MatchOptions>; preset?: Preset } = {}): { session: WordSession; clock: FakeClock } {
		const clock = new FakeClock();
		const session = createWordSession(
			chunks,
			{
				preset: over.preset ?? { kind: 'none' },
				match: { ...DEFAULT_MATCH_OPTIONS, ...over.match },
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				strict: true,
				mode: 'race',
			},
			makeDeps(clock),
		);
		return { session, clock };
	}

	it('keeps Race word commits consistent with optional punctuation', () => {
		const { session } = strict([makeChunk('hello, world!')]);
		typeChars(session, 'hello world');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.accuracy).toBe(1);
	});

	it('does not move on from a word that is not right, and counts the space as a mistake', () => {
		const { session } = strict([makeChunk(FOUR)]);
		typeChars(session, 'alpxa');
		session.typed('alpxa ');
		const snap = session.snapshot();
		expect(snap.wordIndex).toBe(0);
		expect(snap.typed).toBe('alpxa');
		expect(snap.states[0]).toBe('pending');
		expect(session.toSummary()?.chunks[0]?.errors).toBe(2);
	});

	it('moves on once the word has been fixed', () => {
		const { session } = strict([makeChunk(FOUR)]);
		typeChars(session, 'alpxa');
		session.typed('alpx');
		session.typed('alp');
		typeChars(session, 'ha ');
		expect(session.snapshot().wordIndex).toBe(1);
		expect(session.snapshot().states[0]).toBe('correct');
	});

	it('lets you backspace even when backspace is turned off, so a mistake can always be fixed', () => {
		const { session } = strict([makeChunk(FOUR)], { match: { backspace: false } });
		session.typed('a');
		session.typed('ax');
		session.typed('a');
		expect(session.snapshot().typed).toBe('a');
	});

	it('only finishes the last word when it is exactly right', () => {
		const { session } = strict([makeChunk('alpha bravo')]);
		typeChars(session, 'alpha ');
		typeChars(session, 'bravx');
		expect(session.snapshot().phase).toBe('typing');
		session.typed('brav');
		typeChars(session, 'o');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.chunks[0]?.completed).toBe(true);
	});

	it('never marks a word wrong, because only right words are committed', () => {
		const { session } = strict([makeChunk(FOUR)]);
		typeChars(session, 'alpxa');
		session.typed('alpx');
		session.typed('alp');
		typeChars(session, 'ha bravo charlie delta');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.chunks[0]?.errors).toBe(1);
	});

	it('names the mode race in the session and the summary', () => {
		const { session } = strict([makeChunk(FOUR)]);
		typeChars(session, 'alpha bravo charlie delta');
		expect(session.style).toBe('race');
		expect(session.toSummary()?.mode).toBe('race');
	});
});

describe('progress through a chunk', () => {
	it('reports the size of the chunk, the time on it and how far you are', () => {
		const { session, clock } = setup([makeChunk(FOUR)]);
		expect(session.snapshot()).toMatchObject({ chunkChars: 25, progressChars: 0, chunkSeconds: 0 });
		typeChars(session, 'alpha ');
		clock.advance(4);
		typeChars(session, 'bra');
		const snap = session.snapshot();
		expect(snap.chunkChars).toBe('alpha bravo charlie delta'.length);
		expect(snap.progressChars).toBe(6 + 3);
		expect(snap.chunkSeconds).toBe(4);
	});

	it('counts only the right letters of the current word, up to the first mistake', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'alpxa');
		expect(session.snapshot().progressChars).toBe(3);
	});

	it('starts the next chunk from nothing', () => {
		const { session, clock } = setup([makeChunk('alpha bravo', 0), makeChunk('charlie delta', 1)]);
		typeChars(session, 'alpha ');
		clock.advance(5);
		typeChars(session, 'bravo');
		const snap = session.snapshot();
		expect(snap.chunk?.id).toBe('hash1:0');
		expect(snap.progressChars).toBe(0);
		expect(snap.chunkSeconds).toBe(0);
	});
});

describe('weak keys in the summary', () => {
	it('names the keys that went wrong or slow, from the character that was needed', () => {
		const { session, clock } = setup([makeChunk('aaa bbb aaa bbb')]);
		let value = '';
		const press = (ch: string, gap: number): void => {
			clock.advance(gap);
			value += ch;
			session.typed(value);
			value = session.snapshot().typed;
		};
		for (const ch of 'aaa ') press(ch, 0.1);
		for (const ch of 'bbb ') press(ch, 0.1);
		for (const ch of 'aaa ') press(ch, 0.1);
		for (const ch of 'bbX') press(ch, 0.1);
		const keys = session.toSummary()?.weakKeys ?? [];
		expect(keys.find((k) => k.key === 'b')).toMatchObject({ strokes: 6, errors: 1 });
		expect(keys.find((k) => k.key === 'a')).toBeUndefined();
		expect(keys.every((k) => k.key !== ' ')).toBe(true);
	});
	it('leaves weakKeys out when nothing was typed enough', () => {
		const { session } = setup([makeChunk(FOUR)]);
		typeChars(session, 'al');
		expect(session.toSummary()?.weakKeys).toBeUndefined();
	});
});
