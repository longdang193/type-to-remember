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
			{ chunkId: 'chunk-1', text: 'Done', typed: 'Done', completed: true },
			{ chunkId: 'chunk-2', text: 'Hi', typed: 'h', completed: false },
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
