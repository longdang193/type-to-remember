import { describe, expect, it } from 'vitest';
import { CHECKPOINT_PIPELINE_KEY, CHECKPOINT_SCHEMA_VERSION, checkpointConfigKey, fingerprintMarkdown, freezeCheckpointSummary } from '../core/checkpoint';
import type { AttemptCheckpoint, CheckpointConfig } from '../core/checkpoint';
import type { SessionSummary } from '../core/types';
import type { FileAdapter } from './adapter';
import { MemoryAdapter } from './adapter';
import { CheckpointStore, CheckpointWriter } from './checkpoint-store';
import type { CheckpointTimerHost } from './checkpoint-store';
import { SessionLog } from './session-log';

const BASE = 'config/plugins/type-to-remember';
const MARKDOWN = '# Note\npractice text';
const config: CheckpointConfig = {
	level: 1, preset: 'none', pipelineKey: CHECKPOINT_PIPELINE_KEY,
	extraction: { headings: true, lists: true, listMarkers: false, quotes: true, callouts: true, tables: false, math: false, codeBlocks: 'skip' },
	matching: { caseSensitive: false, punctuationStrict: false, backspace: true, stopOnError: false },
};

function checkpoint(updatedAt = '2026-10-31T23:59:30+01:00'): AttemptCheckpoint {
	return {
		schemaVersion: CHECKPOINT_SCHEMA_VERSION, notePath: 'Notes/n.md', markdownFingerprint: fingerprintMarkdown(MARKDOWN),
		config, configKey: checkpointConfigKey(config), attemptId: 'attempt-a',
		startedAt: '2026-10-31T23:59:00+01:00', updatedAt,
		position: { chunkIndex: 0, chunkId: 'chunk-a', characterOffset: 3 },
		characters: [{ chunkId: 'chunk-a', text: 'abcd', typed: 'abc', completed: false }],
		counters: { keystrokes: 3, correctKeystrokes: 3, incorrectKeystrokes: 0, correctCharacters: 3, completedChunks: 0, completedWords: 0 },
		keyTallies: [], weakWords: [],
		restartBaseline: {
			position: { chunkIndex: 0, chunkId: 'chunk-a', characterOffset: 0 }, activeSeconds: 0,
			counters: { keystrokes: 0, correctKeystrokes: 0, incorrectKeystrokes: 0, correctCharacters: 0, completedChunks: 0, completedWords: 0 },
			keyTallies: [], weakWords: [],
		},
		activeSeconds: 15,
	};
}

function summary(): SessionSummary {
	return {
		sessionId: 'attempt-a', startedAt: '2026-10-31T23:59:00+01:00', endedAt: '2026-11-01T00:01:00+01:00',
		dayKey: '2026-10-31', mode: 'line', level: 1, preset: 'none', activeSeconds: 60, chunks: [], netWpm: 10, rawWpm: 10,
		wpmKind: 'live', accuracy: 1, qualifies: false, source: 'note',
	};
}

class FakeTimerHost implements CheckpointTimerHost {
	private now = 0;
	private nextId = 0;
	private readonly jobs = new Map<number, { at: number; callback: () => void }>();

	schedule(callback: () => void, delay: number): unknown {
		const id = ++this.nextId;
		this.jobs.set(id, { at: this.now + delay, callback });
		return id;
	}

	cancel(timer: unknown): void { this.jobs.delete(timer as number); }

	advance(milliseconds: number): void {
		this.now += milliseconds;
		for (const [id, job] of [...this.jobs]) {
			if (job.at > this.now) continue;
			this.jobs.delete(id);
			job.callback();
		}
	}
}

describe('CheckpointStore', () => {
	it('stores one device-local checkpoint per note and restores only when raw content and config match', async () => {
		const adapter = new MemoryAdapter();
		const laptop = new CheckpointStore(adapter, BASE, 'laptop');
		await laptop.save(checkpoint());
		expect((await laptop.load('Notes/n.md', MARKDOWN, config)).status).toBe('compatible');
		expect(await laptop.load('Notes/n.md', `${MARKDOWN}\n`, config)).toMatchObject({ status: 'incompatible', checkpoint: null, attemptId: 'attempt-a' });
		expect(await laptop.load('Notes/n.md', MARKDOWN, { ...config, preset: 'time-60' })).toMatchObject({ status: 'incompatible', checkpoint: null, attemptId: 'attempt-a' });
		const phone = new CheckpointStore(adapter, BASE, 'phone');
		expect((await phone.load('Notes/n.md', MARKDOWN, config)).status).toBe('missing');
	});

	it('exposes frozenSummary on incompatible checkpoints and refuses discard of pending finalization', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, BASE, 'laptop');
		const frozenSummary = freezeCheckpointSummary(summary(), 'attempt-a');
		await store.save({ ...checkpoint(), frozenSummary });

		const loaded = await store.load('Notes/n.md', `${MARKDOWN}\nchanged`, config);
		expect(loaded).toMatchObject({ status: 'incompatible', attemptId: 'attempt-a', frozenSummary });

		await expect(store.discard('Notes/n.md', 'attempt-a')).rejects.toThrow('pending final summary');
		await store.clear('Notes/n.md', 'attempt-a');
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('missing');
	});

	it('discards an incompatible non-finalized checkpoint only for the expected attempt ID and fences stale saves', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, BASE, 'laptop');
		await store.save(checkpoint('2026-10-31T23:59:30+01:00'));

		await expect(store.discard('Notes/n.md', 'wrong-attempt')).rejects.toThrow('A different attempt already owns this note checkpoint');
		await expect(store.discard('Notes/n.md')).rejects.toThrow('A different attempt already owns this note checkpoint');
		await store.discard('Notes/n.md', 'attempt-a');
		await store.save(checkpoint('2026-10-31T23:59:45+01:00'));
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('missing');

		await store.save({ ...checkpoint(), attemptId: 'attempt-b' });
		expect((await store.load('Notes/n.md', MARKDOWN, config)).checkpoint?.attemptId).toBe('attempt-b');
	});

	it('reports scheduled flush errors via onError and drains in-flight writes on close(false)', async () => {
		const adapter = new MemoryAdapter();
		let releaseSave!: () => void;
		const saveBlocked = new Promise<void>((resolve) => { releaseSave = resolve; });
		let failWrites = false;
		const gatedAdapter: FileAdapter = {
			exists: (p) => adapter.exists(p),
			read: (p) => adapter.read(p),
			mkdir: (p) => adapter.mkdir(p),
			list: (p) => adapter.list(p),
			remove: (p) => adapter.remove(p),
			copy: (from, to) => adapter.copy(from, to),
			write: async (p, c) => {
				if (failWrites) throw new Error('disk full');
				await saveBlocked;
				await adapter.write(p, c);
			},
		};
		const store = new CheckpointStore(gatedAdapter, BASE, 'laptop');
		const timers = new FakeTimerHost();
		const errors: unknown[] = [];
		const writer = new CheckpointWriter(store, 1000, 100, timers, (err) => errors.push(err));
		writer.update(checkpoint('2026-10-31T23:59:31+01:00'), true);
		timers.advance(100);

		let closed = false;
		const closing = writer.close(false).then(() => { closed = true; });
		await Promise.resolve();
		expect(closed).toBe(false);
		releaseSave();
		await closing;
		expect(closed).toBe(true);

		failWrites = true;
		const writer2 = new CheckpointWriter(store, 1000, 100, timers, (err) => errors.push(err));
		writer2.update(checkpoint('2026-10-31T23:59:32+01:00'), true);
		timers.advance(100);
		for (let i = 0; i < 60 && errors.length === 0; i++) await Promise.resolve();
		expect(errors).toHaveLength(1);
		await writer2.close(false);
	});

	it('serializes competing store instances and rejects a second active note attempt', async () => {
		const adapter = new MemoryAdapter();
		const first = new CheckpointStore(adapter, BASE, 'laptop');
		const second = new CheckpointStore(adapter, BASE, 'laptop');
		await first.save(checkpoint());
		await expect(second.save({ ...checkpoint(), attemptId: 'attempt-b' })).rejects.toThrow('A different attempt already owns this note checkpoint');
	});

	it('falls back safely for corrupt checkpoint data', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, BASE, 'laptop');
		await store.save(checkpoint());
		const path = `${BASE}/checkpoints/${(await import('../core/chunk/hash')).hashText('Notes/n.md')}.laptop.json`;
		adapter.files.set(path, '{ broken');
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('corrupt');
		expect(adapter.files.has(`${path}.corrupt`)).toBe(true);
	});

	it('ignores stale snapshots and fences checkpoint saves racing successful cleanup', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, BASE, 'laptop');
		await store.save(checkpoint('2026-10-31T23:59:40+01:00'));
		await store.save(checkpoint('2026-10-31T23:59:20+01:00'));
		expect((await store.load('Notes/n.md', MARKDOWN, config)).checkpoint?.updatedAt).toBe('2026-10-31T23:59:40+01:00');
		const staleSave = store.save(checkpoint('2026-10-31T23:59:50+01:00'));
		const cleanup = store.clear('Notes/n.md', 'attempt-a');
		const staleAfterCleanup = store.save(checkpoint('2026-10-31T23:59:55+01:00'));
		await Promise.all([staleSave, cleanup, staleAfterCleanup]);
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('missing');
	});

	it('keeps the first frozen summary byte-for-byte stable for retries', async () => {
		const store = new CheckpointStore(new MemoryAdapter(), BASE, 'laptop');
		const frozenSummary = freezeCheckpointSummary(summary(), 'attempt-a');
		const finalCheckpoint = { ...checkpoint(), frozenSummary };
		await store.save(finalCheckpoint);
		await store.save({ ...finalCheckpoint, updatedAt: '2026-11-01T00:02:00+01:00' });
		await expect(store.save({
			...finalCheckpoint,
			updatedAt: '2026-11-01T00:03:00+01:00',
			frozenSummary: { ...frozenSummary, summary: { ...frozenSummary.summary, activeSeconds: 61 } },
		})).rejects.toThrow('summary identity is already frozen');
	});

	it('coalesces boundary writes and saves by the maximum interval', async () => {
		const adapter = new MemoryAdapter();
		const store = new CheckpointStore(adapter, BASE, 'laptop');
		const timers = new FakeTimerHost();
		const writer = new CheckpointWriter(store, 1000, 100, timers);
		writer.update(checkpoint('2026-10-31T23:59:31+01:00'), true);
		writer.update(checkpoint('2026-10-31T23:59:32+01:00'), true);
		timers.advance(99);
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('missing');
		timers.advance(1);
		await writer.flush();
		expect((await store.load('Notes/n.md', MARKDOWN, config)).checkpoint?.updatedAt).toBe('2026-10-31T23:59:32+01:00');
		writer.update(checkpoint('2026-10-31T23:59:33+01:00'));
		timers.advance(999);
		expect((await store.load('Notes/n.md', MARKDOWN, config)).checkpoint?.updatedAt).toBe('2026-10-31T23:59:32+01:00');
		timers.advance(1);
		await writer.flush();
		expect((await store.load('Notes/n.md', MARKDOWN, config)).checkpoint?.updatedAt).toBe('2026-10-31T23:59:33+01:00');
		await writer.close();
	});

	it('builds and clones deferred checkpoints only when the writer flushes', async () => {
		const store = new CheckpointStore(new MemoryAdapter(), BASE, 'laptop');
		const timers = new FakeTimerHost();
		const writer = new CheckpointWriter(store, 1000, 100, timers);
		let builds = 0;
		writer.updateFrom(() => {
			builds++;
			return checkpoint('2026-10-31T23:59:31+01:00');
		});
		expect(builds).toBe(0);
		await writer.flush();
		expect(builds).toBe(1);
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('compatible');
		await writer.close();
	});

	it('retains failed dirty state without a retry loop and retries the latest state on the next flush', async () => {
		const adapter = new MemoryAdapter();
		let failWrites = true;
		const flakyAdapter: FileAdapter = {
			exists: (path) => adapter.exists(path),
			read: (path) => adapter.read(path),
			mkdir: (path) => adapter.mkdir(path),
			list: (path) => adapter.list(path),
			remove: (path) => adapter.remove(path),
			copy: (from, to) => adapter.copy(from, to),
			write: async (path, contents) => {
				if (failWrites) throw new Error('disk full');
				await adapter.write(path, contents);
			},
		};
		const store = new CheckpointStore(flakyAdapter, BASE, 'retry');
		const timers = new FakeTimerHost();
		const errors: unknown[] = [];
		const writer = new CheckpointWriter(store, 1000, 100, timers, (error) => errors.push(error));
		writer.update(checkpoint('2026-10-31T23:59:31+01:00'), true);
		await expect(writer.flush()).rejects.toThrow('disk full');
		expect(errors).toHaveLength(0);
		timers.advance(5000);
		expect(errors).toHaveLength(0);

		failWrites = false;
		writer.update({ ...checkpoint('2026-10-31T23:59:32+01:00'), characters: [{ chunkId: 'chunk-a', text: 'abcd', typed: 'abcd', completed: true }] });
		await writer.flush();
		const saved = await store.load('Notes/n.md', MARKDOWN, config);
		expect(saved.status).toBe('compatible');
		if (saved.status === 'compatible') {
			expect(saved.checkpoint.updatedAt).toBe('2026-10-31T23:59:32+01:00');
			expect(saved.checkpoint.characters[0]?.typed).toBe('abcd');
		}
		await writer.close();
	});

	it('does not requeue an older failed save after a newer same-second flush', async () => {
		const store = new CheckpointStore(new MemoryAdapter(), BASE, 'laptop');
		const originalSave = store.save.bind(store);
		let rejectOld!: (reason: Error) => void;
		let wroteOld!: () => void;
		const oldWriteStarted = new Promise<void>((resolve) => { wroteOld = resolve; });
		const oldWrite = new Promise<void>((_resolve, reject) => { rejectOld = reject; });
		let writes = 0;
		store.save = (snapshot) => {
			writes++;
			if (writes !== 1) return originalSave(snapshot);
			wroteOld();
			return oldWrite;
		};
		const writer = new CheckpointWriter(store, 1000, 100, new FakeTimerHost());
		const older = checkpoint();
		writer.update(older);
		const failed = expect(writer.flush()).rejects.toThrow('first save failed');
		await oldWriteStarted;
		writer.update({
			...older,
			position: { ...older.position, characterOffset: 4 },
			characters: [{ chunkId: 'chunk-a', text: 'abcd', typed: 'abcd', completed: true }],
		});
		const newer = writer.flush();
		rejectOld(new Error('first save failed'));
		await failed;
		await newer;
		await writer.close();
		const saved = await store.load('Notes/n.md', MARKDOWN, config);
		expect(saved.checkpoint?.characters[0]?.typed).toBe('abcd');
		expect(writes).toBe(2);
	});

	it('keeps a failed deferred snapshot pending and reports it as a rejected flush', async () => {
		const store = new CheckpointStore(new MemoryAdapter(), BASE, 'laptop');
		const writer = new CheckpointWriter(store, 1000, 100, new FakeTimerHost());
		let fail = true;
		writer.updateFrom(() => {
			if (fail) throw new Error('snapshot unavailable');
			return checkpoint();
		});
		await expect(writer.flush()).rejects.toThrow('snapshot unavailable');
		fail = false;
		await writer.close();
		expect((await store.load('Notes/n.md', MARKDOWN, config)).status).toBe('compatible');
	});

	it('retries one frozen summary into its original month with idempotent session identity', async () => {
		const adapter = new MemoryAdapter();
		const frozen = freezeCheckpointSummary(summary());
		const log = new SessionLog(adapter, BASE, 'laptop');
		await log.append(frozen.summary);
		await log.append(frozen.summary);
		expect(frozen.sessionId).toBe('attempt-a');
		expect(frozen.monthKey).toBe('2026-10');
		expect(await log.loadMonth('2026-10')).toEqual([frozen.summary]);
		expect(await log.loadMonth('2026-11')).toEqual([]);
	});
});
