import { labelBy } from './a11y';
import { setIcon } from 'obsidian';
import { LEVEL_LABELS, LINE_LEVELS, PRESET_IDS, STYLE_LABELS, TYPING_STYLES, presetLabel } from '../core/settings';
import type { InputPosition, PluginSettings } from '../core/settings';

type BooleanKey = {
	[K in keyof PluginSettings]: PluginSettings[K] extends boolean ? K : never;
}[keyof PluginSettings];

const INCLUDE_TOGGLES: { key: BooleanKey; label: string }[] = [
	{ key: 'typeHeadings', label: 'Headings' },
	{ key: 'includeLists', label: 'Lists' },
	{ key: 'includeQuotes', label: 'Quotes' },
	{ key: 'includeTables', label: 'Tables' },
	{ key: 'includeCallouts', label: 'Callouts' },
	{ key: 'includeCodeBlocks', label: 'Code' },
];

const MATCH_TOGGLES: { key: BooleanKey; label: string }[] = [
	{ key: 'caseSensitive', label: 'Case sensitive' },
	{ key: 'punctuationStrict', label: 'Strict punctuation' },
	{ key: 'allowBackspace', label: 'Allow backspace' },
	{ key: 'stopOnError', label: 'Stop on error' },
];

/** Whether a matching option does anything in a style: "stop on error" is a line-style rule, and Race always allows backspace. */
function matchOptionApplies(key: BooleanKey, style: PluginSettings['typingStyle']): boolean {
	if (key === 'stopOnError') return style === 'lines';
	if (key === 'allowBackspace') return style !== 'race';
	return true;
}

export interface SessionBarHandlers {
	onChange(patch: Partial<PluginSettings>): void;
}

/**
 * The pre-session bar: length presets and content toggles, collapsible, with a gear for the
 * matching options. It edits the shared settings, so it always agrees with the settings tab.
 */
export class SessionBar {
	private collapsed = false;
	private matchingOpen = false;
	private settings: PluginSettings | null = null;
	private enabled = true;

	constructor(
		private readonly host: HTMLElement,
		private readonly handlers: SessionBarHandlers,
	) {}

	/** Show the current settings. Controls are disabled while a session is being typed. */
	update(settings: PluginSettings, enabled: boolean): void {
		this.settings = settings;
		this.enabled = enabled;
		this.render();
	}

	collapse(): void {
		if (this.collapsed) return;
		this.collapsed = true;
		this.render();
	}

	/** Open the bar again, for a fresh session or the results screen. */
	expand(): void {
		if (!this.collapsed) return;
		this.collapsed = false;
		this.render();
	}

	private render(): void {
		const settings = this.settings;
		this.host.empty();
		if (!settings) return;
		const bar = this.host.createDiv({ cls: this.collapsed ? 'ttr-bar is-collapsed' : 'ttr-bar' });

		const head = bar.createDiv({ cls: 'ttr-bar-head' });
		const toggle = head.createEl('button', {
			cls: 'clickable-icon ttr-bar-toggle',
			attr: { 'aria-label': this.collapsed ? 'Show options' : 'Hide options', 'aria-expanded': String(!this.collapsed) },
		});
		setIcon(toggle, this.collapsed ? 'chevron-right' : 'chevron-down');
		toggle.addEventListener('click', () => {
			this.collapsed = !this.collapsed;
			this.render();
		});
		head.createSpan({ cls: 'ttr-bar-title', text: this.collapsed ? `${presetLabel(settings.preset)} \u00b7 ${settings.typingStyle === 'lines' ? LEVEL_LABELS[settings.level] : STYLE_LABELS[settings.typingStyle]}` : 'Options' });

		const gear = head.createEl('button', {
			cls: 'clickable-icon ttr-bar-gear',
			attr: { 'aria-label': 'Matching options', 'aria-expanded': String(this.matchingOpen) },
		});
		setIcon(gear, 'settings');
		gear.addEventListener('click', () => {
			this.matchingOpen = !this.matchingOpen;
			this.render();
		});

		if (!this.collapsed) {
			this.renderChips(
				bar,
				'Length',
				PRESET_IDS.map((id) => ({
					label: presetLabel(id),
					active: settings.preset === id,
					onClick: () => this.handlers.onChange({ preset: id }),
				})),
			);
			this.renderChips(
				bar,
				'Style',
				TYPING_STYLES.map((style) => ({
					label: STYLE_LABELS[style],
					active: settings.typingStyle === style,
					onClick: () => this.handlers.onChange({ typingStyle: style }),
				})),
			);
			// Fade and Hint hide the line you are typing; they belong to the line style only.
			if (settings.typingStyle === 'lines') {
				this.renderChips(
					bar,
					'Level',
					LINE_LEVELS.map((level) => ({
						label: LEVEL_LABELS[level],
						active: settings.level === level,
						onClick: () => this.handlers.onChange({ level }),
					})),
				);
			}
			this.renderChips(
				bar,
				'Include',
				INCLUDE_TOGGLES.map(({ key, label }) => ({
					label,
					active: settings[key],
					onClick: () => this.handlers.onChange({ [key]: !settings[key] }),
				})),
			);
		}

		if (this.matchingOpen) {
			const panel = bar.createDiv({ cls: 'ttr-matching' });
			this.renderChips(
				panel,
				'Matching',
				MATCH_TOGGLES.filter(({ key }) => matchOptionApplies(key, settings.typingStyle)).map(({ key, label }) => ({
					label,
					active: settings[key],
					onClick: () => this.handlers.onChange({ [key]: !settings[key] }),
				})),
			);
			// Layout choices stay available while typing and do not restart the session. Only the options a style
			// actually uses are shown: the typing line position belongs to the line style alone.
			if (settings.typingStyle === 'lines') {
				const positions: readonly { label: string; value: InputPosition }[] = [
					{ label: 'Inline', value: 'inline' },
					{ label: 'Under line', value: 'under' },
					{ label: 'Below all', value: 'below' },
				];
				this.renderChips(
					panel,
					'Typing line',
					positions.map(({ label, value }) => ({
						label,
						active: settings.inputPosition === value,
						onClick: () => this.handlers.onChange({ inputPosition: value }),
					})),
					true,
				);
			}
			// Width applies to every style: the whole pane, or a narrow reading column (in the line style, also lines of a few words).
			this.renderChips(
				panel,
				'Width',
				[
					{ label: 'Fit window', value: 'fit' },
					{ label: 'Narrow', value: 'words' },
				].map(({ label, value }) => ({
					label,
					active: settings.lineLayout === value,
					onClick: () => this.handlers.onChange({ lineLayout: value as 'fit' | 'words' }),
				})),
				true,
			);
			this.renderChips(
				panel,
				'Spaces',
				[
					{ label: 'Dot', value: 'dot' },
					{ label: 'Plain', value: 'space' },
				].map(({ label, value }) => ({
					label,
					active: settings.spaceMarker === value,
					onClick: () => this.handlers.onChange({ spaceMarker: value as 'dot' | 'space' }),
				})),
				true,
			);
			panel.createDiv({ cls: 'ttr-hint', text: 'More options are in the plugin settings.' });
		}

		if (!this.enabled) bar.createDiv({ cls: 'ttr-hint ttr-bar-pause', text: 'Pause to change options.' });
	}

	private renderChips(
		parent: HTMLElement,
		label: string,
		chips: { label: string; active: boolean; onClick: () => void }[],
		alwaysEnabled = false,
	): void {
		const row = parent.createDiv({ cls: 'ttr-chip-row' });
		const name = row.createSpan({ cls: 'ttr-chip-label', text: label });
		const group = row.createDiv({ cls: 'ttr-chips', attr: { role: 'group' } });
		labelBy(group, name);
		for (const chip of chips) {
			const button = group.createEl('button', {
				cls: chip.active ? 'ttr-chip is-active' : 'ttr-chip',
				text: chip.label,
				attr: { 'aria-pressed': String(chip.active) },
			});
			button.disabled = !(this.enabled || alwaysEnabled);
			button.addEventListener('click', chip.onClick);
		}
	}
}
