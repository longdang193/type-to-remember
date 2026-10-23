import { Notice, getAllTags } from 'obsidian';
import type { App } from 'obsidian';
import { drawRandom } from '../core/random/draw';
import type { DrawResult } from '../core/random/draw';
import { buildPool, poolKey } from '../core/random/pool';
import type { Pool } from '../core/random/pool';
import { removeFromFilter, removeFromPresets, renameInFilter, renameInPresets } from '../core/random/presets';
import type { PoolNote, RandomOptions } from '../core/random/types';
import { noteHistory, scheduleWeight } from '../core/random/weights';
import type { SelectionSpec } from '../core/picker/selection';
import { toExtractOptions } from '../core/settings';
import type { PluginSettings } from '../core/settings';
import { count } from '../core/stats/format';
import type { ScheduleService } from './schedule-service';
import type { AliasLog } from '../storage/alias-log';
import type { RandomBagStore } from '../storage/random-bag-store';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import type { NoteChunks } from './note-chunks';
import type { NoteIndex } from './note-index';
import { optInReason } from '../core/optin';

/** Draws random practice from the notes you chose, and keeps saved presets pointing at moved folders. */
export class RandomService {
	constructor(
		private readonly app: App,
		private readonly noteChunks: NoteChunks,
		private readonly index: NoteIndex,
		private readonly history: SessionHistory,
		private readonly aliases: AliasLog,
		private readonly bags: RandomBagStore,
		private readonly settings: SettingsStore,
		private readonly now: () => number,
		private readonly rng: { next(): number },
		private readonly schedule: ScheduleService,
	) {}

	/** The options last used, from settings. */
	options(settings: PluginSettings = this.settings.get()): RandomOptions {
		return { filter: settings.randomFilter, mode: settings.randomMode, chunks: settings.randomChunks };
	}

	/** Every note in the vault as the pool sees it. Chunk counts are known for notes already read. */
	private poolNotes(): PoolNote[] {
		const { metadataCache, vault } = this.app;
		return vault.getMarkdownFiles().map((file) => {
			const cache = metadataCache.getFileCache(file);
			const tags = (cache ? (getAllTags(cache) ?? []) : []).map((tag) => tag.replace(/^#/, ''));
			const record = this.index.records.get(file.path);
			return {
				path: file.path,
				tags,
				optedIn: optInReason({ frontmatter: cache?.frontmatter ?? null, tags: cache ? (getAllTags(cache) ?? []) : [] }) !== null,
				words: record?.words ?? null,
				chunks: record?.chunks?.length ?? null,
			};
		});
	}

	pool(options: RandomOptions = this.options()): Pool {
		return buildPool(this.poolNotes(), options.filter, this.settings.get().minNoteWords);
	}

	/** Draw with the given options (the last used by default) and say why if nothing could be drawn. */
	async draw(options: RandomOptions = this.options()): Promise<DrawResult | null> {
		const settings = this.settings.get();
		const pool = this.pool(options);
		if (pool.notes.length === 0) {
			new Notice('No notes to draw from. Check your folders, tags and the opted-in setting.');
			return null;
		}
		const [sessions, resolve] = await Promise.all([this.history.loadAll(), this.aliases.resolver()]);
		const view = await this.schedule.view();
		const dueByPath = new Map(view.byNote.map((n) => [n.path, n.due]));
		const key = poolKey(options.filter);
		const extract = toExtractOptions(settings);
		const result = await drawRandom({
			mode: options.mode,
			chunks: options.chunks,
			paths: pool.notes.map((n) => n.path),
			seen: options.mode === 'bag' ? await this.bags.get(key) : [],
			minNoteWords: settings.minNoteWords,
			ctx: {
				history: noteHistory(sessions, resolve),
				nowMs: this.now(),
				rng: this.rng,
				// Weighted mode uses the schedule: weak and overdue notes come up more.
				weight: (path) => {
					const s = view.strength.get(path);
					return scheduleWeight(s && s.learned > 0 ? { strength: s.strength, dueChunks: dueByPath.get(path) ?? 0, totalChunks: s.total } : undefined);
				},
			},
			load: async (path) => {
				const file = this.app.vault.getFileByPath(path);
				return file ? await this.noteChunks.chunksFor(file, extract) : undefined;
			},
		});
		if (options.mode === 'bag') await this.bags.set(key, result.seen);
		if (result.spec.entries.length === 0) {
			new Notice('Nothing could be drawn: the notes in the pool are missing or too short.');
			return null;
		}
		if (result.short) new Notice(`Only ${count(result.spec.entries.reduce((n, e) => n + (e.chunkIds?.length ?? 0), 0), 'chunk')} were available.`);
		return result;
	}

	/** Draw and hand the selection over to start practising. */
	async surprise(start: (spec: SelectionSpec) => void, options?: RandomOptions): Promise<void> {
		try {
			const result = await this.draw(options);
			if (result) start(result.spec);
		} catch (error) {
			console.error('[type-to-remember] random draw failed', error);
			new Notice('Could not draw a random session.');
		}
	}

	// ---- keeping filters and presets pointing at the right folders ---------------------------

	handleRename(from: string, to: string): void {
		const s = this.settings.get();
		const filter = renameInFilter(s.randomFilter, from, to);
		const presets = renameInPresets(s.randomPresets, from, to);
		if (JSON.stringify(filter) !== JSON.stringify(s.randomFilter) || JSON.stringify(presets) !== JSON.stringify(s.randomPresets)) {
			this.settings.update({ randomFilter: filter, randomPresets: presets }).catch((error: unknown) => console.error('[type-to-remember] could not update presets', error));
		}
	}

	handleDelete(path: string): void {
		const s = this.settings.get();
		const filter = removeFromFilter(s.randomFilter, path);
		const presets = removeFromPresets(s.randomPresets, path);
		if (JSON.stringify(filter) !== JSON.stringify(s.randomFilter) || JSON.stringify(presets) !== JSON.stringify(s.randomPresets)) {
			this.settings.update({ randomFilter: filter, randomPresets: presets }).catch((error: unknown) => console.error('[type-to-remember] could not update presets', error));
		}
	}
}
