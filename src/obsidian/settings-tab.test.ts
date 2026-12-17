import { describe, expect, it, vi } from 'vitest';
import type { App, Plugin, SettingDefinitionItem } from 'obsidian';
import { SettingsStore } from '../storage/settings-store';
import type { DataStore } from '../storage/settings-store';
import { TypeToRememberSettingTab } from './settings-tab';

vi.mock('obsidian', () => ({
	PluginSettingTab: class {
		refreshDomState(): void {}
	},
}));

function flattenSettingItems(definitions: SettingDefinitionItem[]): Array<{
	name: string;
	desc?: string;
	key?: string;
	options?: Record<string, string>;
	disabled?: boolean | (() => boolean);
}> {
	const out: Array<{ name: string; desc?: string; key?: string; options?: Record<string, string>; disabled?: boolean | (() => boolean) }> = [];
	for (const item of definitions) {
		if ('items' in item && Array.isArray(item.items)) {
			out.push(...flattenSettingItems(item.items));
		} else if ('control' in item) {
			const control = item.control as { key?: string; options?: Record<string, string>; disabled?: boolean | (() => boolean) };
			out.push({
				name: item.name,
				desc: typeof item.desc === 'string' ? item.desc : undefined,
				key: control.key,
				options: control.options,
				disabled: control.disabled,
			});
		}
	}
	return out;
}

function makeStore(stored: unknown = null): SettingsStore {
	const data: DataStore = {
		load: () => Promise.resolve(stored),
		save: () => Promise.resolve(),
	};
	return new SettingsStore(data);
}

describe('TypeToRememberSettingTab', () => {
	it('removes the Line inputPosition setting and Under/Below options while keeping style and recall level settings', () => {
		const store = makeStore();
		const tab = new TypeToRememberSettingTab({} as App, {} as Plugin, store);
		const items = flattenSettingItems(tab.getSettingDefinitions());

		expect(items.find((item) => item.key === 'inputPosition')).toBeUndefined();
		expect(items.find((item) => item.name === 'Typing line position')).toBeUndefined();
		for (const item of items) {
			const optionValues = Object.values(item.options ?? {});
			expect(optionValues).not.toContain('Under the active line');
			expect(optionValues).not.toContain('Below all lines');
		}

		const styleItem = items.find((item) => item.key === 'typingStyle');
		expect(styleItem?.options).toEqual({ lines: 'Lines', words: 'Word box', race: 'Race' });

		const levelItem = items.find((item) => item.key === 'level');
		expect(levelItem?.options).toEqual({ '1': 'Copy', '2': 'Fade', '3': 'Hint' });

		expect(items.find((item) => item.key === 'lineLayout')).toBeDefined();
		expect(items.find((item) => item.key === 'maxLineChars')).toBeDefined();
		expect(items.find((item) => item.key === 'lineEndSpace')).toBeDefined();
	});

	it('normalises legacy saved Under/Below preferences when loaded into SettingsStore', async () => {
		const store = makeStore({
			schemaVersion: 1,
			settings: { inputPosition: 'below', typingStyle: 'race', level: 2, preset: 'time-60' },
		});
		await store.load();
		const tab = new TypeToRememberSettingTab({} as App, {} as Plugin, store);

		expect(store.get().inputPosition).toBe('inline');
		expect(tab.getControlValue('typingStyle')).toBe('race');
		expect(tab.getControlValue('level')).toBe(2);
		expect(tab.getControlValue('preset')).toBe('time-60');
	});

	it('retains Include preferences and disables them while Type Block is selected', async () => {
		const store = makeStore({ schemaVersion: 1, settings: { includeLists: true, typeHeadings: true } });
		await store.load();
		const tab = new TypeToRememberSettingTab({} as App, {} as Plugin, store);
		const getDisabled = (key: string): boolean => {
			const setting = flattenSettingItems(tab.getSettingDefinitions()).find((item) => item.key === key);
			return typeof setting?.disabled === 'function' ? setting.disabled() : setting?.disabled === true;
		};

		expect(getDisabled('includeLists')).toBe(false);
		expect(getDisabled('includeMath')).toBe(true);
		await tab.setControlValue('includeTypeBlocks', true);
		expect(getDisabled('includeLists')).toBe(true);
		expect(getDisabled('includeCodeBlocks')).toBe(true);
		expect(getDisabled('includeTypeBlocks')).toBe(false);
		expect(store.get()).toMatchObject({ includeTypeBlocks: true, includeLists: true, typeHeadings: true });
		await tab.setControlValue('includeTypeBlocks', false);
		expect(getDisabled('includeLists')).toBe(false);
		expect(store.get().includeLists).toBe(true);
	});
});
