import { describe, expect, it } from 'vitest';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import type { Chunk, MatchOptions } from '../../core/types';
import { createLineSession, presetId } from './session';
import type { LineSession, LineSessionConfig, LineSessionDeps, Preset } from './session';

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

interface Setup {
	session: LineSession;
	clock: FakeClock;
}

function setup(
	chunks: Chunk[],
	over: { preset?: Preset; match?: Partial<MatchOptions> } = {},
): Setup {
	const clock = new FakeClock();
	const config: LineSessionConfig = {
		preset: over.preset ?? { kind: 'none' },
		match: { ...DEFAULT_MATCH_OPTIONS, ...over.match },
		thresholds: DEFAULT_THRESHOLDS,
		dayStartsAt: DEFAULT_DAY_STARTS_AT,
		source: 'note',
	};
	return { session: createLineSession(chunks, config, makeDeps(clock)), clock };
}

/** Type a string one character at a time, as a real input would. */
function typeChars(session: LineSession, text: string): void {
	let value = session.snapshot().typed;
	for (const ch of text) {
		value += ch;
		session.typed(value);
		value = session.snapshot().typed; // a locked line resets the input
	}
}

const TEN = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet'; // one 10-word chunk -> lines 5+5

describe('presetId', () => {
	it('names each preset', () => {
		expect(presetId({ kind: 'none' })).toBe('none');
		expect(presetId({ kind: 'time', seconds: 60 })).toBe('time-60');
		expect(presetId({ kind: 'words', count: 50 })).toBe('words-50');
	});
});

describe('line session', () => {
	it('starts ready, with the first line active, and no summary before typing', () => {
		const { session } = setup([makeChunk(TEN)]);
		const snap = session.snapshot();
		expect(snap.phase).toBe('ready');
		expect(snap.lines).toEqual(['alpha bravo charlie delta echo', 'foxtrot golf hotel india juliet']);
		expect(snap.lineIndex).toBe(0);
		expect(session.toSummary()).toBeNull();
	});

	it('starts the timer on the first keystroke, not before', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		clock.advance(30);
		session.tick();
		expect(session.snapshot().activeSeconds).toBe(0);
		session.typed('a');
		clock.advance(5);
		expect(session.snapshot().activeSeconds).toBe(5);
	});

	it('locks a line when its length is reached and moves to the next', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		const snap = session.snapshot();
		expect(snap.lineIndex).toBe(1);
		expect(snap.typed).toBe('');
	});

	it('finishes after the last line of the last chunk', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		clock.advance(10);
		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().chunksDone).toBe(1);
	});

	it('moves on to the next chunk', () => {
		const { session } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		typeChars(session, 'alpha bravo charlie delta echo foxtrot golf hotel india juliet'.replace(/ (?=foxtrot)/, ''));
		const snap = session.snapshot();
		expect(snap.chunksDone).toBe(1);
		expect(snap.chunk?.id).toBe('hash1:0');
		expect(snap.phase).toBe('typing');
	});

	it('counts a wrong keystroke against accuracy even after backspacing it', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.typed('a');
		session.typed('ax'); // wrong
		session.typed('a'); // backspace
		session.typed('al');
		const snap = session.snapshot();
		expect(snap.typed).toBe('al');
		expect(snap.accuracy).toBeCloseTo(2 / 3);
	});

	it('blocks backspace when it is turned off', () => {
		const { session } = setup([makeChunk(TEN)], { match: { backspace: false } });
		session.typed('a');
		session.typed('al');
		session.typed('a');
		expect(session.snapshot().typed).toBe('al');
	});

	it('rejects edits that are not an append or a truncation', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.typed('alp');
		session.typed('xlp');
		expect(session.snapshot().typed).toBe('alp');
	});

	it('does not lock a line with errors when stop-on-error is on, until fixed', () => {
		const { session } = setup([makeChunk(TEN)], { match: { stopOnError: true } });
		typeChars(session, 'alpha bravo charlie delta ecxo');
		expect(session.snapshot().lineIndex).toBe(0);
		session.typed('alpha bravo charlie delta ec'); // backspace allowed when stopping on error
		typeChars(session, 'ho');
		expect(session.snapshot().lineIndex).toBe(1);
	});

	it('locks a line with errors when stop-on-error is off', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta ecxo');
		expect(session.snapshot().lineIndex).toBe(1);
	});

	it('pauses and excludes paused time from activeSeconds', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		session.typed('a');
		clock.advance(4);
		session.pause();
		clock.advance(100);
		expect(session.snapshot().activeSeconds).toBe(4);
		session.typed('al'); // ignored while paused
		expect(session.snapshot().typed).toBe('a');
		session.resume();
		clock.advance(3);
		expect(session.snapshot().activeSeconds).toBe(7);
	});

	it('restarts the chunk: progress, keystrokes and its time are discarded', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		clock.advance(12);
		session.restartChunk();
		const snap = session.snapshot();
		expect(snap.lineIndex).toBe(0);
		expect(snap.typed).toBe('');
		expect(snap.activeSeconds).toBe(0);
		expect(snap.accuracy).toBe(0);
	});

	it('ends mid-chunk when a time preset runs out, recording partial progress', () => {
		const { session, clock } = setup([makeChunk(TEN)], { preset: { kind: 'time', seconds: 15 } });
		session.typed('a');
		clock.advance(10);
		session.tick();
		expect(session.snapshot().phase).toBe('typing');
		clock.advance(10);
		session.tick();
		const snap = session.snapshot();
		expect(snap.phase).toBe('finished');
		expect(snap.activeSeconds).toBe(15);
		const summary = session.toSummary();
		expect(summary?.chunks).toHaveLength(1);
		expect(summary?.chunks[0]?.wordsTyped).toBe(1);
		expect(summary?.preset).toBe('time-15');
	});

	it('ignores keystrokes after the time has already run out', () => {
		const { session, clock } = setup([makeChunk(TEN)], { preset: { kind: 'time', seconds: 5 } });
		session.typed('a');
		clock.advance(6);
		session.typed('al');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().typed).toBe('a');
	});

	it('ends a words preset at the line where the count is reached', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 5 } });
		typeChars(session, 'alpha bravo charlie delta echo');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.preset).toBe('words-5');
	});

	it('can be finished early', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.typed('a');
		session.finish();
		expect(session.snapshot().phase).toBe('finished');
		session.typed('al');
		expect(session.snapshot().typed).toBe('a');
	});

	it('handles an empty chunk list as finished', () => {
		const { session } = setup([]);
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()).toBeNull();
	});
});

describe('session summary', () => {
	it('honours the contract: ids, local time, day key, mode, level, wpmKind, source', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		clock.advance(30);
		typeChars(session, 'foxtrot golf hotel india juliet');
		const summary = session.toSummary();
		expect(summary).not.toBeNull();
		expect(summary?.sessionId).toBe('session-1');
		expect(summary?.startedAt).toBe('2026-10-22T11:00:00+01:00');
		expect(summary?.endedAt).toBe('2026-10-22T11:00:30+01:00');
		expect(summary?.dayKey).toBe('2026-10-22');
		expect(summary?.mode).toBe('line');
		expect(summary?.level).toBe(1);
		expect(summary?.wpmKind).toBe('live');
		expect(summary?.source).toBe('note');
		expect(summary?.activeSeconds).toBe(30);
	});

	it('computes WPM and accuracy from characters', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		clock.advance(30);
		typeChars(session, 'foxtrot golf hotel india juliet');
		const summary = session.toSummary();
		// 30 + 31 = 61 chars typed correctly over 30 s: 61 / 5 / 0.5 = 24.4 wpm
		expect(summary?.netWpm).toBeCloseTo(24.4);
		expect(summary?.rawWpm).toBeCloseTo(24.4);
		expect(summary?.accuracy).toBe(1);
	});

	it('keeps raw above net when mistakes are made and fixed', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		session.typed('x');
		session.typed('');
		typeChars(session, 'alpha bravo charlie delta echo');
		clock.advance(60);
		typeChars(session, 'foxtrot golf hotel india juliet');
		const summary = session.toSummary();
		expect(summary?.rawWpm).toBeGreaterThan(summary?.netWpm ?? Infinity);
		expect(summary?.accuracy).toBeCloseTo(61 / 62);
	});

	it('records per-chunk results with a null recall score at level 1', () => {
		const { session, clock } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		typeChars(session, 'foxtrot golf hotel india juliet');
		clock.advance(10);
		typeChars(session, 'alpha');
		const summary = session.toSummary();
		expect(summary?.chunks).toHaveLength(2);
		expect(summary?.chunks[0]).toMatchObject({
			chunkId: 'hash0:0',
			notePath: 'n.md',
			contentHash: 'hash0',
			wordsTyped: 10,
			accuracy: 1,
			errors: 0,
			recallScore: null,
		});
		expect(summary?.chunks[1]?.wordsTyped).toBe(1);
	});

	it('lists the most mistyped words, most errors first', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpxa bravo charlie delxx echo');
		const summary = session.toSummary();
		expect(summary?.weakWords).toEqual([
			{ word: 'delta', errors: 2 },
			{ word: 'alpha', errors: 1 },
		]);
	});

	it('discards weak words from a restarted attempt', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpxa');
		session.restartChunk();
		typeChars(session, 'alpha bravo charlie delxx echo');
		expect(session.toSummary()?.weakWords).toEqual([{ word: 'delta', errors: 2 }]);
	});

	it('omits weakWords when there were no mistakes', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha');
		expect(session.toSummary()?.weakWords).toBeUndefined();
	});

	it('sets qualifies from accuracy and length', () => {
		const long = setup([makeChunk(TEN)]);
		typeChars(long.session, 'alpha bravo');
		long.clock.advance(25);
		long.session.finish();
		expect(long.session.toSummary()?.qualifies).toBe(true);

		const short = setup([makeChunk(TEN)]);
		typeChars(short.session, 'alpha bravo');
		short.clock.advance(5);
		short.session.finish();
		expect(short.session.toSummary()?.qualifies).toBe(false);

		const sloppy = setup([makeChunk(TEN)]);
		typeChars(sloppy.session, 'zzzzz zzzzz');
		sloppy.clock.advance(25);
		sloppy.session.finish();
		expect(sloppy.session.toSummary()?.qualifies).toBe(false);
	});

	it('applies the day-start rule: a session at 03:00 local belongs to the previous day', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		clock.ms = Date.UTC(2026, 9, 22, 2, 0, 0); // 03:00 at UTC+1
		session.typed('a');
		session.finish();
		expect(session.toSummary()?.dayKey).toBe('2026-10-21');
	});
});
