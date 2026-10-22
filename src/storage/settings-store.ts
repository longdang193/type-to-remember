import { DEFAULT_SETTINGS, normaliseSettings, settingsFromData, toSettingsFile } from '../core/settings';
import type { PluginSettings } from '../core/settings';

/** Where settings live: Obsidian's `loadData` and `saveData`, or a fake in tests. */
export interface DataStore {
	load(): Promise<unknown>;
	save(data: unknown): Promise<void>;
}

export type SettingsListener = (settings: PluginSettings) => void;

/**
 * The one source of truth for settings. The settings tab and the practice bar both read and
 * write here. Changes apply immediately; saving is serialised and never blocks the caller.
 */
export class SettingsStore {
	private current: PluginSettings = DEFAULT_SETTINGS;
	private readonly listeners = new Set<SettingsListener>();
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private readonly data: DataStore) {}

	/** Read from disk, falling back to the defaults for missing or unreadable data. */
	async load(): Promise<void> {
		try {
			this.current = settingsFromData(await this.data.load());
		} catch {
			this.current = DEFAULT_SETTINGS;
		}
		this.notify();
	}

	get(): PluginSettings {
		return this.current;
	}

	/** Apply a change now, notify listeners, and resolve once it has been saved. */
	update(patch: Partial<PluginSettings>): Promise<void> {
		this.current = normaliseSettings({ ...this.current, ...patch });
		this.notify();
		const snapshot = this.current;
		const run = this.queue.then(() => this.data.save(toSettingsFile(snapshot)));
		this.queue = run.catch(() => undefined);
		return run;
	}

	subscribe(listener: SettingsListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		for (const listener of this.listeners) listener(this.current);
	}
}
