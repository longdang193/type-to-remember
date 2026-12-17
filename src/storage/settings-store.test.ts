import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION } from '../core/settings';
import { SettingsStore } from './settings-store';
import type { DataStore } from './settings-store';

class FakeData implements DataStore {
	saved: unknown[] = [];
	constructor(public stored: unknown = null) {}
	load(): Promise<unknown> {
		return Promise.resolve(this.stored);
	}
	save(data: unknown): Promise<void> {
		this.saved.push(data);
		this.stored = data;
		return Promise.resolve();
	}
}

describe('SettingsStore', () => {
	it('starts with the defaults and loads nothing as defaults', async () => {
		const store = new SettingsStore(new FakeData());
		expect(store.get()).toEqual(DEFAULT_SETTINGS);
		await store.load();
		expect(store.get()).toEqual(DEFAULT_SETTINGS);
	});

	it('loads saved settings', async () => {
		const store = new SettingsStore(new FakeData({ schemaVersion: 1, settings: { preset: 'time-30' } }));
		await store.load();
		expect(store.get().preset).toBe('time-30');
	});

	it('normalises legacy under and below inputPosition preferences to inline without prompting while preserving other settings', async () => {
		for (const legacy of ['under', 'below'] as const) {
			const data = new FakeData({
				schemaVersion: 1,
				settings: {
					inputPosition: legacy,
					preset: 'words-50',
					typingStyle: 'lines',
					level: 3,
					lineLayout: 'words',
					minAccuracyPercent: 88,
				},
			});
			const store = new SettingsStore(data);
			await store.load();
			expect(store.get()).toMatchObject({
				inputPosition: 'inline',
				preset: 'words-50',
				typingStyle: 'lines',
				level: 3,
				lineLayout: 'words',
				minAccuracyPercent: 88,
			});
			expect(data.saved).toHaveLength(0);
			expect(store.get().inputPosition).toBe('inline');
		}
	});

	it('falls back to defaults when loading throws or the data is corrupt', async () => {
		const failing: DataStore = { load: () => Promise.reject(new Error('disk')), save: () => Promise.resolve() };
		const a = new SettingsStore(failing);
		await a.load();
		expect(a.get()).toEqual(DEFAULT_SETTINGS);
		const b = new SettingsStore(new FakeData('{ broken'));
		await b.load();
		expect(b.get()).toEqual(DEFAULT_SETTINGS);
	});

	it('applies an update at once, saves it, and keeps the file shape', async () => {
		const data = new FakeData();
		const store = new SettingsStore(data);
		const saved = store.update({ includeTables: true });
		expect(store.get().includeTables).toBe(true);
		await saved;
		expect(data.saved).toHaveLength(1);
		expect(data.stored).toEqual({
			schemaVersion: SETTINGS_SCHEMA_VERSION,
			settings: { ...DEFAULT_SETTINGS, includeTables: true },
		});
	});

	it('normalises an invalid update instead of storing it', async () => {
		const store = new SettingsStore(new FakeData());
		await store.update({ minAccuracyPercent: 5 });
		expect(store.get().minAccuracyPercent).toBe(50);
	});

	it('notifies subscribers, and stops after unsubscribe', async () => {
		const store = new SettingsStore(new FakeData());
		const listener = vi.fn();
		const off = store.subscribe(listener);
		await store.update({ preset: 'time-60' });
		expect(listener).toHaveBeenCalledTimes(1);
		expect(listener.mock.calls[0]?.[0]).toMatchObject({ preset: 'time-60' });
		off();
		await store.update({ preset: 'none' });
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('saves in order when updates overlap, ending on the last value', async () => {
		const data = new FakeData();
		const store = new SettingsStore(data);
		await Promise.all([store.update({ preset: 'time-15' }), store.update({ preset: 'time-30' }), store.update({ preset: 'words-25' })]);
		expect(data.saved).toHaveLength(3);
		expect((data.stored as { settings: { preset: string } }).settings.preset).toBe('words-25');
	});

	it('keeps working after a failed save', async () => {
		let fail = true;
		const store = new SettingsStore({
			load: () => Promise.resolve(null),
			save: () => (fail ? Promise.reject(new Error('disk full')) : Promise.resolve()),
		});
		await expect(store.update({ preset: 'time-15' })).rejects.toThrow('disk full');
		fail = false;
		await expect(store.update({ preset: 'time-30' })).resolves.toBeUndefined();
		expect(store.get().preset).toBe('time-30');
	});
});
