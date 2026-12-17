import { describe, expect, it } from 'vitest';
import {
	CHECKPOINT_PIPELINE_KEY,
	CHECKPOINT_SCHEMA_VERSION,
	checkpointConfigKey,
	checkpointIsCompatible,
	fingerprintMarkdown,
	freezeCheckpointSummary,
	isAttemptCheckpoint,
	parseAttemptCheckpoint,
	restoreCheckpointState,
	serializeAttemptCheckpoint,
} from './checkpoint';
import type { AttemptCheckpoint, CheckpointConfig } from './checkpoint';
import type { SessionSummary } from './types';

const config: CheckpointConfig = {
	level: 1,
	preset: 'none',
	pipelineKey: CHECKPOINT_PIPELINE_KEY,
	extraction: { headings: true, lists: true, listMarkers: false, quotes: true, callouts: true, tables: false, math: false, codeBlocks: 'skip' },
	matching: { caseSensitive: false, punctuationStrict: false, backspace: true, stopOnError: false },
};

function checkpoint(): AttemptCheckpoint {
	return {
		schemaVersion: CHECKPOINT_SCHEMA_VERSION,
		notePath: 'Notes/example.md',
		markdownFingerprint: fingerprintMarkdown('# Exact\r\ntext'),
		config,
		configKey: checkpointConfigKey(config),
		attemptId: 'attempt-1',
		startedAt: '2026-10-31T23:59:00+01:00',
		updatedAt: '2026-10-31T23:59:30+01:00',
		position: { chunkIndex: 1, chunkId: 'chunk-2', characterOffset: 1 },
		characters: [
			{ chunkId: 'chunk-1', text: 'Done', typed: 'Done', completed: true, metrics: { keystrokes: 4, correctKeystrokes: 4, incorrectKeystrokes: 0, correctCharacters: 4, completedWords: 1 } },
			{ chunkId: 'chunk-2', text: 'Hi', typed: 'h', completed: false, metrics: { keystrokes: 1, correctKeystrokes: 1, incorrectKeystrokes: 0, correctCharacters: 1, completedWords: 0 } },
		],
		counters: { keystrokes: 5, correctKeystrokes: 5, incorrectKeystrokes: 0, correctCharacters: 5, completedChunks: 1, completedWords: 1 },
		keyTallies: [{ key: 'h', strokes: 1, errors: 0, timedStrokes: 0, totalMilliseconds: 0 }],
		weakWords: [{ word: 'example', errors: 2 }],
		restartBaseline: {
			position: { chunkIndex: 1, chunkId: 'chunk-2', characterOffset: 0 },
			activeSeconds: 2,
			counters: { keystrokes: 4, correctKeystrokes: 4, incorrectKeystrokes: 0, correctCharacters: 4, completedChunks: 1, completedWords: 1 },
			keyTallies: [],
			weakWords: [],
		},
		activeSeconds: 12.5,
	};
}

function summary(): SessionSummary {
	return {
		sessionId: 'attempt-1', startedAt: '2026-10-31T23:59:00+01:00', endedAt: '2026-11-01T00:01:00+01:00',
		dayKey: '2026-10-31', mode: 'line', level: 1, preset: 'none', activeSeconds: 60, chunks: [],
		netWpm: 10, rawWpm: 10, wpmKind: 'live', accuracy: 1, qualifies: false, source: 'note',
	};
}

describe('attempt checkpoints', () => {
	it('serializes a versioned checkpoint and checks exact raw Markdown and config compatibility', () => {
		const saved = checkpoint();
		const serialized = serializeAttemptCheckpoint(saved);
		const decoded: unknown = JSON.parse(serialized);
		expect(isAttemptCheckpoint(decoded)).toBe(true);
		expect(parseAttemptCheckpoint(serialized)).toEqual(saved);
		expect(parseAttemptCheckpoint('{ invalid')).toBeNull();
		expect(checkpointIsCompatible(decoded as AttemptCheckpoint, '# Exact\r\ntext', config)).toBe(true);
		expect(checkpointIsCompatible(decoded as AttemptCheckpoint, '# Exact\ntext', config)).toBe(false);
		expect(checkpointIsCompatible(decoded as AttemptCheckpoint, '# Exact\r\ntext', { ...config, matching: { ...config.matching, caseSensitive: true } })).toBe(false);
	});

	it('invalidates checkpoints when effective Type Block eligibility changes', () => {
		const saved = checkpoint();
		saved.config = { ...config, extraction: { ...config.extraction, typeBlock: true } };
		saved.configKey = checkpointConfigKey(saved.config);
		const typeBlockConfig = { ...config, extraction: { ...config.extraction, typeBlock: true } };
		expect(checkpointIsCompatible(saved, '# Exact\r\ntext', typeBlockConfig)).toBe(true);
		expect(checkpointIsCompatible(saved, '# Exact\r\ntext', config)).toBe(false);
	});

	it('restores partial character states and all aggregates without replay or offline time', () => {
		const restored = restoreCheckpointState(checkpoint());
		expect(restored.characters.map(({ states }) => states)).toEqual([
			['correct', 'correct', 'correct', 'correct'],
			['correct', 'pending'],
		]);
		expect(restored.activeSeconds).toBe(12.5);
		expect(restored.counters.keystrokes).toBe(5);
		expect(restored.keyTallies).toEqual(checkpoint().keyTallies);
		expect(restored.weakWords).toEqual([{ word: 'example', errors: 2 }]);
		expect(restored.previousKeyAt).toBeNull();
		expect(restored.startedAt).toBe(checkpoint().startedAt);
		expect(restored.metricsKnown).toBe(true);
	});

	it('accepts version 1 progress while marking absent per-chunk metrics unknown', () => {
		const legacy = checkpoint();
		legacy.schemaVersion = 1;
		legacy.characters.forEach((entry) => { delete entry.metrics; });
		const serialized = serializeAttemptCheckpoint(legacy);
		const restored = restoreCheckpointState(parseAttemptCheckpoint(serialized)!);
		expect(checkpointIsCompatible(legacy, '# Exact\r\ntext', config)).toBe(true);
		expect(restored.characters.map(({ typed, completed }) => ({ typed, completed }))).toEqual([
			{ typed: 'Done', completed: true }, { typed: 'h', completed: false },
		]);
		expect(restored.metricsKnown).toBe(false);
	});

	it('validates typed text by normalized code points instead of UTF-16 units', () => {
		const emoji = checkpoint();
		emoji.characters = [{ chunkId: 'chunk-1', text: 'a', typed: '😀', completed: false, metrics: { keystrokes: 1, correctKeystrokes: 0, incorrectKeystrokes: 1, correctCharacters: 0, completedWords: 0 } }];
		emoji.position = { chunkIndex: 0, chunkId: 'chunk-1', characterOffset: 1 };
		expect(isAttemptCheckpoint(emoji)).toBe(true);
		emoji.characters[0]!.typed = 'ab';
		expect(isAttemptCheckpoint(emoji)).toBe(false);
	});

	it('round-trips optional canonical range progress with chunk-stable identities and NFC text', () => {
		const saved = checkpoint();
		saved.characters = [
			{ chunkId: 'chunk-a', text: 'same and same', typed: '', completed: false, metrics: { keystrokes: 0, correctKeystrokes: 0, incorrectKeystrokes: 0, correctCharacters: 0, completedWords: 0 } },
			{ chunkId: 'chunk-b', text: 'same and same', typed: '', completed: false, metrics: { keystrokes: 0, correctKeystrokes: 0, incorrectKeystrokes: 0, correctCharacters: 0, completedWords: 0 } },
			{ chunkId: 'chunk-c', text: '😀 cafe\u0301', typed: '', completed: false, metrics: { keystrokes: 0, correctKeystrokes: 0, incorrectKeystrokes: 0, correctCharacters: 0, completedWords: 0 } },
		];
		saved.position = { chunkIndex: 1, chunkId: 'chunk-b', characterOffset: 0 };
		saved.documentProgress = {
			activeSentenceId: 'sentence-7',
			ranges: [
				{ rangeId: 'piece-a:0-4', chunkId: 'chunk-a', startOffset: 0, endOffset: 4, typed: 'same', completed: true },
				{ rangeId: 'piece-a:5-8', chunkId: 'chunk-a', startOffset: 5, endOffset: 8, typed: 'an', completed: false },
				{ rangeId: 'piece-b:9-13', chunkId: 'chunk-b', startOffset: 9, endOffset: 13, typed: 'same', completed: true },
				{ rangeId: 'piece-c:0-2', chunkId: 'chunk-c', startOffset: 0, endOffset: 2, typed: '😀', completed: true },
				{ rangeId: 'piece-c:3-8', chunkId: 'chunk-c', startOffset: 3, endOffset: 8, typed: 'café', completed: true },
			],
		};
		const serialized = serializeAttemptCheckpoint(saved);
		const decoded = parseAttemptCheckpoint(serialized)!;
		expect(decoded).toEqual(saved);
		expect(restoreCheckpointState(decoded).documentProgress).toEqual(saved.documentProgress);
	});

	it('accepts learner mistakes but rejects malformed range IDs, associations, offsets, and incomplete completions', () => {
		const makeProgressCheckpoint = (): AttemptCheckpoint => {
			const saved = checkpoint();
			saved.characters = [{ chunkId: 'chunk-a', text: 'hello 😀', typed: '', completed: false }];
			saved.position = { chunkIndex: 0, chunkId: 'chunk-a', characterOffset: 0 };
			saved.documentProgress = { activeSentenceId: null, ranges: [{ rangeId: 'r1', chunkId: 'chunk-a', startOffset: 0, endOffset: 5, typed: 'hel', completed: false }] };
			return saved;
		};
		const invalidCases = [
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.rangeId = ''; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges.push({ ...cp.documentProgress!.ranges[0]!, chunkId: 'chunk-a' }); },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.chunkId = 'missing'; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.startOffset = -1; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.endOffset = 99; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.endOffset = 0; },
			(cp: AttemptCheckpoint) => { cp.characters[0]!.text = '😀'; cp.documentProgress!.ranges[0]!.endOffset = 1; cp.documentProgress!.ranges[0]!.typed = '\ud83d'; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.typed = 'helloo'; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.ranges[0]!.completed = true; },
			(cp: AttemptCheckpoint) => { cp.documentProgress!.activeSentenceId = ''; },
		];
		for (const mutate of invalidCases) {
			const invalid = makeProgressCheckpoint();
			mutate(invalid);
			expect(isAttemptCheckpoint(invalid)).toBe(false);
		}
		const mistyped = makeProgressCheckpoint();
		mistyped.documentProgress!.ranges[0]!.typed = 'x';
		expect(isAttemptCheckpoint(mistyped)).toBe(true);
	});

	it('keeps version 1 and 2 checkpoints readable with absent range progress', () => {
		for (const version of [1, 2]) {
			const legacy = checkpoint();
			legacy.schemaVersion = version;
			legacy.characters.forEach((entry) => { delete entry.metrics; });
			const decoded = parseAttemptCheckpoint(serializeAttemptCheckpoint(legacy));
			expect(decoded?.schemaVersion).toBe(version);
			expect(decoded?.documentProgress).toBeUndefined();
			expect(checkpointIsCompatible(legacy, '# Exact\r\ntext', config)).toBe(true);
		}
	});

	it('freezes summary identity and day/month bucket across a month rollover', () => {
		const first = freezeCheckpointSummary(summary(), 'attempt-1');
		const retry = freezeCheckpointSummary(first.summary);
		expect(first).toEqual(retry);
		expect(first.endedAt).toContain('2026-11-01');
		expect(first.dayKey).toBe('2026-10-31');
		expect(first.monthKey).toBe('2026-10');
	});
});
