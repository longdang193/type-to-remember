import { DEFAULT_QUEUE_VIEW, normaliseView } from './queue/table';
import type { QueueView } from './queue/table';
import { normaliseChunks, normaliseFilter, normalisePresets } from './random/presets';
import { DEFAULT_RANDOM_OPTIONS, RANDOM_MODES } from './random/types';
import type { PoolFilter, RandomMode, RandomPreset } from './random/types';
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

/** How the prompt is cut into lines: to fill the window width, or a few words per line. */
export type LineWidthMode = 'fit' | 'words';

/** Where you type in line style: inline in the prompt. */
export const INPUT_POSITIONS = ['inline'] as const;
export type InputPosition = (typeof INPUT_POSITIONS)[number];
export const INPUT_POSITION_LABELS: Record<(typeof INPUT_POSITIONS)[number], string> = {
	inline: 'Inline',
};

export const HEATMAP_RANGES = [3, 6, 12] as const;
export type HeatmapRange = (typeof HEATMAP_RANGES)[number];

/**
 * Flat so each key binds straight to a settings control. The practice bar and the settings tab
 * edit these same values.
 */
export const TYPING_STYLES = ['lines', 'words', 'race'] as const;
export type TypingStyle = (typeof TYPING_STYLES)[number];
export const STYLE_LABELS: Record<TypingStyle, string> = { lines: 'Lines', words: 'Word box', race: 'Race' };

export const SPACE_MARKERS = ['dot', 'space'] as const;
export type SpaceMarker = (typeof SPACE_MARKERS)[number];
export const SPACE_MARKER_LABELS: Record<SpaceMarker, string> = { dot: 'Centre dot', space: 'Plain space' };

export const LINE_LEVELS = [1, 2, 3] as const;
export type LineLevel = (typeof LINE_LEVELS)[number];
export const LEVEL_LABELS: Record<LineLevel, string> = { 1: 'Copy', 2: 'Fade', 3: 'Hint' };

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
	/** Practise only prose inside `ad-type` fenced blocks. */
	includeTypeBlocks: boolean;
	/** How code blocks are typed when they are included. */
	codeBlockMode: CodeBlockChoice;
	caseSensitive: boolean;
	punctuationStrict: boolean;
	allowBackspace: boolean;
	stopOnError: boolean;
	inputPosition: InputPosition;
	lineLayout: LineWidthMode;
	/** Longest prompt line in characters; 0 means as wide as the window allows. */
	maxLineChars: number;
	/** Characters kept free at the right end of the prompt and typing line. */
	lineEndSpace: number;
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
	/** Frontmatter property that puts a note in the queue. */
	queueProperty: string;
	/** Frontmatter property that says how often a finished note returns. */
	queueRepeatProperty: string;
	/** Frontmatter property with a fixed date before which a queued note waits. */
	queueDueProperty: string;
	/** Write queue status (done, last, next) into the note's frontmatter. Off by default. */
	queueMirror: boolean;
	/** How the text is shown and typed: line by line, or a box of words. */
	typingStyle: TypingStyle;
	/** Lines of words the word box shows. */
	wordBoxLines: number;
	/** How a space is drawn: a centre dot (the default), or left as a plain space. */
	spaceMarker: SpaceMarker;
	/** Speed of the race's pace marker in words per minute; 0 uses your average from earlier races. */
	racePaceWpm: number;
	/** Recall level in line mode: 1 copy, 2 fade, 3 hint. */
	level: LineLevel;
	/** Most chunks in a "practise due" session. */
	dueSessionChunks: number;
	/** How the Queue tab looks: list or table, sort, filters and columns. */
	queueView: QueueView;
	/** How random practice picks a note. */
	randomMode: RandomMode;
	/** Chunks per random session; 0 means one whole note. */
	randomChunks: number;
	/** Where random practice draws from (last used). */
	randomFilter: PoolFilter;
	randomPresets: RandomPreset[];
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
	includeTypeBlocks: false,
	codeBlockMode: 'exact',
	caseSensitive: false,
	punctuationStrict: false,
	allowBackspace: true,
	stopOnError: false,
	inputPosition: 'inline',
	lineLayout: 'fit',
	maxLineChars: 0,
	lineEndSpace: 4,
	minAccuracyPercent: 70,
	minSessionSeconds: 20,
	dayStartsAt: '04:00',
	minNoteWords: MIN_NOTE_WORDS,
	heatmapMetric: 'minutes',
	heatmapRangeMonths: 12,
	streakFreeze: true,
	weekStartsOn: 'monday',
	queueProperty: 'queue',
	queueRepeatProperty: 'queue_repeat',
	queueDueProperty: 'queue_due',
	queueMirror: false,
	typingStyle: 'lines',
	wordBoxLines: 3,
	spaceMarker: 'dot',
	racePaceWpm: 0,
	level: 1,
	dueSessionChunks: 20,
	queueView: DEFAULT_QUEUE_VIEW,
	randomMode: DEFAULT_RANDOM_OPTIONS.mode,
	randomChunks: DEFAULT_RANDOM_OPTIONS.chunks,
	randomFilter: DEFAULT_RANDOM_OPTIONS.filter,
	randomPresets: [],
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

/** A frontmatter property name: letters, digits, dashes and underscores, starting with a letter. */
export function isPropertyName(value: string): boolean {
	return /^[A-Za-z][\w-]{0,63}$/.test(value);
}

function propertyName(value: unknown, fallback: string): string {
	const text = typeof value === 'string' ? value.trim() : '';
	return isPropertyName(text) ? text : fallback;
}

function whole(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.round(value)));
}

/** 0 (no limit) or a whole number from 20 to 400; anything else falls back. */
function maxLineChars(value: unknown, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	const rounded = Math.round(value);
	return rounded <= 0 ? 0 : Math.min(400, Math.max(20, rounded));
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
		includeTypeBlocks: bool(source.includeTypeBlocks, bool(source.typeBlock, d.includeTypeBlocks)),
		codeBlockMode: source.codeBlockMode === 'comments' ? 'comments' : d.codeBlockMode,
		caseSensitive: bool(source.caseSensitive, d.caseSensitive),
		punctuationStrict: bool(source.punctuationStrict, d.punctuationStrict),
		allowBackspace: bool(source.allowBackspace, d.allowBackspace),
		stopOnError: bool(source.stopOnError, d.stopOnError),
		inputPosition: INPUT_POSITIONS.find((p) => p === source.inputPosition) ?? d.inputPosition,
		lineLayout: source.lineLayout === 'words' ? 'words' : d.lineLayout,
		maxLineChars: maxLineChars(source.maxLineChars, d.maxLineChars),
		lineEndSpace: whole(source.lineEndSpace, 0, 20, d.lineEndSpace),
		minAccuracyPercent: whole(source.minAccuracyPercent, 50, 100, d.minAccuracyPercent),
		minSessionSeconds: whole(source.minSessionSeconds, 5, 600, d.minSessionSeconds),
		dayStartsAt: dayStart === null ? d.dayStartsAt : formatDayStart(dayStart),
		minNoteWords: whole(source.minNoteWords, 5, 500, d.minNoteWords),
		heatmapMetric: HEATMAP_METRICS.find((m) => m === source.heatmapMetric) ?? d.heatmapMetric,
		heatmapRangeMonths: HEATMAP_RANGES.find((r) => r === source.heatmapRangeMonths) ?? d.heatmapRangeMonths,
		streakFreeze: bool(source.streakFreeze, d.streakFreeze),
		weekStartsOn: source.weekStartsOn === 'sunday' ? 'sunday' : d.weekStartsOn,
		queueProperty: propertyName(source.queueProperty, d.queueProperty),
		queueRepeatProperty: propertyName(source.queueRepeatProperty, d.queueRepeatProperty),
		queueDueProperty: propertyName(source.queueDueProperty, d.queueDueProperty),
		queueMirror: bool(source.queueMirror, d.queueMirror),
		typingStyle: TYPING_STYLES.find((t) => t === source.typingStyle) ?? d.typingStyle,
		wordBoxLines: whole(source.wordBoxLines, 2, 5, d.wordBoxLines),
		spaceMarker: SPACE_MARKERS.find((m) => m === source.spaceMarker) ?? d.spaceMarker,
		racePaceWpm: whole(source.racePaceWpm, 0, 300, d.racePaceWpm),
		level: LINE_LEVELS.find((l) => l === source.level) ?? d.level,
		dueSessionChunks: whole(source.dueSessionChunks, 5, 100, d.dueSessionChunks),
		queueView: normaliseView(source.queueView),
		randomMode: RANDOM_MODES.find((m) => m === source.randomMode) ?? d.randomMode,
		randomChunks: normaliseChunks(source.randomChunks, d.randomChunks),
		randomFilter: normaliseFilter(source.randomFilter),
		randomPresets: normalisePresets(source.randomPresets),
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
		math: settings.includeMath && !settings.includeTypeBlocks,
		codeBlocks: settings.includeCodeBlocks ? settings.codeBlockMode : 'skip',
		typeBlock: settings.includeTypeBlocks,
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

/** Characters that fit across a prompt line, given the room measured in the window. */
export function lineCapacity(availableCells: number, settings: Pick<PluginSettings, 'maxLineChars' | 'lineEndSpace'>): number {
	const room = Math.floor(availableCells) - settings.lineEndSpace;
	const capped = settings.maxLineChars > 0 ? Math.min(room, settings.maxLineChars) : room;
	return Math.max(MIN_LINE_CELLS, capped);
}

/** No prompt line is cut narrower than this, however small the pane. */
export const MIN_LINE_CELLS = 20;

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
