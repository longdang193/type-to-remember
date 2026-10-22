import { DEFAULT_DAY_STARTS_AT, MIN_NOTE_WORDS } from './defaults';
import { HEATMAP_METRICS } from './stats/aggregate';
import type { HeatmapMetric } from './stats/aggregate';
import type { WeekStart } from './stats/calendar';
import type { ExtractOptions, MatchOptions, Preset, Thresholds } from './types';

export const SETTINGS_SCHEMA_VERSION = 1;

export const PRESET_IDS = [
	'time-15',
	'time-30',
	'time-60',
	'time-120',
	'words-25',
	'words-50',
	'words-100',
	'none',
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export type CodeBlockChoice = 'exact' | 'comments';

/** Where the typing line sits: directly under the active prompt line, or below all the prompt lines. */
export type InputPosition = 'under' | 'below';

export const HEATMAP_RANGES = [3, 6, 12] as const;
export type HeatmapRange = (typeof HEATMAP_RANGES)[number];

/**
 * Flat so each key binds straight to a settings control. The practice bar and the settings tab
 * edit these same values.
 */
export interface PluginSettings {
	preset: PresetId;
	typeHeadings: boolean;
	includeLists: boolean;
	listMarkers: boolean;
	includeQuotes: boolean;
	includeCallouts: boolean;
	includeTables: boolean;
	includeMath: boolean;
	includeCodeBlocks: boolean;
	/** How code blocks are typed when they are included. */
	codeBlockMode: CodeBlockChoice;
	caseSensitive: boolean;
	punctuationStrict: boolean;
	allowBackspace: boolean;
	stopOnError: boolean;
	inputPosition: InputPosition;
	/** Whole percent, 50 to 100. */
	minAccuracyPercent: number;
	minSessionSeconds: number;
	/** "HH:MM", when a new practice day begins. */
	dayStartsAt: string;
	/** Notes with fewer typeable words than this cannot be practised. */
	minNoteWords: number;
	heatmapMetric: HeatmapMetric;
	heatmapRangeMonths: HeatmapRange;
	/** Forgive one missed day per rolling week when counting streaks. */
	streakFreeze: boolean;
	weekStartsOn: WeekStart;
}

export const DEFAULT_SETTINGS: PluginSettings = {
	preset: 'none',
	typeHeadings: true,
	includeLists: true,
	listMarkers: false,
	includeQuotes: true,
	includeCallouts: true,
	includeTables: false,
	includeMath: false,
	includeCodeBlocks: false,
	codeBlockMode: 'exact',
	caseSensitive: false,
	punctuationStrict: false,
	allowBackspace: true,
	stopOnError: false,
	inputPosition: 'under',
	minAccuracyPercent: 70,
	minSessionSeconds: 20,
	dayStartsAt: '04:00',
	minNoteWords: MIN_NOTE_WORDS,
	heatmapMetric: 'minutes',
	heatmapRangeMonths: 12,
	streakFreeze: true,
	weekStartsOn: 'monday',
};

/** Shape of data.json. */
export interface SettingsFile {
	schemaVersion: number;
	settings: PluginSettings;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** "HH:MM" to minutes after midnight, or null when malformed or out of range. */
export function parseDayStart(text: string): number | null {
	const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
	if (!match) return null;
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	if (hours > 23 || minutes > 59) return null;
	return hours * 60 + minutes;
}

export function formatDayStart(totalMinutes: number): string {
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function bool(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function whole(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.round(value)));
}

/** Merge unknown stored data over the defaults, dropping anything of the wrong type and clamping ranges. */
export function normaliseSettings(raw: unknown): PluginSettings {
	const d = DEFAULT_SETTINGS;
	const source = isRecord(raw) ? raw : {};
	const dayStart = typeof source.dayStartsAt === 'string' ? parseDayStart(source.dayStartsAt) : null;
	return {
		preset: PRESET_IDS.find((id) => id === source.preset) ?? d.preset,
		typeHeadings: bool(source.typeHeadings, d.typeHeadings),
		includeLists: bool(source.includeLists, d.includeLists),
		listMarkers: bool(source.listMarkers, d.listMarkers),
		includeQuotes: bool(source.includeQuotes, d.includeQuotes),
		includeCallouts: bool(source.includeCallouts, d.includeCallouts),
		includeTables: bool(source.includeTables, d.includeTables),
		includeMath: bool(source.includeMath, d.includeMath),
		includeCodeBlocks: bool(source.includeCodeBlocks, d.includeCodeBlocks),
		codeBlockMode: source.codeBlockMode === 'comments' ? 'comments' : d.codeBlockMode,
		caseSensitive: bool(source.caseSensitive, d.caseSensitive),
		punctuationStrict: bool(source.punctuationStrict, d.punctuationStrict),
		allowBackspace: bool(source.allowBackspace, d.allowBackspace),
		stopOnError: bool(source.stopOnError, d.stopOnError),
		inputPosition: source.inputPosition === 'below' ? 'below' : d.inputPosition,
		minAccuracyPercent: whole(source.minAccuracyPercent, 50, 100, d.minAccuracyPercent),
		minSessionSeconds: whole(source.minSessionSeconds, 5, 600, d.minSessionSeconds),
		dayStartsAt: dayStart === null ? d.dayStartsAt : formatDayStart(dayStart),
		minNoteWords: whole(source.minNoteWords, 5, 500, d.minNoteWords),
		heatmapMetric: HEATMAP_METRICS.find((m) => m === source.heatmapMetric) ?? d.heatmapMetric,
		heatmapRangeMonths: HEATMAP_RANGES.find((r) => r === source.heatmapRangeMonths) ?? d.heatmapRangeMonths,
		streakFreeze: bool(source.streakFreeze, d.streakFreeze),
		weekStartsOn: source.weekStartsOn === 'sunday' ? 'sunday' : d.weekStartsOn,
	};
}

/** Read data.json in its current shape; anything unrecognised gives the defaults. */
export function settingsFromData(raw: unknown): PluginSettings {
	if (isRecord(raw) && isRecord(raw.settings)) return normaliseSettings(raw.settings);
	return normaliseSettings(raw);
}

export function toSettingsFile(settings: PluginSettings): SettingsFile {
	return { schemaVersion: SETTINGS_SCHEMA_VERSION, settings };
}

export function toExtractOptions(settings: PluginSettings): ExtractOptions {
	return {
		headings: settings.typeHeadings,
		lists: settings.includeLists,
		listMarkers: settings.listMarkers,
		quotes: settings.includeQuotes,
		callouts: settings.includeCallouts,
		tables: settings.includeTables,
		math: settings.includeMath,
		codeBlocks: settings.includeCodeBlocks ? settings.codeBlockMode : 'skip',
	};
}

export function toMatchOptions(settings: PluginSettings): MatchOptions {
	return {
		caseSensitive: settings.caseSensitive,
		punctuationStrict: settings.punctuationStrict,
		backspace: settings.allowBackspace,
		stopOnError: settings.stopOnError,
	};
}

export function toThresholds(settings: PluginSettings): Thresholds {
	return { minAccuracy: settings.minAccuracyPercent / 100, minSeconds: settings.minSessionSeconds };
}

export function toPreset(id: PresetId): Preset {
	if (id === 'none') return { kind: 'none' };
	const [kind, amount] = id.split('-');
	return kind === 'time' ? { kind: 'time', seconds: Number(amount) } : { kind: 'words', count: Number(amount) };
}

export function presetLabel(id: PresetId): string {
	if (id === 'none') return 'No limit';
	const [kind, amount] = id.split('-');
	return kind === 'time' ? `${amount} s` : `${amount} words`;
}

/** Minutes after midnight for the day boundary. */
export function dayStartMinutes(settings: PluginSettings): number {
	return parseDayStart(settings.dayStartsAt) ?? DEFAULT_DAY_STARTS_AT;
}
