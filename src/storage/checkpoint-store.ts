import { checkpointConfigKey, fingerprintMarkdown, isAttemptCheckpoint } from '../core/checkpoint';
import type { AttemptCheckpoint, CheckpointConfig, FrozenCheckpointSummary } from '../core/checkpoint';
import { hashText } from '../core/chunk/hash';
import type { FileAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';

export type CheckpointLoadResult =
	| { status: 'missing'; checkpoint: null; recovered: false }
	| { status: 'compatible'; checkpoint: AttemptCheckpoint; recovered: boolean }
	| { status: 'corrupt'; checkpoint: null; recovered: boolean }
	| {
			status: 'incompatible';
			checkpoint: null;
			recovered: boolean;
			attemptId?: string;
			frozenSummary?: FrozenCheckpointSummary;
	  };

interface StoreState {
	chain: Promise<unknown>;
	finalized: Set<string>;
}

const storeStates = new WeakMap<FileAdapter, Map<string, StoreState>>();

function getStoreState(adapter: FileAdapter, scope: string): StoreState {
	let scopes = storeStates.get(adapter);
	if (!scopes) {
		scopes = new Map();
		storeStates.set(adapter, scopes);
	}
	let state = scopes.get(scope);
	if (!state) {
		state = { chain: Promise.resolve(), finalized: new Set() };
		scopes.set(scope, state);
	}
	return state;
}

/** Device-local, one-file-per-note checkpoint storage. A store instance is the note's sole writer. */
export class CheckpointStore {
	private readonly state: StoreState;

	constructor(
		private readonly adapter: FileAdapter,
		private readonly baseDir: string,
		private readonly deviceId: string,
	) {
		this.state = getStoreState(adapter, `${baseDir}\u0000${deviceId}`);
	}

	private get dir(): string { return `${this.baseDir}/checkpoints`; }

	private path(notePath: string): string {
		return `${this.dir}/${hashText(notePath)}.${this.deviceId}.json`;
	}

	load(notePath: string, markdown: string, config: CheckpointConfig): Promise<CheckpointLoadResult> {
		return this.enqueue(async () => {
			const path = this.path(notePath);
			const { value, recovered } = await readJsonSafely(this.adapter, path);
			if (value === null) {
				const exists = await this.adapter.exists(path) || await this.adapter.exists(`${path}.tmp`) || await this.adapter.exists(`${path}.bak`);
				return exists
					? { status: 'corrupt', checkpoint: null, recovered }
					: { status: 'missing', checkpoint: null, recovered: false };
			}
			if (!isAttemptCheckpoint(value)) return { status: 'incompatible', checkpoint: null, recovered };
			if (value.notePath !== notePath || value.markdownFingerprint !== fingerprintMarkdown(markdown) ||
				value.configKey !== checkpointConfigKey(config)) {
				return {
					status: 'incompatible',
					checkpoint: null,
					recovered,
					attemptId: value.attemptId,
					...(value.frozenSummary ? { frozenSummary: value.frozenSummary } : {}),
				};
			}
			return { status: 'compatible', checkpoint: value, recovered };
		});
	}

	/** Save monotonically; old snapshots and finalized-attempt writes cannot replace newer state. */
	save(checkpoint: AttemptCheckpoint): Promise<void> {
		if (!isAttemptCheckpoint(checkpoint)) return Promise.reject(new Error('Invalid attempt checkpoint'));
		const path = this.path(checkpoint.notePath);
		const attemptKey = this.attemptKey(path, checkpoint.attemptId);
		return this.enqueue(async () => {
			if (this.state.finalized.has(attemptKey)) return;
			if (!(await this.adapter.exists(this.dir))) await this.adapter.mkdir(this.dir);
			const { value } = await readJsonSafely(this.adapter, path);
			if (isAttemptCheckpoint(value)) {
				if (value.attemptId !== checkpoint.attemptId) throw new Error('A different attempt already owns this note checkpoint');
				if (value.frozenSummary && !checkpoint.frozenSummary) return;
				if (value.frozenSummary && checkpoint.frozenSummary &&
					JSON.stringify(value.frozenSummary) !== JSON.stringify(checkpoint.frozenSummary)) {
					throw new Error('The checkpoint summary identity is already frozen');
				}
				if (checkpoint.updatedAt < value.updatedAt) return;
			}
			await writeJsonSafely(this.adapter, path, checkpoint);
		});
	}

	/** Remove a checkpoint only when it still belongs to the finalized attempt. */
	clear(notePath: string, attemptId: string): Promise<void> {
		const path = this.path(notePath);
		this.state.finalized.add(this.attemptKey(path, attemptId));
		return this.enqueue(async () => {
			const { value } = await readJsonSafely(this.adapter, path);
			if (!isAttemptCheckpoint(value) || value.notePath !== notePath || value.attemptId !== attemptId) return;
			await this.removeAll(path);
		});
	}

	/**
	 * Explicitly discard a non-finalized checkpoint after user confirmation. Verifies the expected
	 * attempt ID when present, never deletes a checkpoint with a pending frozen summary, and fences
	 * stale writes for that attempt.
	 */
	discard(notePath: string, expectedAttemptId?: string): Promise<void> {
		const path = this.path(notePath);
		return this.enqueue(async () => {
			const { value } = await readJsonSafely(this.adapter, path);
			if (value === null) {
				await this.removeAll(path);
				return;
			}
			if (isAttemptCheckpoint(value)) {
				if (!expectedAttemptId || value.attemptId !== expectedAttemptId) {
					throw new Error('A different attempt already owns this note checkpoint');
				}
				if (value.frozenSummary) {
					throw new Error('Cannot discard a checkpoint with a pending final summary');
				}
				this.state.finalized.add(this.attemptKey(path, expectedAttemptId));
			} else if (expectedAttemptId !== undefined) {
				throw new Error('A different attempt already owns this note checkpoint');
			}
			await this.removeAll(path);
		});
	}

	private async removeAll(path: string): Promise<void> {
		for (const candidate of [path, `${path}.tmp`, `${path}.bak`, `${path}.corrupt`]) {
			if (await this.adapter.exists(candidate)) await this.adapter.remove(candidate);
		}
	}

	private attemptKey(path: string, attemptId: string): string { return `${path}\u0000${attemptId}`; }

	private enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const run = this.state.chain.then(operation);
		this.state.chain = run.catch(() => undefined);
		return run;
	}
}

export interface CheckpointTimerHost {
	schedule(callback: () => void, delay: number): unknown;
	cancel(timer: unknown): void;
}

const windowTimerHost: CheckpointTimerHost = {
	schedule: (callback, delay) => window.setTimeout(callback, delay),
	cancel: (timer) => window.clearTimeout(timer as number),
};

/** Coalesces rapid updates while guaranteeing a save no later than maxSaveIntervalMs after first dirtied. */
export class CheckpointWriter {
	private latest: AttemptCheckpoint | null = null;
	private latestFactory: (() => AttemptCheckpoint | null) | null = null;
	/** In-memory order; multiple snapshots can share the same persisted timestamp. */
	private generation = 0;
	private coalesceTimer: unknown = null;
	private maxTimer: unknown = null;
	private chain: Promise<unknown> = Promise.resolve();
	private closed = false;

	constructor(
		private readonly store: CheckpointStore,
		private readonly maxSaveIntervalMs = 1000,
		private readonly coalesceMs = 100,
		private readonly timers: CheckpointTimerHost = windowTimerHost,
		private readonly onError?: (error: unknown) => void,
	) {
		if (!Number.isFinite(maxSaveIntervalMs) || maxSaveIntervalMs <= 0 || !Number.isFinite(coalesceMs) || coalesceMs < 0) {
			throw new RangeError('Checkpoint writer intervals must be positive');
		}
	}

	update(checkpoint: AttemptCheckpoint, boundary = false): void {
		if (this.closed) throw new Error('Checkpoint writer is closed');
		this.latest = structuredClone(checkpoint);
		this.latestFactory = null;
		this.generation++;
		this.schedule(boundary);
	}

	/** Defer a potentially large snapshot and clone until the next bounded flush. */
	updateFrom(factory: () => AttemptCheckpoint | null, boundary = false): void {
		if (this.closed) throw new Error('Checkpoint writer is closed');
		this.latest = null;
		this.latestFactory = factory;
		this.generation++;
		this.schedule(boundary);
	}

	private schedule(boundary: boolean): void {
		if (this.maxTimer === null) this.maxTimer = this.timers.schedule(() => { void this.runScheduledFlush(); }, this.maxSaveIntervalMs);
		if (boundary) {
			if (this.coalesceTimer !== null) this.timers.cancel(this.coalesceTimer);
			this.coalesceTimer = this.timers.schedule(() => { void this.runScheduledFlush(); }, this.coalesceMs);
		}
	}

	private async runScheduledFlush(): Promise<void> {
		try {
			await this.flush();
		} catch (error: unknown) {
			if (this.onError) this.onError(error);
			else console.error('[type-to-remember] could not save checkpoint', error);
		}
	}

	flush(): Promise<void> {
		if (this.coalesceTimer !== null) this.timers.cancel(this.coalesceTimer);
		if (this.maxTimer !== null) this.timers.cancel(this.maxTimer);
		this.coalesceTimer = null;
		this.maxTimer = null;
		const generation = this.generation;
		let snapshot = this.latest;
		try {
			if (this.latestFactory) {
				const produced = this.latestFactory();
				snapshot = produced ? structuredClone(produced) : null;
			}
		} catch (error: unknown) {
			return Promise.reject(error instanceof Error ? error : new Error(String(error)));
		}
		this.latest = null;
		this.latestFactory = null;
		if (!snapshot) return this.chain.then(() => undefined);
		const run = this.chain.then(() => this.store.save(snapshot)).catch((error: unknown) => {
			// Keep the failed state dirty for the next explicit update or lifecycle flush.
			// A newer update wins even when its own flush already cleared the pending slot.
			if (generation === this.generation) this.latest = snapshot;
			throw error;
		});
		this.chain = run.catch(() => undefined);
		return run;
	}

	async close(flush = true): Promise<void> {
		this.closed = true;
		if (flush) await this.flush();
		else {
			this.generation++;
			if (this.coalesceTimer !== null) this.timers.cancel(this.coalesceTimer);
			if (this.maxTimer !== null) this.timers.cancel(this.maxTimer);
			this.coalesceTimer = null;
			this.maxTimer = null;
			this.latest = null;
			this.latestFactory = null;
			await this.chain.then(() => undefined, () => undefined);
		}
	}
}
