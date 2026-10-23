import { Notice, setIcon } from 'obsidian';
import type { App } from 'obsidian';
import { RANDOM_MODES, RANDOM_MODE_LABELS } from '../core/random/types';
import type { PoolFilter, RandomMode, RandomOptions } from '../core/random/types';
import { count, formatMinutes } from '../core/stats/format';
import type { NoteIndex } from '../obsidian/note-index';
import type { RandomService } from '../obsidian/random-service';
import type { SettingsStore } from '../storage/settings-store';
import { labelBy } from './a11y';
import { FolderModal, TagModal } from './pick-modals';

/** Typing speed used only to estimate how long the pool would take. */
const ESTIMATE_WPM = 40;
const COUNT_CHOICES = [0, 3, 5, 10];

export interface RandomServices {
	app: App;
	random: RandomService;
	index: NoteIndex;
	settings: SettingsStore;
	/** Draw with the current options and start practising. */
	surprise(): void;
}

/** The "Random" section of the home page: where to draw from, how to pick, how much, and presets. */
export class RandomSection {
	private readonly disposers: (() => void)[] = [];
	private built = false;
	private body: HTMLElement | null = null;
	private timer: number | null = null;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: RandomServices,
	) {}

	show(): void {
		if (!this.built) {
			this.built = true;
			this.body = this.host.createDiv({ cls: 'ttr-random' });
			const { index, settings } = this.services;
			this.disposers.push(
				settings.subscribe(() => this.schedule()),
				index.onStructure(() => this.schedule()),
				index.onData(() => this.schedule()),
			);
		}
		this.services.index.start();
		this.render();
	}

	destroy(): void {
		for (const dispose of this.disposers) dispose();
		this.disposers.length = 0;
		if (this.timer !== null) window.clearTimeout(this.timer);
	}

	private schedule(): void {
		if (this.timer !== null || !this.built) return;
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.render();
		}, 120);
	}

	private save(patch: Parameters<SettingsStore['update']>[0]): void {
		this.services.settings.update(patch).catch((error: unknown) => console.error('[type-to-remember] could not save settings', error));
	}

	private setFilter(patch: Partial<PoolFilter>): void {
		this.save({ randomFilter: { ...this.services.settings.get().randomFilter, ...patch } });
	}

	// ---- rendering ---------------------------------------------------------------------------

	private render(): void {
		const body = this.body;
		if (!body) return;
		body.empty();
		const settings = this.services.settings.get();
		const options = this.services.random.options(settings);

		this.renderPresets(body, settings.randomPresets, options);
		const { filter } = options;
		this.renderList(body, 'Include folders', 'Anywhere in the vault', filter.includeFolders, (list) => this.setFilter({ includeFolders: list }), () =>
			new FolderModal(this.services.app, (path) => this.setFilter({ includeFolders: add(filter.includeFolders, path) })).open(),
		);
		this.renderList(body, 'Exclude folders', 'None', filter.excludeFolders, (list) => this.setFilter({ excludeFolders: list }), () =>
			new FolderModal(this.services.app, (path) => this.setFilter({ excludeFolders: add(filter.excludeFolders, path) })).open(),
		);
		this.renderList(body, 'Include tags', 'Any tag', filter.includeTags, (list) => this.setFilter({ includeTags: list }), () =>
			new TagModal(this.services.app, (tag) => this.setFilter({ includeTags: add(filter.includeTags, tag) })).open(),
		);
		this.renderList(body, 'Exclude tags', 'None', filter.excludeTags, (list) => this.setFilter({ excludeTags: list }), () =>
			new TagModal(this.services.app, (tag) => this.setFilter({ excludeTags: add(filter.excludeTags, tag) })).open(),
		);

		const toggles = body.createDiv({ cls: 'ttr-random-toggles' });
		this.renderToggle(toggles, 'Include subfolders', filter.subfolders, (on) => this.setFilter({ subfolders: on }));
		this.renderToggle(toggles, 'Only opted-in notes', filter.onlyOptedIn, (on) => this.setFilter({ onlyOptedIn: on }));

		this.renderChoice(body, 'How to pick', RANDOM_MODES.map((m) => ({ text: RANDOM_MODE_LABELS[m], active: options.mode === m, onClick: () => this.save({ randomMode: m satisfies RandomMode }) })));
		this.renderCount(body, options);
		this.renderPool(body, options);
	}

	private renderPresets(body: HTMLElement, presets: readonly { id: string; name: string; options: RandomOptions }[], current: RandomOptions): void {
		const row = body.createDiv({ cls: 'ttr-random-presets' });
		const name = row.createSpan({ cls: 'ttr-chip-label', text: 'Presets' });
		const controls = row.createDiv({ cls: 'ttr-random-controls' });
		const select = controls.createEl('select', { cls: 'dropdown' });
		labelBy(select, name);
		select.createEl('option', { text: presets.length === 0 ? 'No saved presets' : 'Choose a preset', attr: { value: '' } });
		for (const preset of presets) select.createEl('option', { text: preset.name, attr: { value: preset.id } });
		select.addEventListener('change', () => {
			const preset = presets.find((p) => p.id === select.value);
			if (preset) this.save({ randomFilter: preset.options.filter, randomMode: preset.options.mode, randomChunks: preset.options.chunks });
		});

		const input = controls.createEl('input', { attr: { type: 'text', placeholder: 'Name for a new preset', spellcheck: 'false' } });
		const saveBtn = controls.createEl('button', { text: 'Save preset' });
		saveBtn.addEventListener('click', () => {
			const text = input.value.trim();
			if (text === '') {
				new Notice('Type a name for the preset first.');
				return;
			}
			const existing = presets.find((p) => p.name.toLowerCase() === text.toLowerCase());
			const next = { id: existing?.id ?? crypto.randomUUID(), name: existing?.name ?? text, options: current };
			this.save({ randomPresets: [...presets.filter((p) => p.id !== next.id), next] });
		});
		const del = controls.createEl('button', { text: 'Delete preset' });
		del.addEventListener('click', () => {
			const chosen = select.value;
			if (chosen) this.save({ randomPresets: presets.filter((p) => p.id !== chosen) });
		});
	}

	private renderList(body: HTMLElement, label: string, empty: string, items: readonly string[], change: (list: string[]) => void, addNew: () => void): void {
		const row = body.createDiv({ cls: 'ttr-chip-row' });
		const name = row.createSpan({ cls: 'ttr-chip-label', text: label });
		const group = row.createDiv({ cls: 'ttr-chips', attr: { role: 'group' } });
		labelBy(group, name);
		if (items.length === 0) group.createSpan({ cls: 'ttr-hint', text: empty });
		for (const item of items) {
			const chip = group.createEl('button', { cls: 'ttr-chip', attr: { title: `Remove ${item}` } });
			chip.createSpan({ text: item });
			setIcon(chip.createSpan({ cls: 'ttr-chip-x' }), 'x');
			chip.addEventListener('click', () => change(items.filter((i) => i !== item)));
		}
		const plus = group.createEl('button', { cls: 'ttr-chip', text: 'Add' });
		plus.addEventListener('click', addNew);
	}

	private renderToggle(host: HTMLElement, label: string, value: boolean, change: (on: boolean) => void): void {
		const wrap = host.createEl('label', { cls: 'ttr-toggle' });
		const box = wrap.createEl('input', { attr: { type: 'checkbox' } });
		box.checked = value;
		wrap.createSpan({ text: label });
		box.addEventListener('change', () => change(box.checked));
	}

	private renderChoice(body: HTMLElement, label: string, chips: { text: string; active: boolean; onClick: () => void }[]): void {
		const row = body.createDiv({ cls: 'ttr-chip-row' });
		const name = row.createSpan({ cls: 'ttr-chip-label', text: label });
		const group = row.createDiv({ cls: 'ttr-chips', attr: { role: 'group' } });
		labelBy(group, name);
		for (const chip of chips) {
			const button = group.createEl('button', { cls: chip.active ? 'ttr-chip is-active' : 'ttr-chip', text: chip.text, attr: { 'aria-pressed': String(chip.active) } });
			button.addEventListener('click', chip.onClick);
		}
	}

	private renderCount(body: HTMLElement, options: RandomOptions): void {
		const custom = !COUNT_CHOICES.includes(options.chunks);
		const choices = custom ? [...COUNT_CHOICES, options.chunks] : COUNT_CHOICES;
		this.renderChoice(body, 'How much', [
			...choices.map((n) => ({
				text: n === 0 ? 'One note' : `${n} chunks`,
				active: options.chunks === n,
				onClick: () => this.save({ randomChunks: n }),
			})),
		]);
	}

	private renderPool(body: HTMLElement, options: RandomOptions): void {
		const pool = this.services.random.pool(options);
		const box = body.createDiv({ cls: 'ttr-random-pool' });
		const parts = [count(pool.notes.length, 'note')];
		if (pool.chunks > 0) parts.push(`about ${count(pool.chunks, 'chunk')}`, `about ${formatMinutes(pool.words / ESTIMATE_WPM)} to type`);
		box.createDiv({ cls: 'ttr-random-size', text: parts.join(' · ') });
		const notes: string[] = [];
		if (pool.unscanned > 0) notes.push(`${count(pool.unscanned, 'note')} not read yet, so not counted in the sizes`);
		if (pool.tooShort > 0) notes.push(`${count(pool.tooShort, 'note')} left out as too short`);
		if (notes.length > 0) box.createDiv({ cls: 'ttr-hint', text: notes.join('. ') });
		if (pool.notes.length === 0) {
			box.createDiv({ cls: 'ttr-message', text: 'Nothing matches. Widen the folders or tags, or turn off "Only opted-in notes".' });
		}
		const go = body.createEl('button', { cls: 'mod-cta ttr-random-go', text: 'Surprise me' });
		go.disabled = pool.notes.length === 0;
		go.addEventListener('click', () => this.services.surprise());
	}
}

function add(list: readonly string[], value: string): string[] {
	return list.includes(value) ? [...list] : [...list, value];
}
