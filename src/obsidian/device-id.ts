import type { App } from 'obsidian';

const KEY = 'type-to-remember-device-id';

/**
 * A short id for this device, kept in local storage (never in synced plugin data) so each device
 * writes its own session files.
 */
export function getDeviceId(app: App): string {
	const stored: unknown = app.loadLocalStorage(KEY);
	if (typeof stored === 'string' && /^[\w-]+$/.test(stored)) return stored;
	const id = crypto.randomUUID().slice(0, 8);
	app.saveLocalStorage(KEY, id);
	return id;
}
