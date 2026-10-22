import { describe, expect, it } from 'vitest';
import { dayKey, toLocalIso } from './day';
import { accuracy, netWpm, rawWpm } from './metrics';
import { qualifies } from './qualify';

describe('metrics', () => {
	it('computes raw and net WPM as chars / 5 per minute', () => {
		expect(rawWpm(300, 60)).toBe(60);
		expect(netWpm(250, 60)).toBe(50);
		expect(netWpm(100, 30)).toBe(40);
	});
	it('is 0 with no time or no characters', () => {
		expect(netWpm(100, 0)).toBe(0);
		expect(rawWpm(0, 60)).toBe(0);
	});
	it('computes accuracy as correct keystrokes over all keystrokes', () => {
		expect(accuracy(90, 100)).toBe(0.9);
		expect(accuracy(0, 0)).toBe(0);
	});
});

describe('toLocalIso', () => {
	const at = new Date(Date.UTC(2026, 9, 22, 17, 30, 5));
	it('writes local time with a positive offset', () => {
		expect(toLocalIso(at, 60)).toBe('2026-10-22T18:30:05+01:00');
	});
	it('writes a negative and a half-hour offset', () => {
		expect(toLocalIso(at, -300)).toBe('2026-10-22T12:30:05-05:00');
		expect(toLocalIso(at, 330)).toBe('2026-10-22T23:00:05+05:30');
	});
	it('rolls the date over across midnight', () => {
		expect(toLocalIso(new Date(Date.UTC(2026, 11, 31, 23, 30)), 60)).toBe('2027-01-01T00:30:00+01:00');
	});
});

describe('dayKey', () => {
	const fourAm = 4 * 60;
	it('puts 03:59 local on the previous day and 04:00 on the new one', () => {
		// Local = UTC+1. 02:59 UTC is 03:59 local.
		expect(dayKey(new Date(Date.UTC(2026, 9, 22, 2, 59)), fourAm, 60)).toBe('2026-10-21');
		expect(dayKey(new Date(Date.UTC(2026, 9, 22, 3, 0)), fourAm, 60)).toBe('2026-10-22');
	});
	it('uses plain local midnight when the day starts at 00:00', () => {
		expect(dayKey(new Date(Date.UTC(2026, 9, 22, 23, 30)), 0, 60)).toBe('2026-10-23');
	});
	it('crosses month and year boundaries', () => {
		expect(dayKey(new Date(Date.UTC(2026, 10, 1, 1, 0)), fourAm, 0)).toBe('2026-10-31');
		expect(dayKey(new Date(Date.UTC(2027, 0, 1, 2, 0)), fourAm, 0)).toBe('2026-12-31');
	});
	it('respects a negative offset', () => {
		// 01:00 UTC on the 22nd is 20:00 on the 21st at UTC-5.
		expect(dayKey(new Date(Date.UTC(2026, 9, 22, 1, 0)), fourAm, -300)).toBe('2026-10-21');
	});
});

describe('qualifies', () => {
	const t = { minAccuracy: 0.7, minSeconds: 20 };
	it('needs both accuracy and time', () => {
		expect(qualifies({ accuracy: 0.7, activeSeconds: 20 }, t)).toBe(true);
		expect(qualifies({ accuracy: 0.69, activeSeconds: 60 }, t)).toBe(false);
		expect(qualifies({ accuracy: 0.95, activeSeconds: 19.9 }, t)).toBe(false);
	});
});
