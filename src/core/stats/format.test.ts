import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../types';
import { dailyTotals } from './aggregate';
import {
	describeDay,
	describeSession,
	formatAccuracy,
	count,
	formatDayLong,
	formatMinutes,
	noteName,
	presetText,
	timeOfDay,
	wpmText,
} from './format';

function session(over: Partial<SessionSummary> = {}): SessionSummary {
	return {
		sessionId: 's',
		startedAt: '2026-10-22T10:05:00+01:00',
		endedAt: '2026-10-22T10:17:00+01:00',
		dayKey: '2026-10-22',
		mode: 'line',
		level: 1,
		preset: 'time-60',
		activeSeconds: 720,
		chunks: [
			{ chunkId: 'a:0', notePath: 'Folder/Networking.md', contentHash: 'a', wordsTyped: 120, accuracy: 0.95, errors: 4, recallScore: null },
			{ chunkId: 'b:0', notePath: 'Other.md', contentHash: 'b', wordsTyped: 80, accuracy: 0.95, errors: 3, recallScore: null },
		],
		netWpm: 52.4,
		rawWpm: 55,
		wpmKind: 'live',
		accuracy: 0.942,
		qualifies: true,
		source: 'note',
		...over,
	};
}

describe('formatting', () => {
	it('formats a long day with the weekday', () => {
		expect(formatDayLong('2026-10-22')).toBe('Thu 22 Oct 2026');
		expect(formatDayLong('2027-01-01')).toBe('Fri 1 Jan 2027');
	});
	it('formats minutes', () => {
		expect(formatMinutes(0.5)).toBe('30 s');
		expect(formatMinutes(12.2)).toBe('12 min');
		expect(formatMinutes(65)).toBe('1 h 05 min');
		expect(formatMinutes(120)).toBe('2 h 00 min');
	});
	it('rounds accuracy down', () => {
		expect(formatAccuracy(0.9999)).toBe('99.9%');
		expect(formatAccuracy(1)).toBe('100%');
	});
	it('reads preset ids', () => {
		expect(presetText('none')).toBe('No limit');
		expect(presetText('time-60')).toBe('60 s');
		expect(presetText('words-50')).toBe('50 words');
		expect(presetText('weird')).toBe('weird');
	});
	it('names notes without folders or extension', () => {
		expect(noteName('Folder/Sub/Networking.md')).toBe('Networking');
		expect(noteName('Plain.md')).toBe('Plain');
	});
	it('extracts the stored wall-clock time', () => {
		expect(timeOfDay('2026-10-22T10:05:00+01:00')).toBe('10:05');
	});
});

describe('count', () => {
	it('pluralises', () => {
		expect(count(0, 'chunk')).toBe('0 chunks');
		expect(count(1, 'chunk')).toBe('1 chunk');
		expect(count(2, 'word')).toBe('2 words');
	});
});

describe('wpmText', () => {
	it('is empty for no data and plain for one mode', () => {
		expect(wpmText({})).toBe('');
		expect(wpmText({ line: 52.4 })).toBe('52 wpm');
	});
	it('names each mode when there is more than one, never mixing them', () => {
		expect(wpmText({ line: 52.4, chat: 20 })).toBe('line 52 wpm, chat 20 wpm');
	});
});

describe('describeDay', () => {
	it('says so when nothing qualifying was practised', () => {
		expect(describeDay('2026-10-21', undefined, 'minutes')).toEqual(['Wed 21 Oct 2026', 'No qualifying practice']);
	});
	it('lists minutes, words, chunks, accuracy, wpm and notes', () => {
		const totals = dailyTotals([session()]).get('2026-10-22');
		expect(describeDay('2026-10-22', totals, 'minutes')).toEqual([
			'Thu 22 Oct 2026',
			'12 min · 200 words · 2 chunks',
			'Accuracy 94.2% · 52 wpm',
			'Notes: Networking, Other',
		]);
	});
	it('uses the singular for one word and one chunk', () => {
		const one = session({
			chunks: [{ chunkId: 'a:0', notePath: 'A.md', contentHash: 'a', wordsTyped: 1, accuracy: 1, errors: 0, recallScore: null }],
		});
		const lines = describeDay('2026-10-22', dailyTotals([one]).get('2026-10-22'), 'minutes');
		expect(lines[1]).toBe('12 min · 1 word · 1 chunk');
	});
	it('explains the quality metric', () => {
		const totals = dailyTotals([session()]).get('2026-10-22');
		expect(describeDay('2026-10-22', totals, 'quality').some((l) => l.startsWith('Quality 11.3 min'))).toBe(true);
	});
	it('shortens a long note list', () => {
		const many = session({
			chunks: ['A', 'B', 'C', 'D', 'E'].map((n) => ({
				chunkId: `${n}:0`, notePath: `${n}.md`, contentHash: n, wordsTyped: 10, accuracy: 1, errors: 0, recallScore: null,
			})),
		});
		const lines = describeDay('2026-10-22', dailyTotals([many]).get('2026-10-22'), 'minutes');
		expect(lines[lines.length - 1]).toBe('Notes: A, B, C (+2 more)');
	});
});

describe('describeSession', () => {
	it('summarises time, length, preset, wpm and accuracy', () => {
		expect(describeSession(session())).toBe('10:05 · 12 min · 60 s · 52 wpm · 94.2%');
	});
});
