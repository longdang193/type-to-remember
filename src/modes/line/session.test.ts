import { describe, expect, it } from 'vitest';
import {
	CHECKPOINT_PIPELINE_KEY,
	fingerprintMarkdown,
	parseAttemptCheckpoint,
	restoreCheckpointState,
} from '../../core/checkpoint';
import type { AttemptCheckpoint, CheckpointConfig } from '../../core/checkpoint';
import { chunkSections } from '../../core/chunk/chunk';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_EXTRACT_OPTIONS, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import { extractSections } from '../../core/extract/extract';
import type { Chunk, ExtractOptions, LineLayout, MatchOptions } from '../../core/types';
import { focusedAttemptContent } from './focused-attempt';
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

function makeExactCodeChunk(text: string, index = 0): Chunk {
	return Object.assign(makeChunk(text, index), {
		pieces: [{ sourceBlock: { kind: 'code', codeMode: 'exact' } }],
	});
}

interface Setup {
	session: LineSession;
	clock: FakeClock;
}

function setup(
	chunks: Chunk[],
	over: { preset?: Preset; match?: Partial<MatchOptions>; layout?: LineLayout; level?: 1 | 2 | 3 } = {},
): Setup {
	const clock = new FakeClock();
	const config: LineSessionConfig = {
		preset: over.preset ?? { kind: 'none' },
		layout: over.layout ?? { kind: 'words' },
		match: { ...DEFAULT_MATCH_OPTIONS, ...over.match },
		thresholds: DEFAULT_THRESHOLDS,
		dayStartsAt: DEFAULT_DAY_STARTS_AT,
		source: 'note',
		level: over.level,
	};
	return { session: createLineSession(chunks, config, makeDeps(clock)), clock };
}

function restoreSession(chunks: Chunk[], checkpoint: AttemptCheckpoint): LineSession {
	const parsed = parseAttemptCheckpoint(JSON.stringify(checkpoint));
	if (!parsed) throw new Error('Expected a valid line checkpoint');
	return createLineSession(chunks, {
		preset: { kind: 'none' },
		layout: { kind: 'words' },
		match: DEFAULT_MATCH_OPTIONS,
		thresholds: DEFAULT_THRESHOLDS,
		dayStartsAt: DEFAULT_DAY_STARTS_AT,
		source: 'note',
		restore: restoreCheckpointState(parsed),
	}, makeDeps(new FakeClock()));
}

/** Type a string one character at a time, as a real input would. */
function typeChars(session: LineSession, text: string): void {
	let value = session.snapshot().inputValue;
	for (const ch of text) {
		value += ch;
		session.typed(value);
		value = session.snapshot().inputValue; // a locked line resets the input
	}
}

const TEN = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet'; // one 10-word chunk -> lines 5+5
const cpConfig: CheckpointConfig = {
	level: 1,
	preset: 'none',
	pipelineKey: CHECKPOINT_PIPELINE_KEY,
	extraction: DEFAULT_EXTRACT_OPTIONS,
	matching: DEFAULT_MATCH_OPTIONS,
};

describe('presetId', () => {
	it('names each preset', () => {
		expect(presetId({ kind: 'none' })).toBe('none');
		expect(presetId({ kind: 'time', seconds: 60 })).toBe('time-60');
		expect(presetId({ kind: 'words', count: 50 })).toBe('words-50');
	});
});

describe('line session', () => {
	it('keeps raw input separate while consuming optional punctuation and restoring its offsets', () => {
		const { session } = setup([makeChunk('café—猫!')]);
		typeChars(session, 'café猫');
		expect(session.document()[0]?.lines[0]).toMatchObject({ typed: 'café—猫!', inputValue: 'café猫', autoConsumedOffsets: [4, 6] });
		expect(session.snapshot().accuracy).toBe(1);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('café—猫!'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.autoConsumedOffsets).toEqual([4, 6]);
		const parsed = parseAttemptCheckpoint(JSON.stringify(checkpoint))!;
		const restored = restoreCheckpointState(parsed);
		expect(restored.characters[0]?.autoConsumedOffsets).toEqual([4, 6]);
	});
	it('rewinds raw input across omitted punctuation without treating it as keystroke activity', () => {
		const { session } = setup([makeChunk('hello, world! again')]);
		typeChars(session, 'hello world');
		session.typed('hello worl');
		expect(session.snapshot()).toMatchObject({ typed: 'hello, worl', inputValue: 'hello worl', autoConsumedOffsets: [5] });
	});
	it('keeps unicode character feedback and counters aligned when editing a long line', () => {
		const prefix = 'a😀b'.repeat(120);
		const { session } = setup([makeExactCodeChunk(prefix + 'xy')]);
		session.typed(prefix + 'z');
		let row = session.document()[0]?.lines[0];
		expect(row?.cursor).toBe(361);
		expect(row?.charStates[359]).toBe('correct');
		expect(row?.charStates.slice(360)).toEqual(['wrong', 'pending']);
		session.typed(prefix);
		session.typed(prefix + 'x');
		row = session.document()[0]?.lines[0];
		expect(row?.charStates.slice(360)).toEqual(['correct', 'pending']);
		expect(row?.typedRanges).toEqual([{ start: 0, end: 361, text: prefix + 'x' }]);
		const cp = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown(prefix), config: cpConfig })!;
		expect(cp.counters.correctCharacters).toBe(361);
		expect(cp.position.characterOffset).toBe(prefix.length + 1);
	});

	it('keeps exact-code punctuation required regardless of lenient prose matching', () => {
		const { session } = setup([makeExactCodeChunk('a,b')]);
		typeChars(session, 'a');
		expect(session.snapshot().phase).toBe('typing');
		expect(session.snapshot().typed).toBe('a');
		expect(session.snapshot().autoConsumedOffsets).toEqual([]);
		session.typed('a,');
		session.typed('a,b');
		expect(session.snapshot().phase).toBe('finished');
	});
	it('rejects checkpoint punctuation offsets inside a Unicode surrogate pair', () => {
		const { session } = setup([makeChunk('a😀,')]);
		typeChars(session, 'a😀');
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('a😀,'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.autoConsumedOffsets).toEqual([3]);
		checkpoint.characters[0]!.autoConsumedOffsets = [2];
		expect(parseAttemptCheckpoint(JSON.stringify(checkpoint))).toBeNull();
	});
	it('keeps exact-code indentation and repeated spaces as literal logical lines', () => {
		const { session } = setup([makeExactCodeChunk('  const  value = 1;\n    return  value;')]);
		expect(session.snapshot().lines).toEqual(['  const  value = 1;', '    return  value;']);
		session.setLineLayout({ kind: 'width', maxCells: 4 });
		expect(session.snapshot().lines).toEqual(['  const  value = 1;', '    return  value;']);
	});

	it('automatically advances exact-code non-empty lines when complete', () => {
		const { session } = setup([makeExactCodeChunk('  first\nsecond')]);
		typeChars(session, '  first');
		expect(session.snapshot()).toMatchObject({ lineIndex: 1, typed: '', lines: ['  first', 'second'] });
	});

	it('does not let Enter complete an incomplete exact-code line', () => {
		const { session } = setup([makeExactCodeChunk('  first\nsecond')]);
		session.typed('  fi');
		expect(session.enter()).toBe(false);
		expect(session.snapshot()).toMatchObject({ lineIndex: 0, typed: '  fi' });
	});

	it('advances one exact-code empty line per Enter and leaves non-empty lines automatic', () => {
		const { session } = setup([makeExactCodeChunk('first\n\n\nlast')]);
		typeChars(session, 'first');
		expect(session.snapshot().lineIndex).toBe(1);
		expect(session.enter()).toBe(true);
		expect(session.snapshot().lineIndex).toBe(2);
		expect(session.enter()).toBe(true);
		expect(session.snapshot().lineIndex).toBe(3);
		expect(session.enter()).toBe(false);
	});

	it('leaves regular prose Enter as a no-op', () => {
		const { session } = setup([makeChunk('first second')]);
		session.typed('first');
		expect(session.enter()).toBe(false);
		expect(session.snapshot()).toMatchObject({ lineIndex: 0, typed: 'first' });
	});

	it('restarts an exact-code chunk through restartChunk after Enter advancement', () => {
		const { session } = setup([makeChunk('done'), makeExactCodeChunk('first\n\nlast', 1)]);
		typeChars(session, 'done');
		typeChars(session, 'first');
		expect(session.enter()).toBe(true);
		expect(session.snapshot().lineIndex).toBe(2);
		session.restartChunk();
		expect(session.snapshot()).toMatchObject({ lineIndex: 0, typed: '', lines: ['first', '', 'last'] });
		expect(session.document()[0]?.lines[0]?.status).toBe('completed');
		expect(session.document()[1]?.lines.map((line) => line.status)).toEqual(['active', 'pending', 'pending']);
	});

	it('keeps exact-code blank-line advancement and UTF-16 offsets across checkpoint restore', () => {
		const chunk = makeExactCodeChunk('😀\n\n\nlast');
		const { session } = setup([chunk]);
		typeChars(session, '😀');
		expect(session.enter()).toBe(true);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.position.characterOffset).toBe(4);
		expect(checkpoint.characters[0]?.typed).toBe('😀\n\n');

		const restored = createLineSession([chunk], {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note',
			restore: restoreCheckpointState(checkpoint),
		}, makeDeps(new FakeClock()));
		expect(restored.snapshot().lineIndex).toBe(2);
		restored.resume();
		expect(restored.enter()).toBe(true);
		expect(restored.snapshot().lineIndex).toBe(3);
	});

	it('uses tab-expanded practice text from extracted exact-code chunks', () => {
		const { session } = setup([makeExactCodeChunk('    return value;')]);
		expect(session.snapshot().lines).toEqual(['    return value;']);
	});

	it('retains completed character results, including permitted mistakes', () => {
		const { session } = setup([makeChunk('alpha bravo charlie delta echo')]);
		typeChars(session, 'alpxa bravo charlie delta echo');

		const [line] = session.document()[0]?.lines ?? [];
		expect(line).toMatchObject({ status: 'completed', typed: 'alpxa bravo charlie delta echo' });
		expect(line?.charStates[3]).toBe('wrong');
		expect(line?.charStates.filter((state) => state === 'pending')).toHaveLength(0);
	});

	it('keeps earlier content and exposes upcoming content across chunk progression', () => {
		const { session } = setup([makeChunk('alpha bravo charlie delta echo', 0), makeChunk('foxtrot golf hotel india juliet', 1)]);
		const originalDocument = session.document();
		typeChars(session, 'alpha bravo charlie delta echo');

		expect(session.document()).toBe(originalDocument);
		expect(originalDocument).toHaveLength(2);
		expect(originalDocument[0]?.lines[0]).toMatchObject({ id: '0:0', status: 'completed' });
		expect(originalDocument[1]?.lines[0]).toMatchObject({ id: '1:0', status: 'active', typed: '' });
		expect(originalDocument[1]?.lines[0]?.charStates.every((state) => state === 'pending')).toBe(true);
	});

	it('retains final matching states for lines completed by resize reflow', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie de');
		session.setLineLayout(WIDE_20);

		const lines = session.document()[0]?.lines ?? [];
		expect(lines[0]).toMatchObject({ text: 'alpha bravo charlie ', status: 'completed' });
		expect(lines[0]?.charStates.every((state) => state === 'correct')).toBe(true);
		expect(lines[1]).toMatchObject({ text: 'delta echo foxtrot ', status: 'active', typed: 'de' });
	});

	it('resets only the current chunk presentation on restart', () => {
		const { session } = setup([makeChunk('alpha bravo charlie delta echo', 0), makeChunk('foxtrot golf hotel india juliet', 1)]);
		typeChars(session, 'alpha bravo charlie delta echo');
		typeChars(session, 'foxtrot');
		session.restartChunk();

		const [first, second] = session.document();
		expect(first?.lines[0]).toMatchObject({ status: 'completed', typed: 'alpha bravo charlie delta echo' });
		expect(second?.lines[0]).toMatchObject({ id: '1:0', status: 'active', typed: '' });
	});

	it('gives duplicate line text separate identities and progress', () => {
		const repeated = 'alpha bravo charlie delta echo ';
		const { session } = setup([makeChunk(repeated + repeated + repeated)], { layout: { kind: 'width', maxCells: 30 } });
		typeChars(session, repeated);

		const lines = session.document()[0]?.lines ?? [];
		expect(lines[0]?.text).toBe(repeated);
		expect(lines[1]?.text).toBe(repeated);
		expect(lines.slice(0, 2).map((line) => line.id)).toEqual(['0:0', '0:1']);
		expect(lines.slice(0, 2).map((line) => line.status)).toEqual(['completed', 'active']);
	});

	it('keeps summaries unchanged when document state is read', () => {
		const plain = setup([makeChunk(TEN)]).session;
		const withDocument = setup([makeChunk(TEN)]).session;
		typeChars(plain, 'alpha bravo charlie delta echo ');
		typeChars(withDocument, 'alpha bravo charlie delta echo ');
		withDocument.document();

		expect(withDocument.toSummary()).toEqual(plain.toSummary());
	});

	it('starts ready, with the first line active, and no summary before typing', () => {
		const { session } = setup([makeChunk(TEN)]);
		const snap = session.snapshot();
		const firstLine = session.document()[0]?.lines[0];
		expect(snap.phase).toBe('ready');
		expect(snap.lines).toEqual(['alpha bravo charlie delta echo ', 'foxtrot golf hotel india juliet']);
		expect(snap.lineIndex).toBe(0);
		expect(firstLine).toMatchObject({ status: 'active', typed: '', cursor: 0 });
		expect(firstLine?.charStates.every((state) => state === 'pending')).toBe(true);
		expect(session.toSummary()).toBeNull();
	});

	it('uses an absolute code-point cursor after an astral character', () => {
		const { session } = setup([makeChunk('A🌍B.')]);
		session.typed('A🌍');

		const activeLine = session.document()[0]?.lines[0];
		expect(activeLine).toMatchObject({ typed: 'A🌍', cursor: 2 });
		expect(activeLine?.charStates.slice(0, 2)).toEqual(['correct', 'correct']);
	});

	it('counts emoji as one character when replacing one ASCII prompt character', () => {
		const { session } = setup([makeChunk('a b c')]);
		session.typed('😀');
		expect(session.snapshot().typed).toBe('😀');
		expect(session.document()[0]?.lines[0]?.charStates[0]).toBe('wrong');
	});

	it('counts ASCII input against one emoji prompt character and keeps UTF-16 offsets', () => {
		const { session } = setup([makeChunk('😀 a b')]);
		session.typed('a');
		const cp = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig });
		expect(cp?.characters[0]?.metrics).toMatchObject({ keystrokes: 1, incorrectKeystrokes: 1 });
		expect(cp?.position.characterOffset).toBe(2);
	});

	it('normalizes combining input before counting code points and supports backspace restoration', () => {
		const { session } = setup([makeChunk('é x y')]);
		session.typed('e\u0301');
		expect(session.snapshot().typed).toBe('é');
		expect(session.snapshot().accuracy).toBe(1);
		session.typed('');
		session.typed('é');
		const cp = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig });
		expect(cp?.characters[0]?.typed.startsWith('é')).toBe(true);
		expect(cp?.characters[0]?.metrics).toMatchObject({ keystrokes: 2, correctKeystrokes: 2, incorrectKeystrokes: 0 });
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
		typeChars(session, 'alpha bravo charlie delta echo ');
		const snap = session.snapshot();
		expect(snap.lineIndex).toBe(1);
		expect(snap.typed).toBe('');
	});

	it('finishes after the last line of the last chunk', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo ');
		clock.advance(10);
		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().chunksDone).toBe(1);
	});

	it('moves on to the next chunk', () => {
		const { session } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		typeChars(session, 'alpha bravo charlie delta echo foxtrot golf hotel india juliet');
		const snap = session.snapshot();
		expect(snap.chunksDone).toBe(1);
		expect(snap.chunk?.id).toBe('hash1:0');
		expect(snap.phase).toBe('typing');
	});

	it('keeps the active chunk index and advances to the first unfinished run after an out-of-order restore', () => {
		const chunks = [makeChunk(TEN, 0), makeChunk(TEN, 1), makeChunk(TEN, 2)];
		const { session: initial } = setup(chunks);
		initial.typed('a');
		const checkpoint = initial.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		checkpoint.characters[2]!.typed = TEN;
		checkpoint.characters[2]!.completed = true;

		const restored = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note',
			restore: restoreCheckpointState(checkpoint),
		}, makeDeps(new FakeClock()));
		const active = restored.snapshot();
		expect(active).toMatchObject({ chunkIndex: 0, chunksDone: 1, chunk: { id: 'hash0:0' } });
		// The document row used by caret and checkpoint positioning follows the actual active run.
		expect(restored.document()[active.chunkIndex]?.chunk.id).toBe(active.chunk?.id);

		restored.resume();
		typeChars(restored, TEN);
		expect(restored.snapshot()).toMatchObject({ chunkIndex: 1, chunksDone: 2, chunk: { id: 'hash1:0' }, phase: 'typing' });
		typeChars(restored, TEN);
		expect(restored.snapshot()).toMatchObject({ chunkIndex: 2, chunksDone: 3, chunk: null, phase: 'finished' });
	});

	it('activates existing runs at canonical mid-line offsets and preserves each input range', () => {
		const { session, clock } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		typeChars(session, 'alpha bravo charlie delta echo foxt');
		const attemptId = session.attemptId();
		const activeSeconds = session.snapshot().activeSeconds;
		expect(session.activatePosition(1, 35)).toBe(true);
		expect(session.snapshot()).toMatchObject({ chunkIndex: 1, chunksDone: 0, lineIndex: 1, typed: '' });
		typeChars(session, 'rot');
		expect(session.snapshot()).toMatchObject({ chunkIndex: 1, chunksDone: 0, typed: 'rot' });
		expect(session.activatePosition(0, 31)).toBe(true);
		expect(session.snapshot()).toMatchObject({ chunkIndex: 0, chunksDone: 0, lineIndex: 1, typed: 'foxt' });
		expect(session.activatePosition(1, 35)).toBe(true);
		expect(session.snapshot()).toMatchObject({ chunkIndex: 1, chunksDone: 0, typed: 'rot' });
		expect(session.attemptId()).toBe(attemptId);
		clock.advance(2);
		expect(session.snapshot().activeSeconds).toBeGreaterThanOrEqual(activeSeconds + 2);
	});

	it('preserves line ranges while jumping forward and backward within one chunk', () => {
		const { session } = setup([makeChunk(TEN)]);
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'ha');
		expect(session.activatePosition(0, 31)).toBe(true);
		typeChars(session, 'foxt');
		expect(session.activatePosition(0, 3)).toBe(true);
		expect(session.snapshot().typed).toBe('ha');
		expect(session.activatePosition(0, 31)).toBe(true);
		expect(session.snapshot().typed).toBe('foxt');
		expect(session.document()[0]?.lines.filter((line) => line.status === 'active')).toHaveLength(1);
	});

	it('keeps chunk UTF-16 offsets separate from mid-line code-point offsets around astral text', () => {
		const { session } = setup([makeChunk('a😀—b')]);
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'b');
		const line = session.document()[0]?.lines[0];
		expect(line).toMatchObject({ typedRanges: [{ start: 2, text: '—b' }], autoConsumedOffsets: [3], cursor: 4 });
		expect(line?.charStates).toEqual(['pending', 'pending', 'pending', 'correct']);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.position.characterOffset).toBe(5);
	});

	it('aligns optional punctuation against the active mid-line suffix', () => {
		const { session } = setup([makeChunk('alpha, bravo! charlie')]);
		expect(session.activatePosition(0, 7)).toBe(true);
		typeChars(session, 'bravo charlie');
		expect(session.document()[0]?.lines[0]).toMatchObject({
			autoConsumedOffsets: [12],
			typedRanges: [{ start: 7, text: 'bravo! charlie' }],
		});
		expect(session.snapshot().accuracy).toBe(1);
	});

	it('reactivates the suffix of overlapping progress and counts each canonical character once', () => {
		const { session } = setup([makeChunk('alpha bravo')]);
		expect(session.activatePosition(0, 1)).toBe(true);
		typeChars(session, 'lph');
		expect(session.activatePosition(0, 2)).toBe(true);
		expect(session.snapshot()).toMatchObject({ typed: 'ph', inputValue: 'ph' });
		const line = session.document()[0]?.lines[0];
		expect(line?.typedRanges).toEqual([{ start: 1, end: 4, text: 'lph' }]);
		expect(line?.charStates).toEqual(['pending', 'correct', 'correct', 'correct', 'pending', 'pending', 'pending', 'pending', 'pending', 'pending', 'pending']);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.metrics?.correctCharacters).toBe(3);
	});

	it('clears only the active range on an empty edit and retains key metrics', () => {
		const { session } = setup([makeChunk('alpha bravo')]);
		session.typed('al');
		session.typed('');
		expect(session.document()[0]?.lines[0]).toMatchObject({ typedRanges: [{ start: 0, end: 2, text: '' }], charStates: Array(11).fill('pending') });
		expect(session.snapshot().accuracy).toBe(1);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.metrics).toMatchObject({ keystrokes: 2, correctCharacters: 0 });
	});

	it('keeps a sparse active range and caret through line reflow', () => {
		const { session } = setup([makeChunk(TEN)]);
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'ha');
		session.setLineLayout({ kind: 'width', maxCells: 12 });
		const active = session.document()[0]?.lines.find((line) => line.status === 'active');
		expect(active).toMatchObject({ typedRanges: [{ start: 3, text: 'ha' }], cursor: 5 });
		expect(session.document()[0]?.lines.filter((line) => line.status === 'active')).toHaveLength(1);
	});

	it('does not complete a later line before skipped lines and keeps one active line while jumping', () => {
		const { session } = setup([makeChunk(TEN)]);
		const secondLineStart = TEN.indexOf('foxtrot');
		expect(session.activatePosition(0, secondLineStart)).toBe(true);
		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.snapshot().chunksDone).toBe(0);
		expect(session.document()[0]?.lines.filter((line) => line.status === 'active')).toHaveLength(1);
		expect(session.activatePosition(0, 0)).toBe(true);
		expect(session.document()[0]?.lines.filter((line) => line.status === 'active')).toHaveLength(1);
		typeChars(session, 'alpha bravo charlie delta echo ');
		expect(session.snapshot()).toMatchObject({ chunksDone: 1, phase: 'finished' });
	});

	it('rejects surrogate-interior and newline offsets without moving the caret', () => {
		const { session } = setup([makeChunk('a😀\nb')]);
		const before = session.snapshot();
		expect(session.activatePosition(0, 2)).toBe(false);
		expect(session.activatePosition(0, 3)).toBe(false);
		expect(session.activatePosition(0, 4)).toBe(true);
		expect(session.snapshot().lineIndex).toBe(1);
		expect(before.lineIndex).toBe(0);
	});

	it('restores a sparse checkpoint caret when the typed range cannot be represented in checkpoint text', () => {
		const chunk = makeChunk('a😀—b');
		const { session } = setup([chunk]);
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'b');
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		const restored = createLineSession([chunk], {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note',
			restore: restoreCheckpointState(checkpoint),
		}, makeDeps(new FakeClock()));
		expect(restored.document()[0]?.lines[0]).toMatchObject({ cursor: 4 });
		expect(restored.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })?.position.characterOffset).toBe(5);
		expect(restored.document()[0]?.lines[0]?.typedRanges).toEqual([]);
	});

	it('serializes only a contiguous checkpoint prefix after jumping from sentence two to sentence six', () => {
		const text = [
			'Sentence one.',
			'Sentence two.',
			'Sentence three.',
			'Sentence four.',
			'Sentence five.',
			'Sentence six.',
		].join('\n');
		const chunk = makeChunk(text);
		const { session } = setup([chunk]);
		typeChars(session, 'Sentence one.');
		typeChars(session, 'Sentence two.');
		const sixthStart = text.indexOf('Sentence six.');
		expect(session.activatePosition(0, sixthStart)).toBe(true);
		typeChars(session, 'Sentence six');
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.typed).toContain('Sentence one.\nSentence two.');
		for (const skipped of ['Sentence three.', 'Sentence four.', 'Sentence five.', 'Sentence six.']) {
			expect(checkpoint.characters[0]?.typed).not.toContain(skipped);
		}
		checkpoint.documentProgress = {
			activeSentenceId: 'sentence-six',
			ranges: [
				{ rangeId: 'one', chunkId: chunk.id, startOffset: 0, endOffset: 13, typed: 'Sentence one.', completed: true },
				{ rangeId: 'two', chunkId: chunk.id, startOffset: 14, endOffset: 27, typed: 'Sentence two.', completed: true },
				{ rangeId: 'six', chunkId: chunk.id, startOffset: sixthStart, endOffset: text.length, typed: 'Sentence six', completed: false },
			],
		};
		expect(checkpoint.documentProgress.ranges.at(-1)).toMatchObject({
			rangeId: 'six', startOffset: sixthStart, typed: 'Sentence six', completed: false,
		});
	});

	it('reactivates an explicitly finished unlimited session and resumes active time from that point', () => {
		const { session, clock } = setup([makeChunk('alpha bravo')]);
		session.typed('al');
		clock.advance(3);
		session.finish();
		expect(session.snapshot()).toMatchObject({ phase: 'finished', activeSeconds: 3 });
		expect(session.activatePosition(0, 6)).toBe(true);
		expect(session.snapshot()).toMatchObject({ phase: 'typing', inputValue: '' , activeSeconds: 3 });
		clock.advance(2);
		session.typed('b');
		expect(session.snapshot().activeSeconds).toBe(5);
	});

	it.each([
		{ preset: { kind: 'time' as const, seconds: 10 }, finish: (session: LineSession, clock: FakeClock) => { session.typed('a'); clock.advance(11); session.tick(); } },
		{ preset: { kind: 'words' as const, count: 1 }, finish: (session: LineSession, _clock: FakeClock) => typeChars(session, 'alpha') },
	])('keeps a finished limited exercise closed for preset $preset.kind', ({ preset, finish }) => {
		const { session, clock } = setup([makeChunk('alpha bravo')], { preset });
		finish(session, clock);
		expect(session.snapshot().phase).toBe('finished');
		expect(session.activatePosition(0, 0)).toBe(false);
		expect(session.snapshot().phase).toBe('finished');
	});

	it('hydrates sparse checkpoint ranges, reactivates them, and keeps an empty edit as a tombstone', () => {
		const text = 'alpha beta gamma';
		const chunk = makeChunk(text);
		const original = setup([chunk]).session;
		typeChars(original, 'alpha');
		expect(original.activatePosition(0, 6)).toBe(true);
		typeChars(original, 'be');
		expect(original.activatePosition(0, 11)).toBe(true);
		typeChars(original, 'ga');
		const checkpoint = original.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		checkpoint.position.characterOffset = 8;
		checkpoint.documentProgress = {
			activeSentenceId: 'beta',
			ranges: [
				{ rangeId: 'alpha', chunkId: chunk.id, startOffset: 0, endOffset: 5, typed: 'alpha', completed: true },
				{ rangeId: 'beta', chunkId: chunk.id, startOffset: 6, endOffset: 10, typed: 'be', completed: false },
				{ rangeId: 'gamma', chunkId: chunk.id, startOffset: 11, endOffset: 16, typed: 'ga', completed: false },
			],
		};
		const restored = restoreSession([chunk], checkpoint);
		restored.resume();
		const line = restored.document()[0]?.lines[0];
		expect(restored.snapshot()).toMatchObject({ typed: 'be', inputValue: 'be', accuracy: 1 });
		expect(line?.typedRanges).toEqual([
			{ start: 0, end: 5, text: 'alpha' },
			{ start: 6, end: 8, text: 'be' },
			{ start: 11, end: 13, text: 'ga' },
		]);
		const restoredKeystrokes = restored.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })?.counters.keystrokes;
		expect(restoredKeystrokes).toBe(checkpoint.counters.keystrokes);

		expect(restored.activatePosition(0, 0)).toBe(true);
		expect(restored.snapshot().inputValue).toBe('alpha');
		expect(restored.activatePosition(0, 6)).toBe(true);
		expect(restored.snapshot().inputValue).toBe('be');
		restored.typed('');
		expect(restored.snapshot()).toMatchObject({ typed: '', inputValue: '' });
		expect(restored.activatePosition(0, 0)).toBe(true);
		expect(restored.document()[0]?.lines[0]?.typedRanges).toEqual([
			{ start: 0, end: 5, text: 'alpha' },
			{ start: 6, end: 8, text: '' },
			{ start: 11, end: 13, text: 'ga' },
		]);
		expect(restored.activatePosition(0, 6)).toBe(true);
		expect(restored.snapshot().inputValue).toBe('');
		expect(restored.document()[0]?.lines[0]?.charStates.slice(6, 10)).toEqual(Array(4).fill('pending'));
		expect(restored.activatePosition(0, 11)).toBe(true);
		expect(restored.snapshot().inputValue).toBe('ga');
	});

	it('restores auto-consumed punctuation into sparse input maps without replaying keystrokes', () => {
		const text = 'alpha—beta gamma';
		const chunk = makeChunk(text);
		const original = setup([chunk]).session;
		original.typed('alphab');
		const checkpoint = original.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		checkpoint.documentProgress = {
			activeSentenceId: 'dash',
			ranges: [{ rangeId: 'dash', chunkId: chunk.id, startOffset: 0, endOffset: 10, typed: 'alpha—b', autoConsumedOffsets: [5], completed: false }],
		};
		const restored = restoreSession([chunk], checkpoint);
		expect(restored.snapshot()).toMatchObject({ typed: 'alpha—b', inputValue: 'alphab' });
		expect(restored.document()[0]?.lines[0]).toMatchObject({ autoConsumedOffsets: [5] });
		expect(restored.document()[0]?.lines[0]?.charStates[5]).toBe('pending');
		expect(restored.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })?.counters.keystrokes)
			.toBe(checkpoint.counters.keystrokes);
	});

	it('gives completed checkpoint ranges precedence over later overlapping partial ranges', () => {
		const chunk = makeChunk('alpha beta');
		const original = setup([chunk]).session;
		original.typed('a');
		const checkpoint = original.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		checkpoint.documentProgress = {
			activeSentenceId: null,
			ranges: [
				{ rangeId: 'complete', chunkId: chunk.id, startOffset: 0, endOffset: 5, typed: 'alpha', completed: true },
				{ rangeId: 'later-partial', chunkId: chunk.id, startOffset: 0, endOffset: 5, typed: 'zz', completed: false },
			],
		};
		const restored = restoreSession([chunk], checkpoint);
		expect(restored.document()[0]?.lines[0]?.typedRanges?.[0]).toMatchObject({ start: 0, end: 5, text: 'alpha' });
		expect(restored.document()[0]?.lines[0]?.charStates.slice(0, 5)).toEqual(Array(5).fill('correct'));
		expect(restored.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })?.counters.keystrokes)
			.toBe(checkpoint.counters.keystrokes);
	});

	it('restores sparse ranges after astral code points using UTF-16 chunk offsets', () => {
		const text = 'A😀, B';
		const chunk = makeChunk(text);
		const original = setup([chunk]).session;
		expect(original.activatePosition(0, 3)).toBe(true);
		typeChars(original, ' B');
		const checkpoint = original.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		checkpoint.documentProgress = {
			activeSentenceId: 'astral',
			ranges: [{ rangeId: 'astral', chunkId: chunk.id, startOffset: 3, endOffset: 6, typed: ', B', autoConsumedOffsets: [3], completed: true }],
		};
		const restored = restoreSession([chunk], checkpoint);
		const line = restored.document()[0]?.lines[0];
		expect(line).toMatchObject({ autoConsumedOffsets: [3], cursor: 5 });
		expect(line?.typedRanges).toEqual([{ start: 2, end: 5, text: ', B' }]);
		expect(line?.charStates).toEqual(['pending', 'pending', 'pending', 'correct', 'correct']);
	});

	it('does not complete or count skipped text until every required character has been typed', () => {
		const { session } = setup([makeChunk('alpha bravo')]);
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'ha bravo');
		expect(session.snapshot()).toMatchObject({ chunksDone: 0, chunk: { id: 'hash0:0' }, lineIndex: 0 });
		expect(session.document()[0]?.lines[0]?.typedRanges).toEqual([{ start: 3, end: 11, text: 'ha bravo' }]);
		expect(session.toSummary()?.chunks[0]?.completed).toBe(false);
		expect(session.toSummary()?.chunks[0]?.wordsTyped).toBe(2);
		const checkpoint = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(checkpoint.characters[0]?.metrics?.correctCharacters).toBe(8);
		expect(session.activatePosition(0, 0)).toBe(true);
		typeChars(session, 'alp');
		expect(session.snapshot()).toMatchObject({ chunksDone: 1, phase: 'finished' });
		expect(session.toSummary()?.chunks[0]?.completed).toBe(true);
	});

	it('retains a completed run and its statistics when navigating back to it', () => {
		const { session } = setup([makeChunk('alpha, bravo', 0), makeChunk('charlie delta', 1)]);
		typeChars(session, 'alpha bravo');
		expect(session.snapshot().chunksDone).toBe(1);
		typeChars(session, 'char');
		const before = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;

		expect(session.activatePosition(0, 0)).toBe(false);
		expect(session.snapshot()).toMatchObject({ chunkIndex: 1, chunksDone: 1, chunk: { id: 'hash1:0' } });
		expect(session.activatePosition(1, 0)).toBe(true);
		const after = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		expect(after.characters[0]).toMatchObject({ completed: true, typed: 'alpha, bravo', autoConsumedOffsets: [5] });
		expect(after.characters[0]?.metrics).toEqual(before.characters[0]?.metrics);
		expect(after.characters[1]?.typed).toBe('char');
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
		typeChars(session, 'alpha bravo charlie delta ecxo ');
		expect(session.snapshot().lineIndex).toBe(0);
		session.typed('alpha bravo charlie delta ec'); // backspace allowed when stopping on error
		typeChars(session, 'ho ');
		expect(session.snapshot().lineIndex).toBe(1);
	});

	it('locks a line with errors when stop-on-error is off', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta ecxo ');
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
		typeChars(session, 'alpha bravo charlie delta echo ');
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
		typeChars(session, 'alpha bravo charlie delta echo ');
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
		typeChars(session, 'alpha bravo charlie delta echo ');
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
		typeChars(session, 'alpha bravo charlie delta echo ');
		clock.advance(30);
		typeChars(session, 'foxtrot golf hotel india juliet');
		const summary = session.toSummary();
		// 31 (with the space where the line broke) + 31 = 62 chars typed correctly over 30 s: 62 / 5 / 0.5 = 24.8 wpm
		expect(summary?.netWpm).toBeCloseTo(24.8);
		expect(summary?.rawWpm).toBeCloseTo(24.8);
		expect(summary?.accuracy).toBe(1);
	});

	it('keeps raw above net when mistakes are made and fixed', () => {
		const { session, clock } = setup([makeChunk(TEN)]);
		session.typed('x');
		session.typed('');
		typeChars(session, 'alpha bravo charlie delta echo ');
		clock.advance(60);
		typeChars(session, 'foxtrot golf hotel india juliet');
		const summary = session.toSummary();
		expect(summary?.rawWpm).toBeGreaterThan(summary?.netWpm ?? Infinity);
		expect(summary?.accuracy).toBeCloseTo(61 / 62);
	});

	it('records per-chunk results with a null recall score at level 1', () => {
		const { session, clock } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		typeChars(session, 'alpha bravo charlie delta echo ');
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

const WIDE_20: LineLayout = { kind: 'width', maxCells: 20 };

/** Type whatever the active line says until the session ends, one line at a time. */
function typeAllLines(session: LineSession, clock: FakeClock): void {
	let guard = 0;
	while (session.snapshot().phase !== 'finished' && guard++ < 100) {
		const snap = session.snapshot();
		const line = snap.lines[snap.lineIndex];
		if (line === undefined) break;
		typeChars(session, line);
		clock.advance(1);
	}
}

describe('line layout and re-flow', () => {
	it('starts with the layout it is given', () => {
		const { session } = setup([makeChunk(TEN)], { layout: WIDE_20 });
		expect(session.snapshot().lines).toEqual(['alpha bravo charlie ', 'delta echo foxtrot ', 'golf hotel india ', 'juliet']);
	});

	it('re-lays out an untouched active line along with the rest', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.setLineLayout(WIDE_20);
		const snap = session.snapshot();
		expect(snap.lines[0]).toBe('alpha bravo charlie ');
		expect(snap.lineIndex).toBe(0);
	});

	it('keeps the line being typed on while it still fits, and re-lays out every line after it', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.typed('alp');
		session.setLineLayout({ kind: 'width', maxCells: 30 });
		const snap = session.snapshot();
		expect(snap.lines).toEqual(['alpha bravo charlie delta echo ', 'foxtrot golf hotel india ', 'juliet']);
		expect(snap.typed).toBe('alp');
	});

	it('carries on correctly after the re-flow: the next line is the new one', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.typed('a');
		session.setLineLayout({ kind: 'width', maxCells: 30 });
		typeChars(session, 'lpha bravo charlie delta echo ');
		const snap = session.snapshot();
		expect(snap.lineIndex).toBe(1);
		expect(snap.lines[1]).toBe('foxtrot golf hotel india ');
	});

	it('cuts the line being typed on again when the pane has become too narrow for it, keeping what was typed', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo ch');
		session.setLineLayout(WIDE_20);
		const snap = session.snapshot();
		expect(snap.lines[0]).toBe('alpha bravo charlie ');
		expect(snap.lineIndex).toBe(0);
		expect(snap.typed).toBe('alpha bravo ch');
	});

	it('locks the lines the typed text already fills when the line is cut shorter, and carries the rest over', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie de');
		session.setLineLayout(WIDE_20);
		const snap = session.snapshot();
		expect(snap.lineIndex).toBe(1);
		expect(snap.lines.slice(0, 2)).toEqual(['alpha bravo charlie ', 'delta echo foxtrot ']);
		expect(snap.typed).toBe('de');
		expect(snap.wordsDone).toBe(3);
		typeChars(session, 'lta echo foxtrot ');
		typeAllLines(session, new FakeClock());
		const summary = session.toSummary();
		expect(summary?.chunks[0]?.wordsTyped).toBe(10);
		expect(summary?.accuracy).toBe(1);
		expect(summary?.chunks[0]?.errors).toBe(0);
	});

	it('locks several lines at once when the pane shrinks a lot', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta ec');
		session.setLineLayout({ kind: 'width', maxCells: 12 });
		const snap = session.snapshot();
		expect(snap.lines.slice(0, 3)).toEqual(['alpha bravo ', 'charlie ', 'delta echo ']);
		expect(snap.lineIndex).toBe(2);
		expect(snap.typed).toBe('delta ec');
	});

	it('counts mistakes in lines locked by a re-cut the same as before the re-cut', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpxa bravo charlie de');
		session.setLineLayout(WIDE_20);
		typeChars(session, 'lta echo foxtrot ');
		typeAllLines(session, new FakeClock());
		const summary = session.toSummary();
		expect(summary?.chunks[0]?.errors).toBe(1);
		expect(summary?.accuracy).toBeCloseTo(1 - 1 / 61);
		expect(summary?.weakWords).toEqual([{ word: 'alpha', errors: 1 }]);
	});

	it('leaves the active line alone when "stop on error" is on and the re-cut would lock a mistake', () => {
		const { session } = setup([makeChunk(TEN)], { match: { stopOnError: true } });
		typeChars(session, 'alpxa bravo charlie de');
		session.setLineLayout(WIDE_20);
		const snap = session.snapshot();
		expect(snap.lines[0]).toBe('alpha bravo charlie delta echo ');
		expect(snap.lineIndex).toBe(0);
		expect(snap.typed).toBe('alpxa bravo charlie de');
	});

	it('may finish a word limit by a re-cut that locks enough words', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 3 } });
		typeChars(session, 'alpha bravo charlie de');
		expect(session.snapshot().phase).toBe('finished');
	});

	it('never changes a line that is already locked', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo ');
		session.setLineLayout(WIDE_20);
		const snap = session.snapshot();
		expect(snap.lines[0]).toBe('alpha bravo charlie delta echo ');
		expect(snap.lineIndex).toBe(1);
		expect(snap.lines.slice(1)).toEqual(['foxtrot golf hotel ', 'india juliet']);
	});

	it('does nothing when the active line is the last one, has been typed on, and still fits', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo ');
		session.typed('f');
		session.setLineLayout({ kind: 'width', maxCells: 40 });
		expect(session.snapshot().lines[1]).toBe('foxtrot golf hotel india juliet');
		expect(session.snapshot().typed).toBe('f');
	});

	it('gives the same results whether or not the window was resized mid-session', () => {
		const plain = setup([makeChunk(TEN)]);
		typeAllLines(plain.session, plain.clock);
		const resized = setup([makeChunk(TEN)]);
		resized.session.typed('a');
		resized.session.setLineLayout(WIDE_20);
		resized.session.typed('al');
		resized.session.setLineLayout({ kind: 'width', maxCells: 40 });
		const snapLine = resized.session.snapshot().lines[0] ?? '';
		typeChars(resized.session, snapLine.slice(2));
		typeAllLines(resized.session, resized.clock);
		const a = plain.session.toSummary();
		const b = resized.session.toSummary();
		expect(b?.chunks).toEqual(a?.chunks);
		expect(b?.accuracy).toBe(a?.accuracy);
	});

	it('uses the current layout after a restart and for the next chunk', () => {
		const { session } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		session.typed('a');
		session.setLineLayout(WIDE_20);
		session.restartChunk();
		expect(session.snapshot().lines[0]).toBe('alpha bravo charlie ');
		typeAllLines(session, new FakeClock());
		expect(session.snapshot().phase).toBe('finished');
	});

	it('lays the next chunk out with the layout in force', () => {
		const { session } = setup([makeChunk(TEN, 0), makeChunk(TEN, 1)]);
		session.setLineLayout(WIDE_20);
		typeChars(session, 'alpha bravo charlie ');
		typeChars(session, 'delta echo foxtrot ');
		typeChars(session, 'golf hotel india ');
		typeChars(session, 'juliet');
		expect(session.snapshot().chunk?.id).toBe('hash1:0');
		expect(session.snapshot().lines[0]).toBe('alpha bravo charlie ');
	});

	it('keeps a heading on its own line', () => {
		const { session } = setup([makeChunk('Heading\nalpha bravo charlie delta echo foxtrot golf')], { layout: { kind: 'width', maxCells: 60 } });
		expect(session.snapshot().lines).toEqual(['Heading', 'alpha bravo charlie delta echo foxtrot golf']);
	});

	it('ignores a layout change once the session has finished', () => {
		const { session } = setup([makeChunk(TEN)]);
		session.finish();
		expect(() => session.setLineLayout(WIDE_20)).not.toThrow();
	});
});

describe('word limit finishes at the exact word', () => {
	it('stops as soon as the last counted word has been typed, mid-line', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 3 } });
		typeChars(session, 'alpha bravo charli');
		expect(session.snapshot().phase).toBe('typing');
		session.typed('alpha bravo charlie');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.toSummary()?.chunks[0]?.wordsTyped).toBe(3);
	});

	it('stops on the last word of a line when the line completes', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 5 } });
		typeChars(session, 'alpha bravo charlie delta echo ');
		expect(session.snapshot().phase).toBe('finished');
	});

	it('counts words across lines and with a wide layout', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 4 }, layout: { kind: 'width', maxCells: 30 } });
		typeChars(session, 'alpha bravo charlie delta ');
		expect(session.snapshot().phase).toBe('finished');
		expect(session.snapshot().wordsDone).toBe(4);
	});

	it('counts a word as soon as its last letter has been typed, without waiting for the space', () => {
		const { session } = setup([makeChunk(TEN)], { preset: { kind: 'words', count: 25 } });
		typeChars(session, 'alpha brav');
		expect(session.snapshot().wordsDone).toBe(1);
		session.typed('alpha bravo');
		expect(session.snapshot().wordsDone).toBe(2);
	});
});

describe('completed chunks, level and recall score', () => {
	const two = [makeChunk(TEN, 0), makeChunk(TEN.toUpperCase(), 1)];
	it('marks only finished chunks as completed', () => {
		const { session, clock } = setup(two);
		clock.advance(1);
		typeChars(session, TEN.split(' ').slice(0, 5).join(' '));
		typeChars(session, TEN.split(' ').slice(5).join(' '));
		typeChars(session, 'ALPHA');
		const results = session.toSummary()?.chunks ?? [];
		expect(results.map((r) => r.completed)).toEqual([true, false]);
	});
	it('records level 1 and no recall score by default', () => {
		const { session } = setup(two);
		typeChars(session, 'alpha');
		const summary = session.toSummary();
		expect(summary?.level).toBe(1);
		expect(summary?.chunks[0]?.recallScore).toBeNull();
	});
	it('records the level and a recall score for finished chunks at level 3', () => {
		const { session } = setup(two, { level: 3 });
		typeChars(session, 'alpha bravo charlie delta echo ');
		typeChars(session, 'foxtrot golf hotel india jXliet');
		typeChars(session, 'ALPHA');
		const summary = session.toSummary();
		expect(summary?.level).toBe(3);
		expect(summary?.chunks[0]?.recallScore).toBeCloseTo(1 - 1 / 61, 3);
		expect(summary?.chunks[1]?.recallScore).toBeNull();
	});
	it('keeps the recall score null at level 2', () => {
		const { session } = setup([makeChunk(TEN)], { level: 2 });
		typeChars(session, 'alpha bravo charlie delta echo ');
		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.toSummary()?.chunks[0]?.recallScore).toBeNull();
	});
});

describe('the space where a line breaks', () => {
	it('is part of the line before it: it is shown, typed, and counted as a correct keystroke', () => {
		const { session } = setup([makeChunk(TEN)]);
		expect(session.snapshot().lines).toEqual(['alpha bravo charlie delta echo ', 'foxtrot golf hotel india juliet']);
		typeChars(session, 'alpha bravo charlie delta echo');
		expect(session.snapshot().lineIndex).toBe(0);
		expect(session.snapshot().typed).toBe('alpha bravo charlie delta echo');
		typeChars(session, ' ');
		expect(session.snapshot().lineIndex).toBe(1);
		const summary = typeAndSummarise(session);
		expect(summary?.accuracy).toBe(1);
		expect(summary?.chunks[0]?.errors).toBe(0);
	});

	it('counts a wrong character in its place as a mistake', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo.');
		expect(session.snapshot().lineIndex).toBe(1);
		expect(typeAndSummarise(session)?.chunks[0]?.errors).toBe(1);
	});

	it('does not ask for a space after the last line of a chunk', () => {
		const { session } = setup([makeChunk(TEN)]);
		typeChars(session, 'alpha bravo charlie delta echo ');
		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.snapshot().phase).toBe('finished');
	});

	it('does not ask for a space where a newline breaks the text', () => {
		const { session } = setup([makeChunk('Heading\nalpha bravo charlie delta echo foxtrot')], { layout: { kind: 'width', maxCells: 60 } });
		typeChars(session, 'Heading');
		expect(session.snapshot().lineIndex).toBe(1);
	});
});

function typeAndSummarise(session: LineSession): ReturnType<LineSession['toSummary']> {
	typeAllLines(session, new FakeClock());
	return session.toSummary();
}

describe('weak keys in the summary (line style)', () => {
	it('names keys that went wrong, from the character that was needed', () => {
		const { session } = setup([makeChunk('aaa bbb aaa bbb ccc ddd eee')]);
		typeChars(session, 'aaa bbb aaa bbb ccc ddd exe');
		const keys = session.toSummary()?.weakKeys ?? [];
		expect(keys.find((k) => k.key === 'e')).toMatchObject({ strokes: 3, errors: 1 });
		// a key that was never wrong, and not slow, is not a weak key
		expect(keys.find((k) => k.key === 'a')).toBeUndefined();
	});
});

describe('line session checkpoint export and restore', () => {
	const cpConfig: CheckpointConfig = {
		level: 1,
		preset: 'none',
		pipelineKey: CHECKPOINT_PIPELINE_KEY,
		extraction: DEFAULT_EXTRACT_OPTIONS,
		matching: DEFAULT_MATCH_OPTIONS,
	};

	it('returns null before typing starts and exports/restores multi-chunk state, timings, tallies, and restart baseline without replay', () => {
		const chunks = [
			makeChunk('Heading\nalpha bravo charlie delta echo', 0),
			makeChunk('foxtrot golf hotel india juliet', 1),
		];
		const clock = new FakeClock();
		const deps = makeDeps(clock);
		const first = createLineSession(chunks, {
			preset: { kind: 'none' },
			layout: { kind: 'width', maxCells: 20 },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
			level: 1,
		}, deps);

		expect(first.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })).toBeNull();

		// Type chunk 0 with one backspaced mistake and one kept mistake in "Heading", plus timing gaps.
		first.typed('x');
		first.typed('');
		typeChars(first, 'Headinx');
		clock.advance(2);
		typeChars(first, 'alpha bravo charlie ');
		clock.advance(1);
		typeChars(first, 'delta echo');
		// Chunk 1: partial typing with a weak word error.
		clock.advance(3);
		typeChars(first, 'foxtrox');
		clock.advance(4);

		const cp = first.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig });
		const firstSnap = first.snapshot();
		expect(cp).not.toBeNull();
		expect(cp!.attemptId).toBe(first.attemptId());
		expect(cp!.position).toEqual({ chunkIndex: 1, chunkId: 'hash1:0', characterOffset: 7 });
		expect(cp!.characters[0]).toMatchObject({ completed: true, typed: 'Headinx\nalpha bravo charlie delta echo' });
		expect(cp!.characters[1]).toMatchObject({ completed: false, typed: 'foxtrox' });
		expect(cp!.characters.map((entry) => entry.metrics?.incorrectKeystrokes)).toEqual([2, 1]);
		expect(cp!.activeSeconds).toBe(10);

		// Restore 2 hours later in a different layout width; offline time must not affect activeSeconds or key speed.
		clock.advance(7200);
		const restored = restoreCheckpointState(cp!);
		const second = createLineSession(chunks, {
			preset: { kind: 'none' },
			layout: { kind: 'words' },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
			level: 1,
			restore: restored,
		}, deps);

		expect(second.attemptId()).toBe(first.attemptId());
		expect(second.snapshot().phase).toBe('paused');
		expect(second.snapshot().activeSeconds).toBe(10);
		expect(second.snapshot().chunksDone).toBe(1);
		expect(second.snapshot().typed).toBe('foxtrox');
		expect(second.snapshot().accuracy).toBeCloseTo(firstSnap.accuracy);
		expect(second.snapshot().netWpm).toBeCloseTo(firstSnap.netWpm);
		expect(second.snapshot().rawWpm).toBeCloseTo(firstSnap.rawWpm);
		expect(second.document()[0]?.lines[0]?.charStates[6]).toBe('wrong');

		// Resume, finish chunk 1, and verify summary preserves original attemptId, startedAt, and weakWords/weakKeys.
		second.resume();
		clock.advance(5);
		typeChars(second, ' golf hotel india juliet');
		expect(second.snapshot().phase).toBe('finished');
		const summary = second.toSummary();
		expect(summary?.sessionId).toBe(first.attemptId());
		expect(summary?.startedAt).toBe(cp!.startedAt);
		expect(summary?.activeSeconds).toBe(15);
		expect(summary?.weakWords).toEqual([
			{ word: 'heading', errors: 2 },
			{ word: 'foxtrot', errors: 1 },
		]);
		expect(summary?.chunks.map((c) => c.completed)).toEqual([true, true]);
	});

	it('rewinds to restartBaseline when restartChunk is called on a restored session', () => {
		const chunks = [makeChunk('alpha bravo', 0), makeChunk('charlie delta', 1)];
		const clock = new FakeClock();
		const first = createLineSession(chunks, {
			preset: { kind: 'none' },
			layout: { kind: 'words' },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
			level: 1,
		}, makeDeps(clock));
		typeChars(first, 'alpha ');
		clock.advance(5);
		typeChars(first, 'bravo');
		typeChars(first, 'chxrlie');
		clock.advance(4);

		const cp = first.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })!;
		const restored = restoreCheckpointState(cp);
		const second = createLineSession(chunks, {
			preset: { kind: 'none' },
			layout: { kind: 'words' },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
			level: 1,
			restore: restored,
		}, makeDeps(clock));

		second.restartChunk();
		expect(second.snapshot().phase).toBe('typing');
		expect(second.snapshot().activeSeconds).toBe(5);
		expect(second.snapshot().typed).toBe('');
		expect(second.snapshot().chunksDone).toBe(1);
		typeChars(second, 'charlie delta');
		const summary = second.toSummary()!;
		expect(summary.weakWords).toBeUndefined();
		expect(summary.chunks[1]?.errors).toBe(0);
	});

	it('does not fabricate chunk grades from legacy aggregate counters and measures after restart', () => {
		const legacyConfig: CheckpointConfig = {
			level: 1, preset: 'none', pipelineKey: CHECKPOINT_PIPELINE_KEY,
			extraction: DEFAULT_EXTRACT_OPTIONS, matching: DEFAULT_MATCH_OPTIONS,
		};
		const chunks = [makeChunk('alpha bravo', 0), makeChunk('charlie delta', 1)];
		const first = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note', level: 1,
		}, makeDeps(new FakeClock()));
		typeChars(first, 'alpha bravo charlie del');
		const cp = first.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: legacyConfig })!;
		cp.schemaVersion = 1;
		cp.characters.forEach((entry) => { delete entry.metrics; });
		const restored = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'words' }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note', level: 1,
			restore: restoreCheckpointState(cp),
		}, makeDeps(new FakeClock()));
		expect(restored.toSummary()?.chunks).toEqual([]);
		restored.restartChunk();
		typeChars(restored, 'charlie delta');
		expect(restored.toSummary()?.chunks.map((chunk) => chunk.errors)).toEqual([0]);
	});
});

describe('automatic progression across synthetic structural joins', () => {
	function extractedChunks(markdown: string, extractOver: Partial<ExtractOptions> = {}): Chunk[] {
		return chunkSections(extractSections(markdown, { ...DEFAULT_EXTRACT_OPTIONS, ...extractOver }), 'n.md');
	}

	it('advances across paragraph-paragraph, paragraph-list, list-list, and list-paragraph joins without extra keystrokes or artificial credit', () => {
		const md = [
			'Al🌍pha.',
			'',
			'- bravo one',
			'  continued',
			'- charlie two',
			'',
			'Delta.',
		].join('\n');
		const chunks = extractedChunks(md, { lists: true });
		const { session, clock } = setup(chunks, { level: 3, layout: { kind: 'width', maxCells: 200 } });

		// Type every visible character across paragraph -> list -> list -> paragraph with no separator spaces between blocks.
		// Include one real mistake in "Deltx." so accuracy and level-3 recallScore exclude synthetic joins.
		typeChars(session, 'Al🌍pha.');
		expect(session.snapshot().typed).toBe('Al🌍pha. ');
		typeChars(session, 'bravo one continued');
		expect(session.snapshot().typed).toBe('Al🌍pha. bravo one continued ');
		typeChars(session, 'charlie two');
		expect(session.snapshot().typed).toBe('Al🌍pha. bravo one continued charlie two ');
		clock.advance(10);
		typeChars(session, 'Deltx.');

		expect(session.snapshot().phase).toBe('finished');
		const summary = session.toSummary()!;
		const realChars = Array.from('Al🌍pha.').length
			+ 'bravo one continued'.length
			+ 'charlie two'.length
			+ 'Deltx.'.length;
		expect(realChars).toBe(7 + 19 + 11 + 6);
		expect(summary.accuracy).toBeCloseTo(41 / 42, 6);
		expect(summary.chunks[0]?.errors).toBe(1);
		expect(summary.chunks[0]?.recallScore).toBeCloseTo(41 / 42, 6);
		expect(summary.weakWords).toEqual([{ word: 'delta', errors: 1 }]);
		// Only real in-sentence/in-item spaces ('Al🌍pha.', 'bravo one continued', 'charlie two') count as space keystrokes (3, not 6).
		const cp = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown(md), config: cpConfig })!;
		expect(cp.counters.keystrokes).toBe(42);
		expect(cp.counters.correctKeystrokes).toBe(41);
		expect(cp.counters.incorrectKeystrokes).toBe(1);
		expect(cp.counters.correctCharacters).toBe(41);
		expect(summary.netWpm).toBeCloseTo((41 / 5) / (10 / 60), 6);
		expect(summary.rawWpm).toBeCloseTo((42 / 5) / (10 / 60), 6);
	});

	it('derives synthetic join masks from UTF-16 chunk positions after astral characters', () => {
		const chunks = extractedChunks('A😀\n\nB');
		const { session } = setup(chunks, { layout: { kind: 'width', maxCells: 200 } });
		expect(chunks[0]?.text).toBe('A😀 B');
		expect(session.activatePosition(0, 3)).toBe(true);
		typeChars(session, 'B');
		expect(session.snapshot()).toMatchObject({ phase: 'typing', accuracy: 1 });
		expect(session.document()[0]?.lines[0]?.typedRanges).toEqual([{ start: 2, end: 4, text: ' B' }]);
		expect(session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown('raw'), config: cpConfig })?.counters.keystrokes).toBe(1);
	});

	it('advances across excluded read-only blocks and excluded headings, and locks wrapped lines ending on a synthetic join', () => {
		const md = [
			'## Excluded heading',
			'',
			'alpha bravo charlie delta echo.',
			'',
			'```ts',
			'const skipped = true;',
			'```',
			'',
			'- foxtrot golf hotel india juliet',
		].join('\n');
		const chunks = extractedChunks(md, { headings: false, lists: true, codeBlocks: 'skip' });
		const { session, clock } = setup(chunks);
		clock.advance(5);

		expect(session.snapshot().lines).toEqual([
			'alpha bravo charlie delta echo. ',
			'foxtrot golf hotel india juliet',
		]);

		// Typing the final '.' of line 0 advances past the synthetic trailing join space and locks line 0 immediately.
		typeChars(session, 'alpha bravo charlie delta echo.');
		expect(session.snapshot().lineIndex).toBe(1);
		expect(session.snapshot().typed).toBe('');

		typeChars(session, 'foxtrot golf hotel india juliet');
		expect(session.snapshot().phase).toBe('finished');
		const summary = session.toSummary()!;
		expect(summary.accuracy).toBe(1);
		expect(summary.chunks[0]?.errors).toBe(0);
	});

	it('advances across typed heading boundaries and keeps ordinary in-sentence word spaces required', () => {
		const md = '# Title\n\nFirst word second.';
		const chunks = extractedChunks(md, { headings: true });
		const { session } = setup(chunks);

		typeChars(session, 'Title');
		expect(session.snapshot().lineIndex).toBe(1);
		expect(session.snapshot().typed).toBe('');

		// Skipping the ordinary space between "First" and "word" must register a mistake on the space position.
		typeChars(session, 'Firstw');
		expect(session.snapshot().typed).toBe('Firstw');
		expect(session.document()[0]?.lines[1]?.charStates[5]).toBe('wrong');
		expect(session.toSummary()?.chunks[0]?.errors).toBe(1);
	});

	it('keeps exact-code literal whitespace and empty-line Enter rules required without auto-advancing', () => {
		const md = [
			'```ts',
			'  const  x = 1;',
			'',
			'    return  x;',
			'```',
		].join('\n');
		const chunks = extractedChunks(md, { codeBlocks: 'exact' });
		const { session } = setup(chunks);

		expect(session.snapshot().lines).toEqual(['  const  x = 1;', '', '    return  x;']);
		typeChars(session, 'c');
		expect(session.document()[0]?.lines[0]?.charStates[0]).toBe('wrong');
		session.typed('');
		typeChars(session, '  const  x = 1;');
		expect(session.snapshot().lineIndex).toBe(1);
		expect(session.enter()).toBe(true);
		expect(session.snapshot().lineIndex).toBe(2);
		typeChars(session, '    return  x;');
		expect(session.snapshot().phase).toBe('finished');
	});

	it('handles Backspace, checkpoint restore, and focused sentence projections across structural joins', () => {
		const md = [
			'First sentence. Second sentence.',
			'',
			'- item one',
		].join('\n');
		const chunks = extractedChunks(md, { lists: true });
		const { session, clock } = setup(chunks, { layout: { kind: 'width', maxCells: 200 } });
		clock.advance(5);

		typeChars(session, 'First sentence. Second sentence.');
		expect(session.snapshot().typed).toBe('First sentence. Second sentence. ');

		// The raw input contains no synthetic join, so repeating it leaves the canonical structural separator intact.
		session.typed('First sentence. Second sentence.');
		expect(session.snapshot().typed).toBe('First sentence. Second sentence. ');
		typeChars(session, 'i');
		expect(session.snapshot().typed).toBe('First sentence. Second sentence. i');
		expect(session.toSummary()?.chunks[0]?.errors).toBe(0);

		const cp = session.toCheckpoint({ notePath: 'n.md', markdownFingerprint: fingerprintMarkdown(md), config: cpConfig })!;
		expect(cp.counters.keystrokes).toBe('First sentence. Second sentence.i'.length);
		expect(cp.characters[0]?.metrics?.correctCharacters).toBe('First sentence. Second sentence.i'.length);

		const restored = createLineSession(chunks, {
			preset: { kind: 'none' }, layout: { kind: 'width', maxCells: 200 }, match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS, dayStartsAt: DEFAULT_DAY_STARTS_AT, source: 'note',
			restore: restoreCheckpointState(cp),
		}, makeDeps(clock));
		restored.resume();
		typeChars(restored, 'tem one');
		expect(restored.snapshot().phase).toBe('finished');
		expect(restored.toSummary()?.accuracy).toBe(1);

		// Focused slice starting mid-paragraph also auto-advances into the following list item.
		const fresh = setup(chunks, { layout: { kind: 'width', maxCells: 200 } }).session;
		const lineText = fresh.document()[0]!.lines[0]!.text;
		const focused = focusedAttemptContent(chunks, fresh.document(), {
			ranges: [{
				lineId: '0:0',
				chunkIndex: 0,
				lineIndex: 0,
				segmentKey: '0:0:0',
				lineCharStart: lineText.indexOf('Second sentence.'),
				lineCharEnd: lineText.length,
				segmentCharStart: 0,
				segmentCharEnd: 0,
			}],
		});
		expect(focused).not.toBeNull();
		const focusedSession = setup(focused!.chunks, { layout: { kind: 'width', maxCells: 200 } }).session;
		typeChars(focusedSession, 'Second sentence.');
		expect(focusedSession.snapshot().typed).toBe('Second sentence. ');
		typeChars(focusedSession, 'item one');
		expect(focusedSession.snapshot().phase).toBe('finished');
		expect(focusedSession.toSummary()?.accuracy).toBe(1);
	});
});

describe('in-place corrections', () => {
	it('corrects a locked line without changing the next input or subtracting the original error', () => {
		const { session } = setup([makeChunk('Alpha bravo.'), makeChunk('Charlie delta.', 1)], {
			match: { stopOnError: false, punctuationStrict: true },
		});
		typeChars(session, 'Alpxa bravo.');
		typeChars(session, 'Cha');
		const before = session.snapshot();
		expect(session.correctCharacter(0, 0, 3, 'h')).toBe(true);
		expect(session.document()[0]?.lines[0]?.typed).toBe('Alpha bravo.');
		expect(session.document()[0]?.lines[0]?.charStates[3]).toBe('correct');
		expect(session.snapshot().inputValue).toBe('Cha');
		expect(session.snapshot().chunksDone).toBe(before.chunksDone);
		expect(session.toSummary()?.chunks[0]?.errors).toBe(1);
		expect(session.toSummary()?.chunks[0]?.accuracy).toBeCloseTo(12 / 13);
	});

	it('will not correct optional auto-consumption, untouched characters or a sealed result', () => {
		const { session } = setup([makeChunk('Café, great.')], { match: { stopOnError: false } });
		typeChars(session, 'Cafx great.');
		expect(session.correctCharacter(0, 0, 4, ',')).toBe(false);
		const summary = session.toSummary();
		session.finish();
		expect(session.correctCharacter(0, 0, 3, 'é')).toBe(false);
		expect(session.toSummary()).toEqual(summary);
	});
});
