import { TFile, TFolder } from 'obsidian';
import type { App, TAbstractFile } from 'obsidian';
import { totalWords } from '../core/chunk/chunk';
import { removeKeys, renamedPath } from '../core/picker/rename';
import { runSliced } from '../core/picker/slices';
import { makeRecord } from '../core/picker/tree';
import type { NoteRecord } from '../core/picker/types';
import type { ExtractOptions } from '../core/types';
import type { NoteChunks } from './note-chunks';
import { noteOptInReason } from './opt-in';

export interface RenameEvent {
	from: string;
	to: string;
	isFolder: boolean;
}

const SLICE_BUDGET_MS = 10;
const BATCH_SIZE = 8;

/**
 * The opted-in notes, found through the metadata cache and kept up to date from vault events. Chunks
 * load in the background in short slices, so a large vault never freezes the interface. Nothing is
 * read until the picker (or a session) asks, and nothing here ever writes to a note.
 */
export class NoteIndex {
	private readonly byPath = new Map<string, NoteRecord>();
	private queue: string[] = [];
	private readonly queued = new Set<string>();
	private pumping = false;
	private started = false;
	private dataDirty = false;
	private readonly structureListeners = new Set<() => void>();
	private readonly dataListeners = new Set<() => void>();
	private readonly renameListeners = new Set<(event: RenameEvent) => void>();

	constructor(
		private readonly app: App,
		private readonly noteChunks: NoteChunks,
		private readonly options: () => ExtractOptions,
	) {}

	get records(): ReadonlyMap<string, NoteRecord> {
		return this.byPath;
	}

	get total(): number {
		return this.byPath.size;
	}

	get loaded(): number {
		let n = 0;
		for (const record of this.byPath.values()) if (record.chunks) n++;
		return n;
	}

	get isStarted(): boolean {
		return this.started;
	}

	/** Begin indexing. Until this is called, vault events are ignored, so an unused picker costs nothing. */
	start(): void {
		if (this.started) return;
		this.started = true;
		this.scan();
	}

	stop(): void {
		this.started = false;
		this.queue = [];
		this.queued.clear();
	}

	onStructure(listener: () => void): () => void {
		this.structureListeners.add(listener);
		return () => this.structureListeners.delete(listener);
	}

	onData(listener: () => void): () => void {
		this.dataListeners.add(listener);
		return () => this.dataListeners.delete(listener);
	}

	onRename(listener: (event: RenameEvent) => void): () => void {
		this.renameListeners.add(listener);
		return () => this.renameListeners.delete(listener);
	}

	/** Rebuild the list from the metadata cache, keeping chunks already loaded for unchanged notes. */
	scan(): void {
		const seen = new Set<string>();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const reason = noteOptInReason(this.app, file);
			if (!reason) continue;
			seen.add(file.path);
			const existing = this.byPath.get(file.path);
			if (existing) existing.optIn = reason;
			else this.byPath.set(file.path, makeRecord(file.path, reason));
		}
		for (const path of [...this.byPath.keys()]) if (!seen.has(path)) this.byPath.delete(path);
		for (const record of this.byPath.values()) if (!record.chunks) this.enqueue(record.path);
		this.notifyStructure();
	}

	/** A note's metadata or content changed (also fires when Obsidian first indexes it). */
	handleChanged(file: TFile): void {
		if (!this.started || file.extension !== 'md') return;
		const reason = noteOptInReason(this.app, file);
		const existing = this.byPath.get(file.path);
		if (!reason) {
			if (existing) {
				this.byPath.delete(file.path);
				this.notifyStructure();
			}
			return;
		}
		if (!existing) {
			this.byPath.set(file.path, makeRecord(file.path, reason));
			this.enqueue(file.path);
			this.notifyStructure();
			return;
		}
		existing.optIn = reason;
		// Content may have changed: reload its chunks.
		existing.chunks = undefined;
		existing.words = undefined;
		this.enqueue(file.path);
		this.dataDirty = true;
		this.flushData();
	}

	handleDelete(file: TAbstractFile): void {
		if (!this.started) return;
		const removed = removeKeys(this.byPath, file.path);
		if (removed > 0) this.notifyStructure();
	}

	handleRename(file: TAbstractFile, oldPath: string): void {
		if (!this.started) return;
		if (file instanceof TFolder) {
			this.moveUnder(oldPath, file.path);
			this.emitRename({ from: oldPath, to: file.path, isFolder: true });
			this.notifyStructure();
			return;
		}
		if (!(file instanceof TFile) || file.extension !== 'md') return;
		const record = this.byPath.get(oldPath);
		if (record) {
			this.byPath.delete(oldPath);
			this.byPath.set(file.path, makeRecord(file.path, record.optIn));
			this.enqueue(file.path);
			this.emitRename({ from: oldPath, to: file.path, isFolder: false });
			this.notifyStructure();
		} else if (!this.byPath.has(file.path)) {
			// Not known under either name (for example, already moved by its folder's event).
			this.handleChanged(file);
		}
	}

	/** Extraction options changed, so every loaded chunk list is out of date. */
	resetChunks(): void {
		if (!this.started) return;
		for (const record of this.byPath.values()) {
			record.chunks = undefined;
			record.words = undefined;
			this.enqueue(record.path);
		}
		this.dataDirty = true;
		this.flushData();
	}

	/** Load these notes next, ahead of the rest of the queue (the ones on screen). */
	prioritise(paths: readonly string[]): void {
		const wanted = paths.filter((p) => {
			const record = this.byPath.get(p);
			return record !== undefined && !record.chunks;
		});
		if (wanted.length === 0) return;
		const first = new Set(wanted);
		this.queue = [...wanted, ...this.queue.filter((p) => !first.has(p))];
		for (const p of wanted) this.queued.add(p);
		void this.pump();
	}

	/** Load these notes now and wait for them (used when starting a session). */
	async ensureLoaded(paths: readonly string[]): Promise<void> {
		for (let i = 0; i < paths.length; i += BATCH_SIZE * 2) {
			await Promise.all(paths.slice(i, i + BATCH_SIZE * 2).map((p) => this.load(p)));
		}
		this.dataDirty = true;
		this.flushData();
	}

	private moveUnder(from: string, to: string): void {
		const moved: [string, NoteRecord][] = [];
		for (const [path, record] of this.byPath) {
			const next = renamedPath(path, from, to);
			if (next !== null) moved.push([path, makeRecord(next, record.optIn)]);
		}
		for (const [path] of moved) this.byPath.delete(path);
		for (const [, record] of moved) {
			this.byPath.set(record.path, record);
			this.enqueue(record.path);
		}
	}

	private enqueue(path: string): void {
		if (this.queued.has(path)) return;
		this.queued.add(path);
		this.queue.push(path);
		void this.pump();
	}

	private async load(path: string): Promise<void> {
		this.queued.delete(path);
		const record = this.byPath.get(path);
		if (!record || record.chunks) return;
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		try {
			const chunks = await this.noteChunks.chunksFor(file, this.options());
			// The note may have been renamed, removed or reset while it was being read.
			if (this.byPath.get(path) !== record || record.chunks) return;
			record.chunks = chunks;
			record.words = totalWords(chunks);
			this.dataDirty = true;
		} catch (error) {
			console.error('[type-to-remember] could not read note', path, error);
			record.chunks = [];
			record.words = 0;
			this.dataDirty = true;
		}
	}

	private async pump(): Promise<void> {
		if (this.pumping || !this.started) return;
		this.pumping = true;
		try {
			await runSliced(
				this.queue,
				async (batch) => {
					await Promise.all(batch.map((path) => this.load(path)));
				},
				{
					budgetMs: SLICE_BUDGET_MS,
					batchSize: BATCH_SIZE,
					now: () => performance.now(),
					yieldNow: () => new Promise<void>((resolve) => window.setTimeout(resolve, 0)),
					onSlice: () => this.flushData(),
					shouldStop: () => !this.started,
				},
			);
		} finally {
			this.pumping = false;
		}
		if (this.queue.length > 0 && this.started) void this.pump();
	}

	private flushData(): void {
		if (!this.dataDirty) return;
		this.dataDirty = false;
		for (const listener of this.dataListeners) listener();
	}

	private notifyStructure(): void {
		for (const listener of this.structureListeners) listener();
	}

	private emitRename(event: RenameEvent): void {
		for (const listener of this.renameListeners) listener(event);
	}

}
