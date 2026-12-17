import { describe, expect, it } from 'vitest';
import {
	DEFAULT_CHUNK_LIMITS,
	DEFAULT_EXTRACT_OPTIONS,
	DEFAULT_MATCH_OPTIONS,
	DEFAULT_THRESHOLDS,
	MIN_NOTE_WORDS,
} from './defaults';
import {
	DEFAULT_SETTINGS,
	INPUT_POSITIONS,
	INPUT_POSITION_LABELS,
	MIN_LINE_CELLS,
	PRESET_IDS,
	isPropertyName,
	lineCapacity,
	dayStartMinutes,
	formatDayStart,
	normaliseSettings,
	parseDayStart,
	presetLabel,
	settingsFromData,
	toExtractOptions,
	toMatchOptions,
	toPreset,
	toSettingsFile,
	toThresholds,
} from './settings';

describe('defaults agree with the pipeline defaults', () => {
	it('maps to the same extract, match and threshold defaults', () => {
		expect(toExtractOptions(DEFAULT_SETTINGS)).toEqual(DEFAULT_EXTRACT_OPTIONS);
		expect(toMatchOptions(DEFAULT_SETTINGS)).toEqual(DEFAULT_MATCH_OPTIONS);
		expect(toThresholds(DEFAULT_SETTINGS)).toEqual(DEFAULT_THRESHOLDS);
		expect(DEFAULT_SETTINGS.minNoteWords).toBe(MIN_NOTE_WORDS);
		expect(DEFAULT_CHUNK_LIMITS.minWords).toBe(30);
	});
});

describe('normaliseSettings', () => {
	it('gives the defaults for nothing, junk or the wrong type', () => {
		for (const raw of [undefined, null, 'x', 5, [], {}]) {
			expect(normaliseSettings(raw)).toEqual(DEFAULT_SETTINGS);
		}
	});

	it('keeps valid values', () => {
		const out = normaliseSettings({ preset: 'time-60', includeTables: true, minAccuracyPercent: 80, dayStartsAt: '05:30' });
		expect(out.preset).toBe('time-60');
		expect(out.includeTables).toBe(true);
		expect(out.minAccuracyPercent).toBe(80);
		expect(out.dayStartsAt).toBe('05:30');
		expect(out.includeTypeBlocks).toBe(false);
	});

	it('retains Type Block selection and saved Include preferences while making its effective options explicit', () => {
		const settings = normaliseSettings({ includeTypeBlocks: true, includeLists: false, includeMath: true, includeCodeBlocks: true });
		expect(settings).toMatchObject({ includeTypeBlocks: true, includeLists: false, includeMath: true, includeCodeBlocks: true });
		expect(toExtractOptions(settings)).toMatchObject({ typeBlock: true, lists: false, math: false, codeBlocks: 'exact' });
	});

	it('migrates the earlier Type Block setting name', () => {
		expect(normaliseSettings({ typeBlock: true }).includeTypeBlocks).toBe(true);
	});

	it('drops values of the wrong type or unknown choices', () => {
		const out = normaliseSettings({ preset: 'time-7', typeHeadings: 'yes', codeBlockMode: 'weird', minNoteWords: '20' });
		expect(out.preset).toBe('none');
		expect(out.typeHeadings).toBe(true);
		expect(out.codeBlockMode).toBe('exact');
		expect(out.minNoteWords).toBe(MIN_NOTE_WORDS);
	});

	it('clamps and rounds numbers', () => {
		const out = normaliseSettings({ minAccuracyPercent: 10, minSessionSeconds: 99999, minNoteWords: 0.4 });
		expect(out.minAccuracyPercent).toBe(50);
		expect(out.minSessionSeconds).toBe(600);
		expect(out.minNoteWords).toBe(5);
		expect(normaliseSettings({ minAccuracyPercent: Number.NaN }).minAccuracyPercent).toBe(70);
	});

	it('repairs a bad day-start and normalises a good one', () => {
		expect(normaliseSettings({ dayStartsAt: '25:00' }).dayStartsAt).toBe('04:00');
		expect(normaliseSettings({ dayStartsAt: 'later' }).dayStartsAt).toBe('04:00');
		expect(normaliseSettings({ dayStartsAt: '4:05' }).dayStartsAt).toBe('04:05');
	});

	it('validates the dashboard settings', () => {
		const out = normaliseSettings({ heatmapMetric: 'words', heatmapRangeMonths: 6, streakFreeze: false, weekStartsOn: 'sunday' });
		expect(out).toMatchObject({ heatmapMetric: 'words', heatmapRangeMonths: 6, streakFreeze: false, weekStartsOn: 'sunday' });
		const bad = normaliseSettings({ heatmapMetric: 'speed', heatmapRangeMonths: 5, streakFreeze: 'no', weekStartsOn: 'friday' });
		expect(bad).toMatchObject({ heatmapMetric: 'minutes', heatmapRangeMonths: 12, streakFreeze: true, weekStartsOn: 'monday' });
	});

	it('defaults the typing line position to inline, normalises legacy under/below preferences to inline, and repairs invalid ones', () => {
		expect(DEFAULT_SETTINGS.inputPosition).toBe('inline');
		expect(INPUT_POSITIONS).toEqual(['inline']);
		expect(INPUT_POSITION_LABELS).toEqual({ inline: 'Inline' });
		expect(normaliseSettings({}).inputPosition).toBe('inline');
		expect(normaliseSettings({ inputPosition: 'inline' }).inputPosition).toBe('inline');
		expect(normaliseSettings({ inputPosition: 'under' }).inputPosition).toBe('inline');
		expect(normaliseSettings({ inputPosition: 'below' }).inputPosition).toBe('inline');
		expect(
			settingsFromData({
				schemaVersion: 1,
				settings: {
					inputPosition: 'under',
					preset: 'time-60',
					typingStyle: 'race',
					level: 2,
					lineLayout: 'words',
					minAccuracyPercent: 85,
				},
			}),
		).toMatchObject({
			inputPosition: 'inline',
			preset: 'time-60',
			typingStyle: 'race',
			level: 2,
			lineLayout: 'words',
			minAccuracyPercent: 85,
		});
		expect(
			settingsFromData({
				schemaVersion: 1,
				settings: {
					inputPosition: 'below',
					includeCodeBlocks: true,
					codeBlockMode: 'comments',
					spaceMarker: 'space',
				},
			}),
		).toMatchObject({
			inputPosition: 'inline',
			includeCodeBlocks: true,
			codeBlockMode: 'comments',
			spaceMarker: 'space',
		});
		for (const bad of ['above', '', 3, null, undefined]) {
			expect(normaliseSettings({ inputPosition: bad }).inputPosition).toBe('inline');
		}
	});

	it('validates the line width settings', () => {
		expect(normaliseSettings({})).toMatchObject({ lineLayout: 'fit', maxLineChars: 0, lineEndSpace: 4 });
		expect(normaliseSettings({ lineLayout: 'words' }).lineLayout).toBe('words');
		expect(normaliseSettings({ lineLayout: 'wide' }).lineLayout).toBe('fit');
		expect(normaliseSettings({ maxLineChars: 0 }).maxLineChars).toBe(0);
		expect(normaliseSettings({ maxLineChars: -5 }).maxLineChars).toBe(0);
		expect(normaliseSettings({ maxLineChars: 5 }).maxLineChars).toBe(20);
		expect(normaliseSettings({ maxLineChars: 90.4 }).maxLineChars).toBe(90);
		expect(normaliseSettings({ maxLineChars: 9999 }).maxLineChars).toBe(400);
		expect(normaliseSettings({ maxLineChars: 'wide' }).maxLineChars).toBe(0);
		expect(normaliseSettings({ lineEndSpace: -3 }).lineEndSpace).toBe(0);
		expect(normaliseSettings({ lineEndSpace: 99 }).lineEndSpace).toBe(20);
	});

	it('works out how many characters a line may hold', () => {
		const base = { maxLineChars: 0, lineEndSpace: 4 };
		expect(lineCapacity(100, base)).toBe(96);
		expect(lineCapacity(100.9, base)).toBe(96);
		expect(lineCapacity(100, { ...base, maxLineChars: 80 })).toBe(80);
		expect(lineCapacity(100, { ...base, maxLineChars: 200 })).toBe(96);
		expect(lineCapacity(10, base)).toBe(MIN_LINE_CELLS);
		expect(lineCapacity(0, { maxLineChars: 0, lineEndSpace: 0 })).toBe(MIN_LINE_CELLS);
	});

	it('ignores unknown keys', () => {
		expect(normaliseSettings({ nonsense: 1 })).toEqual(DEFAULT_SETTINGS);
	});
});

describe('settingsFromData / toSettingsFile', () => {
	it('round-trips the file shape', () => {
		const settings = { ...DEFAULT_SETTINGS, preset: 'words-50' as const };
		expect(settingsFromData(toSettingsFile(settings))).toEqual(settings);
	});
	it('reads a bare settings object and survives junk', () => {
		expect(settingsFromData({ preset: 'time-30' }).preset).toBe('time-30');
		expect(settingsFromData('garbage')).toEqual(DEFAULT_SETTINGS);
	});
});

describe('mappers', () => {
	it('maps code-block choices', () => {
		expect(toExtractOptions({ ...DEFAULT_SETTINGS, includeCodeBlocks: true }).codeBlocks).toBe('exact');
		expect(toExtractOptions({ ...DEFAULT_SETTINGS, includeCodeBlocks: true, codeBlockMode: 'comments' }).codeBlocks).toBe('comments');
		expect(toExtractOptions({ ...DEFAULT_SETTINGS, includeCodeBlocks: false, codeBlockMode: 'comments' }).codeBlocks).toBe('skip');
	});
	it('maps toggles to extract options', () => {
		const out = toExtractOptions({ ...DEFAULT_SETTINGS, typeHeadings: false, includeTables: true });
		expect(out.headings).toBe(false);
		expect(out.tables).toBe(true);
	});
	it('maps matching options and thresholds', () => {
		expect(toMatchOptions({ ...DEFAULT_SETTINGS, allowBackspace: false, stopOnError: true })).toMatchObject({
			backspace: false,
			stopOnError: true,
		});
		expect(toThresholds({ ...DEFAULT_SETTINGS, minAccuracyPercent: 85, minSessionSeconds: 30 })).toEqual({
			minAccuracy: 0.85,
			minSeconds: 30,
		});
	});
	it('maps every preset id to a preset and a label', () => {
		expect(PRESET_IDS).toHaveLength(8);
		expect(toPreset('none')).toEqual({ kind: 'none' });
		expect(toPreset('time-30')).toEqual({ kind: 'time', seconds: 30 });
		expect(toPreset('words-100')).toEqual({ kind: 'words', count: 100 });
		expect(presetLabel('none')).toBe('No limit');
		expect(presetLabel('time-120')).toBe('120 s');
		expect(presetLabel('words-25')).toBe('25 words');
	});
});

describe('day start', () => {
	it('parses and formats', () => {
		expect(parseDayStart('04:00')).toBe(240);
		expect(parseDayStart('0:00')).toBe(0);
		expect(parseDayStart('23:59')).toBe(1439);
		expect(parseDayStart('24:00')).toBeNull();
		expect(parseDayStart('12:60')).toBeNull();
		expect(parseDayStart('noon')).toBeNull();
		expect(formatDayStart(285)).toBe('04:45');
	});
	it('falls back to 04:00 minutes', () => {
		expect(dayStartMinutes({ ...DEFAULT_SETTINGS, dayStartsAt: 'bad' })).toBe(240);
		expect(dayStartMinutes({ ...DEFAULT_SETTINGS, dayStartsAt: '06:30' })).toBe(390);
	});
});

describe('queue settings', () => {
	it('defaults to the queue and queue_repeat properties with mirroring off', () => {
		const s = normaliseSettings({});
		expect(s).toMatchObject({ queueProperty: 'queue', queueRepeatProperty: 'queue_repeat', queueMirror: false });
	});
	it('accepts valid property names and ignores bad ones', () => {
		expect(normaliseSettings({ queueProperty: ' reading-list ' }).queueProperty).toBe('reading-list');
		for (const bad of ['', '9lives', 'has space', 'a:b', 42]) expect(normaliseSettings({ queueProperty: bad }).queueProperty).toBe('queue');
	});
	it('checks property names', () => {
		expect(isPropertyName('queue_repeat')).toBe(true);
		expect(isPropertyName('queue repeat')).toBe(false);
	});
});

describe('level and due-session settings', () => {
	it('defaults to level 1 and 20 chunks', () => {
		expect(normaliseSettings({})).toMatchObject({ level: 1, dueSessionChunks: 20 });
	});
	it('accepts levels 1 to 3 only and clamps the chunk limit', () => {
		expect(normaliseSettings({ level: 3 }).level).toBe(3);
		for (const bad of [0, 4, '2', null]) expect(normaliseSettings({ level: bad }).level).toBe(1);
		expect(normaliseSettings({ dueSessionChunks: 500 }).dueSessionChunks).toBe(100);
		expect(normaliseSettings({ dueSessionChunks: 1 }).dueSessionChunks).toBe(5);
	});
});

describe('queue view setting', () => {
	it('defaults to the list and repairs bad saved data', () => {
		expect(normaliseSettings({}).queueView.mode).toBe('list');
		const view = normaliseSettings({ queueView: { mode: 'table', sort: [{ column: 'order', dir: 'asc' }], states: ['done', 'bogus'], search: 'x', hidden: ['tags'] } }).queueView;
		expect(view).toEqual({ mode: 'table', sort: [{ column: 'order', dir: 'asc' }], states: ['done'], search: 'x', hidden: ['tags'] });
		expect(normaliseSettings({ queueView: 'nope' }).queueView.mode).toBe('list');
	});
});

describe('typing style settings', () => {
	it('defaults to the line style and three lines of words', () => {
		expect(normaliseSettings({})).toMatchObject({ typingStyle: 'lines', wordBoxLines: 3 });
	});
	it('accepts a known style and clamps the number of lines', () => {
		expect(normaliseSettings({ typingStyle: 'words' }).typingStyle).toBe('words');
		expect(normaliseSettings({ typingStyle: 'race' }).typingStyle).toBe('race');
		for (const bad of ['sprint', 3, null, undefined]) expect(normaliseSettings({ typingStyle: bad }).typingStyle).toBe('lines');
		expect(normaliseSettings({ wordBoxLines: 99 }).wordBoxLines).toBe(5);
		expect(normaliseSettings({ wordBoxLines: 0 }).wordBoxLines).toBe(2);
	});
});

describe('race pace setting', () => {
	it('defaults to your own average (0) and clamps to 0 to 300', () => {
		expect(normaliseSettings({}).racePaceWpm).toBe(0);
		expect(normaliseSettings({ racePaceWpm: 80 }).racePaceWpm).toBe(80);
		expect(normaliseSettings({ racePaceWpm: 999 }).racePaceWpm).toBe(300);
		expect(normaliseSettings({ racePaceWpm: -5 }).racePaceWpm).toBe(0);
		expect(normaliseSettings({ racePaceWpm: 'fast' }).racePaceWpm).toBe(0);
	});
});

describe('space marker and default settings', () => {
	it('defaults to a centre dot and accepts a plain space', () => {
		expect(normaliseSettings({}).spaceMarker).toBe('dot');
		expect(normaliseSettings({ spaceMarker: 'space' }).spaceMarker).toBe('space');
		for (const bad of ['underscore', 1, null, undefined]) expect(normaliseSettings({ spaceMarker: bad }).spaceMarker).toBe('dot');
	});
	it('keeps the style, length, level and width that were last chosen, as the defaults of the next session', () => {
		const saved = normaliseSettings({ typingStyle: 'race', preset: 'words-50', level: 2, lineLayout: 'words' });
		const reloaded = settingsFromData(toSettingsFile(saved));
		expect(reloaded).toMatchObject({ typingStyle: 'race', preset: 'words-50', level: 2, lineLayout: 'words' });
	});
});
