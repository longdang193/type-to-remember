import { describe, expect, it } from 'vitest';
import { clockSeconds, formatPercent, formatTime, progressText } from './display';

describe('formatPercent', () => {
	it('rounds down to one decimal so one mistake never reads 100%', () => {
		expect(formatPercent(1)).toBe('100%');
		expect(formatPercent(0.9981)).toBe('99.8%');
		expect(formatPercent(0.9999)).toBe('99.9%');
		expect(formatPercent(0)).toBe('0%');
	});
});

describe('formatTime', () => {
	it('formats m:ss and rounds partial seconds up', () => {
		expect(formatTime(0)).toBe('0:00');
		expect(formatTime(59.2)).toBe('1:00');
		expect(formatTime(75)).toBe('1:15');
		expect(formatTime(-3)).toBe('0:00');
	});
});

describe('clockSeconds', () => {
	it('counts down for a time limit and up otherwise', () => {
		expect(clockSeconds({ kind: 'time', seconds: 60 }, 12.4)).toBeCloseTo(47.6);
		expect(clockSeconds({ kind: 'time', seconds: 60 }, 75)).toBe(0);
		expect(clockSeconds({ kind: 'none' }, 12.9)).toBe(12);
		expect(clockSeconds({ kind: 'words', count: 25 }, 7.5)).toBe(7);
	});
});

describe('progressText', () => {
	const snap = { chunkIndex: 1, chunksDone: 1, chunkCount: 4, wordsDone: 30 };
	it('shows the chunk position', () => {
		expect(progressText({ kind: 'none' }, snap)).toBe('Chunk 2 of 4');
		expect(progressText({ kind: 'time', seconds: 30 }, snap)).toBe('Chunk 2 of 4');
	});
	it('adds words against the target for a word limit, never beyond it', () => {
		expect(progressText({ kind: 'words', count: 50 }, snap)).toBe('Chunk 2 of 4 · 30 of 50 words');
		expect(progressText({ kind: 'words', count: 25 }, snap)).toBe('Chunk 2 of 4 · 25 of 25 words');
	});
	it('does not run past the last chunk', () => {
		expect(progressText({ kind: 'none' }, { chunkIndex: 3, chunksDone: 4, chunkCount: 4, wordsDone: 0 })).toBe('Chunk 4 of 4');
	});
	it('uses the active chunk index when completion order differs from document order', () => {
		expect(progressText({ kind: 'none' }, { chunkIndex: 0, chunksDone: 2, chunkCount: 4, wordsDone: 0 })).toBe('Chunk 1 of 4');
		expect(progressText({ kind: 'none' }, { chunkIndex: 3, chunksDone: 1, chunkCount: 4, wordsDone: 0 })).toBe('Chunk 4 of 4');
	});
	it('keeps empty and finished positions within the available chunk range', () => {
		expect(progressText({ kind: 'none' }, { chunkIndex: 0, chunksDone: 0, chunkCount: 0, wordsDone: 0 })).toBe('Chunk 0 of 0');
		expect(progressText({ kind: 'none' }, { chunkIndex: 99, chunksDone: 4, chunkCount: 4, wordsDone: 0 })).toBe('Chunk 4 of 4');
	});
});
