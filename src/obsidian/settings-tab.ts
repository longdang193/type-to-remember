import { PluginSettingTab } from 'obsidian';
import type { App, Plugin, SettingDefinitionItem } from 'obsidian';
import { PRESET_IDS, SPACE_MARKER_LABELS, STYLE_LABELS, isPropertyName, parseDayStart, presetLabel } from '../core/settings';
import { MAX_RANDOM_CHUNKS, RANDOM_MODE_LABELS } from '../core/random/types';
import type { PluginSettings } from '../core/settings';
import type { SettingsStore } from '../storage/settings-store';

const PRESET_OPTIONS: Record<string, string> = Object.fromEntries(PRESET_IDS.map((id) => [id, presetLabel(id)]));

/** Settings tab. Values come from and go to the shared SettingsStore, so the practice bar stays in step. */
export class TypeToRememberSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		plugin: Plugin,
		private readonly store: SettingsStore,
	) {
		super(app, plugin);
	}

	getControlValue(key: string): unknown {
		const value = this.store.get()[key as keyof PluginSettings];
		// Dropdown values are strings; the range is stored as a number.
		return key === 'heatmapRangeMonths' ? String(this.store.get().heatmapRangeMonths) : value;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		// Number and dropdown controls can hand back text; the store only accepts a number for a numeric setting.
		const current = this.store.get()[key as keyof PluginSettings];
		const next = typeof current === 'number' && typeof value === 'string' ? Number(value) : value;
		try {
			await this.store.update({ [key]: next });
			// Rows that appear or disappear depending on another setting need re-evaluating.
			if (key === 'lineLayout' || key === 'includeCodeBlocks' || key === 'typingStyle' || key === 'includeTypeBlocks') this.refreshDomState();
		} catch (error) {
			console.error('[type-to-remember] could not save settings', error);
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: 'group',
				heading: 'Session',
				items: [
					{
						name: 'Default session length',
						desc: 'How long a new practice session lasts. Word limits end at the end of a line. The options bar changes this too.',
						control: { type: 'dropdown', key: 'preset', options: PRESET_OPTIONS },
					},
					{
						name: 'Default width',
						desc: 'Fit window uses the whole pane for the text, in every style (the line style cuts its lines again when the window changes). Narrow keeps a reading column, and the line style then uses lines of a few words.',
						control: { type: 'dropdown', key: 'lineLayout', options: { fit: 'Fit window', words: 'Narrow' } },
					},
					{
						name: 'Maximum line length',
						desc: 'Line style only. Longest prompt line in characters. 0 means as wide as the window allows.',
						visible: () => this.store.get().typingStyle === 'lines' && this.store.get().lineLayout === 'fit',
						control: {
							type: 'number',
							key: 'maxLineChars',
							min: 0,
							max: 400,
							step: 5,
							validate: (value: number) => (value === 0 || (value >= 20 && value <= 400) ? undefined : 'Use 0, or a number from 20 to 400.'),
						},
					},
					{
						name: 'Space at the line end',
						desc: 'Line style only. Characters kept free at the right end of the prompt and typing lines.',
						visible: () => this.store.get().typingStyle === 'lines' && this.store.get().lineLayout === 'fit',
						control: { type: 'number', key: 'lineEndSpace', min: 0, max: 20, step: 1 },
					},
					{
						name: 'Minimum words in a note',
						desc: 'Notes with fewer typeable words than this cannot be practised.',
						control: { type: 'number', key: 'minNoteWords', min: 5, max: 500, step: 1 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Content',
				items: [
					{ name: 'Type headings', desc: 'Type each section heading as the first line of its chunk.', control: { type: 'toggle', key: 'typeHeadings', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Include lists', control: { type: 'toggle', key: 'includeLists', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Keep list markers', desc: 'Type the "-" or "1." in front of list items.', control: { type: 'toggle', key: 'listMarkers', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Include quotes', control: { type: 'toggle', key: 'includeQuotes', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Include callouts', control: { type: 'toggle', key: 'includeCallouts', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Include tables', desc: 'Each row is typed as "cell, cell, cell".', control: { type: 'toggle', key: 'includeTables', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Include maths', desc: 'Maths remains read-only in Inline and Type Block practice.', control: { type: 'toggle', key: 'includeMath', disabled: () => true } },
					{ name: 'Include code blocks', control: { type: 'toggle', key: 'includeCodeBlocks', disabled: () => this.store.get().includeTypeBlocks } },
					{ name: 'Type Block', desc: 'Practise only prose inside ad-type fenced blocks. Other content stays visible as context.', control: { type: 'toggle', key: 'includeTypeBlocks' } },
					{
						name: 'Code block style',
						desc: 'Type code exactly as written, or type only its comments.',
						visible: () => this.store.get().includeCodeBlocks,
						control: { type: 'dropdown', key: 'codeBlockMode', options: { exact: 'Exactly', comments: 'Comments only' } },
					},
				],
			},
			{
				type: 'group',
				heading: 'Matching',
				items: [
					{ name: 'Case sensitive', control: { type: 'toggle', key: 'caseSensitive' } },
					{
						name: 'Strict punctuation',
						desc: 'When off, any punctuation mark is accepted for any other.',
						control: { type: 'toggle', key: 'punctuationStrict' },
					},
					{ name: 'Allow backspace', control: { type: 'toggle', key: 'allowBackspace' } },
					{
						name: 'Stop on error',
						desc: 'A line cannot finish until every character is right.',
						control: { type: 'toggle', key: 'stopOnError' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Streaks',
				items: [
					{
						name: 'Minimum accuracy',
						desc: 'A session needs at least this accuracy to count towards streaks.',
						control: {
							type: 'slider',
							key: 'minAccuracyPercent',
							min: 50,
							max: 100,
							step: 1,
							displayFormat: (value: number) => `${value}%`,
						},
					},
					{
						name: 'Minimum session length',
						desc: 'Seconds of typing needed to count towards streaks.',
						control: { type: 'number', key: 'minSessionSeconds', min: 5, max: 600, step: 5 },
					},
					{
						name: 'Day starts at',
						desc: 'Practice before this time counts towards the previous day. Use HH:MM.',
						control: {
							type: 'text',
							key: 'dayStartsAt',
							validate: (value: string) => (parseDayStart(value) === null ? 'Use HH:MM, for example 04:00.' : undefined),
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Typing style',
				items: [
					{
						name: 'Default style',
						desc: 'The style a new session starts in. Lines shows a few lines at a time. Word box shows a block of words and commits each word when you press space. Race shows a paragraph and a lane with a pace marker, and a word must be right before the space moves you on. Choosing a style in the options bar changes this too.',
						control: { type: 'dropdown', key: 'typingStyle', options: STYLE_LABELS },
					},
					{
						name: 'Show spaces as',
						desc: 'A centre dot marks every space, in the prompt and in what you type. Choose a plain space if you would rather not see them; a mistyped space is then shaded.',
						control: { type: 'dropdown', key: 'spaceMarker', options: SPACE_MARKER_LABELS },
					},
					{
						name: 'Race pace marker',
						desc: 'The speed, in words per minute, of the marker you race against in the Race style. 0 uses your average from earlier races (40 until you have some).',
						control: { type: 'number', key: 'racePaceWpm', min: 0, max: 300, step: 5 },
					},
					{
						name: 'Lines in the word box',
						desc: 'How many lines of words the word box shows.',
						control: { type: 'number', key: 'wordBoxLines', min: 2, max: 5, step: 1 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Recall level',
				items: [
					{
						name: 'Default level',
						desc: 'The recall level a new session starts at. Copy shows the whole text. Fade hides lines you have finished and fades the letters you have typed past. Hint shows only the first letter of each word, and scores how much you recalled. Copy and Fade cap a review at Good, since the text is in view.',
						control: { type: 'dropdown', key: 'level', options: { '1': 'Copy', '2': 'Fade', '3': 'Hint' } },
					},
					{
						name: 'Chunks in a due session',
						desc: 'The most chunks "Practise due notes" puts in one session, most overdue first.',
						control: { type: 'number', key: 'dueSessionChunks', min: 5, max: 100, step: 5 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Random practice',
				items: [
					{
						name: 'How to pick',
						desc: 'Weighted favours notes you have not practised lately or typed badly. Neglected first takes the longest since last practice. Shuffle bag never repeats a note until all have come up.',
						control: { type: 'dropdown', key: 'randomMode', options: RANDOM_MODE_LABELS },
					},
					{
						name: 'Chunks per session',
						desc: 'How many chunks a random session has. 0 means one whole note.',
						control: { type: 'number', key: 'randomChunks', min: 0, max: MAX_RANDOM_CHUNKS, step: 1 },
					},
				],
			},
			{
				type: 'group',
				heading: 'Queue',
				items: [
					{
						name: 'Queue property',
						desc: 'Add this property to a note (queue: true, or a number to set the order) to put it in your queue.',
						control: { type: 'text', key: 'queueProperty', validate: (value: string) => (isPropertyName(value.trim()) ? undefined : 'Use letters, digits, dashes and underscores.') },
					},
					{
						name: 'Repeat property',
						desc: 'How often a finished note comes back: daily, weekly, monthly, a number of days, or never.',
						control: { type: 'text', key: 'queueRepeatProperty', validate: (value: string) => (isPropertyName(value.trim()) ? undefined : 'Use letters, digits, dashes and underscores.') },
					},
					{
						name: 'Date property',
						desc: 'A fixed date, such as 2026-11-15. A queued note waits until then and is listed as scheduled.',
						control: { type: 'text', key: 'queueDueProperty', validate: (value: string) => (isPropertyName(value.trim()) ? undefined : 'Use letters, digits, dashes and underscores.') },
					},
					{
						name: 'Write queue status to notes',
						desc: 'When you finish a queued note, add queue_typing_done, queue_typing_last and queue_typing_next to its properties, for use in Bases or Dataview. This changes your notes, so it is off by default. Either way you can mark a note finished yourself by setting queue_typing_done to true, and undo it by setting it to false.',
						control: { type: 'toggle', key: 'queueMirror' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Dashboard',
				items: [
					{
						name: 'Calendar shows',
						control: {
							type: 'dropdown',
							key: 'heatmapMetric',
							options: { minutes: 'Minutes', words: 'Words', chunks: 'Chunks', quality: 'Quality (minutes times accuracy)' },
						},
					},
					{
						name: 'Calendar range',
						control: { type: 'dropdown', key: 'heatmapRangeMonths', options: { '3': '3 months', '6': '6 months', '12': '12 months' } },
					},
					{
						name: 'Forgive a missed day',
						desc: 'One missed day per rolling week does not break a streak. Only sessions saved from now on follow the streak thresholds above.',
						control: { type: 'toggle', key: 'streakFreeze' },
					},
					{
						name: 'Week starts on',
						control: { type: 'dropdown', key: 'weekStartsOn', options: { monday: 'Monday', sunday: 'Sunday' } },
					},
				],
			},
		];
	}
}
