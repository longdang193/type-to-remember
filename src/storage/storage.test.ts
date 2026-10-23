import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../core/types';
import { MemoryAdapter } from './adapter';
import { readJsonSafely, writeJsonSafely } from './json-file';
import { migrateSessionFile, SESSION_SCHEMA_VERSION } from './session-file';
import { AliasLog } from './alias-log';
import { SessionHistory } from './session-history';
import { monthOf, SessionLog } from './session-log';

function session(id: string, dayKey = '2026-10-22', startedAt = `${dayKey}T10:00:00+01:00`): SessionSummary {
	return {
		sessionId: id,
		startedAt,
		endedAt: startedAt,
		dayKey,
		mode: 'line',
		level: 1,
		preset: 'none',
		activeSeconds: 42,
		chunks: [
			{ chunkId: 'h:0', notePath: 'n.md', contentHash: 'h', wordsTyped: 10, accuracy: 0.9, errors: 3, recallScore: null },
		],
		netWpm: 31.5,
		rawWpm: 33,
		wpmKind: 'live',
		accuracy: 0.92,
		qualifies: true,
		source: 'note',
		weakWords: [{ word: 'delta', errors: 2 }],
	};
}

const BASE = 'config/plugins/type-to-remember';

describe('writeJsonSafely / readJsonSafely', () => {
	it('round-trips and leaves no temp file', async () => {
		const fs = new MemoryAdapter();
		await writeJsonSafely(fs, 'a.json', { x: 1 });
		expect((await readJsonSafely(fs, 'a.json')).value).toEqual({ x: 1 });
		expect(fs.files.has('a.json.tmp')).toBe(false);
	});

	it('overwrites an existing file (the adapter cannot rename over one) and keeps the old copy as .bak', async () => {
		const fs = new MemoryAdapter();
		await writeJsonSafely(fs, 'a.json', { v: 1 });
		await writeJsonSafely(fs, 'a.json', { v: 2 });
		await writeJsonSafely(fs, 'a.json', { v: 3 });
		expect(JSON.parse(fs.files.get('a.json') ?? '')).toEqual({ v: 3 });
		expect(JSON.parse(fs.files.get('a.json.bak') ?? '')).toEqual({ v: 2 });
	});

	it('returns null for a missing file', async () => {
		expect(await readJsonSafely(new MemoryAdapter(), 'none.json')).toEqual({ value: null, recovered: false });
	});

	it('keeps a corrupt file as .corrupt and recovers from the backup', async () => {
		const fs = new MemoryAdapter();
		await writeJsonSafely(fs, 'a.json', { v: 1 });
		await writeJsonSafely(fs, 'a.json', { v: 2 });
		fs.files.set('a.json', '{ not json');
		const result = await readJsonSafely(fs, 'a.json');
		expect(result).toEqual({ value: { v: 1 }, recovered: true });
		expect(fs.files.get('a.json.corrupt')).toBe('{ not json');
	});

	it('recovers a complete temp file left by an interrupted write', async () => {
		const fs = new MemoryAdapter();
		fs.files.set('a.json', '');
		fs.files.set('a.json.tmp', JSON.stringify({ v: 9 }));
		expect((await readJsonSafely(fs, 'a.json')).value).toEqual({ v: 9 });
	});

	it('starts safely, without throwing, when nothing is readable', async () => {
		const fs = new MemoryAdapter();
		fs.files.set('a.json', 'garbage');
		expect(await readJsonSafely(fs, 'a.json')).toEqual({ value: null, recovered: true });
		expect(fs.files.get('a.json.corrupt')).toBe('garbage');
	});
});

describe('migrateSessionFile', () => {
	it('wraps a bare array (v0) with the current schema version', () => {
		const file = migrateSessionFile([session('a')]);
		expect(file.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
		expect(file.sessions).toHaveLength(1);
	});
	it('keeps a current file as it is', () => {
		const file = migrateSessionFile({ schemaVersion: 1, sessions: [session('a'), session('b')] });
		expect(file.sessions.map((s) => s.sessionId)).toEqual(['a', 'b']);
	});
	it('drops malformed entries and survives junk', () => {
		expect(migrateSessionFile({ sessions: [session('a'), { nope: true }, 3, null] }).sessions).toHaveLength(1);
		expect(migrateSessionFile(null).sessions).toEqual([]);
		expect(migrateSessionFile('text').sessions).toEqual([]);
	});
});

describe('SessionLog', () => {
	it('derives the month from the day key', () => {
		expect(monthOf('2026-10-22')).toBe('2026-10');
	});

	it('appends a summary and reads it back identically', async () => {
		const fs = new MemoryAdapter();
		const log = new SessionLog(fs, BASE, 'dev1');
		const a = session('a');
		await log.append(a);
		expect(await log.loadMonth('2026-10')).toEqual([a]);
		expect(fs.files.has(`${BASE}/sessions/2026-10.dev1.json`)).toBe(true);
	});

	it('survives a restart: a new log instance reads what the old one wrote', async () => {
		const fs = new MemoryAdapter();
		const a = session('a');
		await new SessionLog(fs, BASE, 'dev1').append(a);
		expect(await new SessionLog(fs, BASE, 'dev1').loadMonth('2026-10')).toEqual([a]);
	});

	it('is append-only: earlier sessions are kept and order is by start time', async () => {
		const log = new SessionLog(new MemoryAdapter(), BASE, 'dev1');
		await log.append(session('late', '2026-10-22', '2026-10-22T18:00:00+01:00'));
		await log.append(session('early', '2026-10-22', '2026-10-22T08:00:00+01:00'));
		expect((await log.loadMonth('2026-10')).map((s) => s.sessionId)).toEqual(['early', 'late']);
	});

	it('ignores a duplicate sessionId', async () => {
		const log = new SessionLog(new MemoryAdapter(), BASE, 'dev1');
		await log.append(session('a'));
		await log.append(session('a'));
		expect(await log.loadMonth('2026-10')).toHaveLength(1);
	});

	it('puts sessions in the file for their day-key month', async () => {
		const fs = new MemoryAdapter();
		const log = new SessionLog(fs, BASE, 'dev1');
		await log.append(session('a', '2026-09-30'));
		await log.append(session('b', '2026-10-01'));
		expect((await log.loadMonth('2026-09')).map((s) => s.sessionId)).toEqual(['a']);
		expect((await log.loadMonth('2026-10')).map((s) => s.sessionId)).toEqual(['b']);
	});

	it('merges files from several devices by sessionId', async () => {
		const fs = new MemoryAdapter();
		const phone = new SessionLog(fs, BASE, 'phone');
		const laptop = new SessionLog(fs, BASE, 'laptop');
		await phone.append(session('p1', '2026-10-21', '2026-10-21T09:00:00+01:00'));
		await laptop.append(session('l1', '2026-10-22', '2026-10-22T09:00:00+01:00'));
		await laptop.append(session('p1', '2026-10-21', '2026-10-21T09:00:00+01:00')); // same session seen on both
		const merged = await laptop.loadMonth('2026-10');
		expect(merged.map((s) => s.sessionId)).toEqual(['p1', 'l1']);
	});

	it('returns an empty list before anything has been written', async () => {
		expect(await new SessionLog(new MemoryAdapter(), BASE, 'dev1').loadMonth('2026-10')).toEqual([]);
	});

	it('does not lose sessions when appends overlap', async () => {
		const log = new SessionLog(new MemoryAdapter(), BASE, 'dev1');
		await Promise.all([log.append(session('a')), log.append(session('b')), log.append(session('c'))]);
		expect((await log.loadMonth('2026-10')).map((s) => s.sessionId).sort()).toEqual(['a', 'b', 'c']);
	});

	it('keeps working after the file on disk is corrupted', async () => {
		const fs = new MemoryAdapter();
		const log = new SessionLog(fs, BASE, 'dev1');
		await log.append(session('a'));
		await log.append(session('b'));
		fs.files.set(`${BASE}/sessions/2026-10.dev1.json`, '{ broken');
		await log.append(session('c'));
		const ids = (await log.loadMonth('2026-10')).map((s) => s.sessionId);
		expect(ids).toContain('c');
		expect(fs.files.has(`${BASE}/sessions/2026-10.dev1.json.corrupt`)).toBe(true);
	});
});

describe('SessionLog months and events', () => {
	it('lists months across devices, oldest first, ignoring other files', async () => {
		const fs = new MemoryAdapter();
		const a = new SessionLog(fs, BASE, 'dev1');
		const b = new SessionLog(fs, BASE, 'dev2');
		await a.append(session('a', '2026-11-02'));
		await b.append(session('b', '2026-09-30'));
		await a.append(session('c', '2026-11-03'));
		fs.files.set(`${BASE}/sessions/notes.txt`, 'x');
		fs.files.set(`${BASE}/sessions/2026-11.dev1.json.bak`, '{}');
		expect(await a.listMonths()).toEqual(['2026-09', '2026-11']);
	});

	it('returns no months before anything is written', async () => {
		expect(await new SessionLog(new MemoryAdapter(), BASE, 'dev1').listMonths()).toEqual([]);
	});

	it('notifies after a save, and stops after unsubscribe', async () => {
		const log = new SessionLog(new MemoryAdapter(), BASE, 'dev1');
		const seen: string[] = [];
		const off = log.onAppend((s) => seen.push(s.sessionId));
		await log.append(session('a'));
		await log.append(session('a')); // duplicate: nothing new saved, no event
		off();
		await log.append(session('b'));
		expect(seen).toEqual(['a']);
	});
});

describe('SessionHistory', () => {
	it('loads every month in order across devices and month boundaries', async () => {
		const fs = new MemoryAdapter();
		const a = new SessionLog(fs, BASE, 'dev1');
		const b = new SessionLog(fs, BASE, 'dev2');
		await a.append(session('oct', '2026-10-31'));
		await b.append(session('nov', '2026-11-01'));
		await a.append(session('dec', '2026-12-31'));
		await b.append(session('jan', '2027-01-01'));
		const history = new SessionHistory(a);
		expect((await history.loadAll()).map((s) => s.sessionId)).toEqual(['oct', 'nov', 'dec', 'jan']);
	});

	it('caches months and re-reads only after a refresh', async () => {
		const fs = new MemoryAdapter();
		const log = new SessionLog(fs, BASE, 'dev1');
		await log.append(session('a'));
		const history = new SessionHistory(log);
		expect(await history.loadAll()).toHaveLength(1);
		// A session arriving from another device is not seen until a refresh.
		await new SessionLog(fs, BASE, 'dev2').append(session('b', '2026-10-23'));
		expect(await history.loadAll()).toHaveLength(1);
		history.refresh();
		expect(await history.loadAll()).toHaveLength(2);
	});

	it('picks up this device\'s own saves at once and tells listeners', async () => {
		const log = new SessionLog(new MemoryAdapter(), BASE, 'dev1');
		const history = new SessionHistory(log);
		let changes = 0;
		history.onChange(() => changes++);
		expect(await history.loadAll()).toEqual([]);
		await log.append(session('a'));
		expect(changes).toBe(1);
		expect((await history.loadAll()).map((s) => s.sessionId)).toEqual(['a']);
	});

	it('is empty for a fresh install', async () => {
		expect(await new SessionHistory(new SessionLog(new MemoryAdapter(), BASE, 'dev1')).loadAll()).toEqual([]);
	});
});

describe('AliasLog', () => {
	const alias = (from: string, to: string, at: number, folderRename = false) => ({ from, to, folder: folderRename, at });
	it('saves renames and resolves old paths', async () => {
		const log = new AliasLog(new MemoryAdapter(), BASE, 'dev1');
		await log.append(alias('Old.md', 'New.md', Date.parse('2026-11-01T00:00:00Z')));
		const resolve = await log.resolver();
		expect(resolve('Old.md', Date.parse('2026-10-22T00:00:00Z'))).toBe('New.md');
		expect(resolve('Other.md', 0)).toBe('Other.md');
	});
	it('tells listeners once a rename has been saved, with the new resolver ready', async () => {
		const log = new AliasLog(new MemoryAdapter(), BASE, 'dev1');
		const seen: string[] = [];
		const off = log.onChange(() => {
			void log.resolver().then((resolve) => seen.push(resolve('a.md', 0)));
		});
		await log.append(alias('a.md', 'b.md', 10));
		for (let i = 0; i < 30; i++) await Promise.resolve(); // let the resolver finish loading
		expect(seen).toEqual(['b.md']);
		off();
	});
	it('merges every device, drops duplicates and survives a restart', async () => {
		const fs = new MemoryAdapter();
		const a = new AliasLog(fs, BASE, 'dev1');
		const b = new AliasLog(fs, BASE, 'dev2');
		await a.append(alias('x.md', 'y.md', 10));
		await b.append(alias('x.md', 'y.md', 10)); // the same rename seen on both
		await b.append(alias('y.md', 'z.md', 20));
		const all = await new AliasLog(fs, BASE, 'dev1').loadAll();
		expect(all.map((x) => x.to)).toEqual(['y.md', 'z.md']);
	});
	it('picks up another device after a refresh only', async () => {
		const fs = new MemoryAdapter();
		const a = new AliasLog(fs, BASE, 'dev1');
		expect(await a.loadAll()).toEqual([]);
		await new AliasLog(fs, BASE, 'dev2').append(alias('p.md', 'q.md', 5));
		expect(await a.loadAll()).toEqual([]);
		a.refresh();
		expect(await a.loadAll()).toHaveLength(1);
	});
	it('ignores malformed entries and a corrupt file', async () => {
		const fs = new MemoryAdapter();
		fs.files.set(`${BASE}/aliases.dev9.json`, JSON.stringify({ aliases: [{ from: 'a' }, alias('a.md', 'b.md', 1)] }));
		fs.files.set(`${BASE}/aliases.dev8.json`, '{ broken');
		expect(await new AliasLog(fs, BASE, 'dev1').loadAll()).toHaveLength(1);
	});
});
