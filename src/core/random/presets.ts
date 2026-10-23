import { renamedPath } from '../picker/rename';
import { DEFAULT_FILTER, DEFAULT_RANDOM_OPTIONS, MAX_RANDOM_CHUNKS, RANDOM_MODES } from './types';
import type { PoolFilter, RandomOptions, RandomPreset } from './types';

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter((v) => v !== ''))] : [];

export function normaliseFilter(value: unknown): PoolFilter {
	const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	return {
		includeFolders: strings(v.includeFolders),
		excludeFolders: strings(v.excludeFolders),
		subfolders: typeof v.subfolders === 'boolean' ? v.subfolders : DEFAULT_FILTER.subfolders,
		includeTags: strings(v.includeTags).map((t) => t.replace(/^#/, '')),
		excludeTags: strings(v.excludeTags).map((t) => t.replace(/^#/, '')),
		onlyOptedIn: typeof v.onlyOptedIn === 'boolean' ? v.onlyOptedIn : DEFAULT_FILTER.onlyOptedIn,
	};
}

export function normaliseChunks(value: unknown, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(MAX_RANDOM_CHUNKS, Math.max(0, Math.round(value)));
}

export function normaliseOptions(value: unknown): RandomOptions {
	const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	return {
		filter: normaliseFilter(v.filter),
		mode: RANDOM_MODES.find((m) => m === v.mode) ?? DEFAULT_RANDOM_OPTIONS.mode,
		chunks: normaliseChunks(v.chunks, DEFAULT_RANDOM_OPTIONS.chunks),
	};
}

export function normalisePresets(value: unknown): RandomPreset[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const out: RandomPreset[] = [];
	for (const item of value) {
		if (typeof item !== 'object' || item === null) continue;
		const p = item as Record<string, unknown>;
		const name = typeof p.name === 'string' ? p.name.trim() : '';
		const id = typeof p.id === 'string' && p.id !== '' ? p.id : '';
		if (name === '' || id === '' || seen.has(id)) continue;
		seen.add(id);
		out.push({ id, name, options: normaliseOptions(p.options) });
	}
	return out;
}

const mapFolders = (list: readonly string[], change: (path: string) => string | null): string[] =>
	list.map(change).filter((p): p is string => p !== null);

function withFolders(filter: PoolFilter, change: (path: string) => string | null): PoolFilter {
	return { ...filter, includeFolders: mapFolders(filter.includeFolders, change), excludeFolders: mapFolders(filter.excludeFolders, change) };
}

/** After a folder or note is renamed, point filters at its new path. */
export function renameInFilter(filter: PoolFilter, from: string, to: string): PoolFilter {
	return withFolders(filter, (path) => renamedPath(path, from, to) ?? path);
}

/** After a folder is deleted, drop it from the filter. */
export function removeFromFilter(filter: PoolFilter, removed: string): PoolFilter {
	return withFolders(filter, (path) => (renamedPath(path, removed, removed) === null ? path : null));
}

export function renameInPresets(presets: readonly RandomPreset[], from: string, to: string): RandomPreset[] {
	return presets.map((p) => ({ ...p, options: { ...p.options, filter: renameInFilter(p.options.filter, from, to) } }));
}

export function removeFromPresets(presets: readonly RandomPreset[], removed: string): RandomPreset[] {
	return presets.map((p) => ({ ...p, options: { ...p.options, filter: removeFromFilter(p.options.filter, removed) } }));
}
