import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../types';
import { DEFAULT_PACE_WPM, averagePace, paceProgress, resolvePace } from './pace';

const race = (netWpm: number, endedAt: string, over: Partial<SessionSummary> = {}): SessionSummary =>
	({ mode: 'race', qualifies: true, netWpm, endedAt, ...over }) as unknown as SessionSummary;

describe('paceProgress', () => {
	it('moves through the text at the given speed, five characters to a word', () => {
		// 60 wpm = 300 characters a minute = 5 a second; 100 characters take 20 seconds
		expect(paceProgress(60, 10, 100)).toBeCloseTo(0.5);
		expect(paceProgress(60, 20, 100)).toBeCloseTo(1);
	});
	it('never passes the end of the text', () => {
		expect(paceProgress(60, 999, 100)).toBe(1);
	});
	it('is nowhere at the start, or with nothing sensible to go on', () => {
		expect(paceProgress(60, 0, 100)).toBe(0);
		expect(paceProgress(0, 10, 100)).toBe(0);
		expect(paceProgress(60, 10, 0)).toBe(0);
		expect(paceProgress(Number.NaN, 10, 100)).toBe(0);
	});
});

describe('averagePace', () => {
	it('averages the net speed of recent races that counted', () => {
		const sessions = [race(40, '2026-10-01T10:00:00Z'), race(60, '2026-10-02T10:00:00Z')];
		expect(averagePace(sessions)).toBe(50);
	});
	it('ignores other modes, races that did not count and races with no speed', () => {
		const sessions = [
			race(50, '2026-10-01T10:00:00Z'),
			race(90, '2026-10-02T10:00:00Z', { mode: 'words' }),
			race(10, '2026-10-03T10:00:00Z', { qualifies: false }),
			race(0, '2026-10-04T10:00:00Z'),
		];
		expect(averagePace(sessions)).toBe(50);
	});
	it('uses only the latest ten', () => {
		const old = Array.from({ length: 5 }, (_, i) => race(10, `2026-09-0${i + 1}T10:00:00Z`));
		const recent = Array.from({ length: 10 }, (_, i) => race(100, `2026-10-${String(i + 1).padStart(2, '0')}T10:00:00Z`));
		expect(averagePace([...old, ...recent])).toBe(100);
	});
	it('falls back when there are no races', () => {
		expect(averagePace([])).toBe(DEFAULT_PACE_WPM);
		expect(averagePace([], 55)).toBe(55);
	});
});

describe('resolvePace', () => {
	it('uses the setting when it is set, and your average when it is not', () => {
		const sessions = [race(50, '2026-10-01T10:00:00Z')];
		expect(resolvePace(70, sessions)).toBe(70);
		expect(resolvePace(0, sessions)).toBe(50);
		expect(resolvePace(0, [])).toBe(DEFAULT_PACE_WPM);
	});
});
