import { describe, expect, it } from 'vitest';
import type { Chunk, SessionSummary } from '../types';
import { drawRandom } from './draw';
import { pickNote, shuffled, takeChunks } from './pick';
import type { DrawContext } from './pick';
import { buildPool, folderOf, hasTag, inFolder, matches, poolKey } from './pool';
import { normaliseOptions, normalisePresets, removeFromPresets, renameInPresets } from './presets';
import { DEFAULT_FILTER } from './types';
import type { PoolFilter, PoolNote, RandomPreset, Rng } from './types';
import { noteHistory, noteWeight, scheduleWeight } from './weights';

/** A small repeatable generator (mulberry32). */
function seeded(seed: number): Rng {
	let a = seed;
	return {
		next(): number {
			a = (a + 0x6d2b79f5) | 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		},
	};
}

const note = (path: string, over: Partial<PoolNote> = {}): PoolNote => ({ path, tags: [], optedIn: true, words: 100, chunks: 4, ...over });
const filter = (over: Partial<PoolFilter> = {}): PoolFilter => ({ ...DEFAULT_FILTER, ...over });
const DAY = 86_400_000;
const NOW = Date.parse('2026-10-23T12:00:00Z');

describe('folders and tags', () => {
	it('finds the folder of a path', () => {
		expect(folderOf('a/b/c.md')).toBe('a/b');
		expect(folderOf('c.md')).toBe('');
	});
	it('matches a folder with and without subfolders', () => {
		expect(inFolder('a/b/c.md', 'a', true)).toBe(true);
		expect(inFolder('a/b/c.md', 'a', false)).toBe(false);
		expect(inFolder('a/c.md', 'a', false)).toBe(true);
		expect(inFolder('ab/c.md', 'a', true)).toBe(false);
		expect(inFolder('c.md', '/', false)).toBe(true);
		expect(inFolder('a/c.md', '/', false)).toBe(false);
		expect(inFolder('a/c.md', '/', true)).toBe(true);
	});
	it('matches nested tags under their parent', () => {
		expect(hasTag(['project/alpha'], '#project')).toBe(true);
		expect(hasTag(['projects'], 'project')).toBe(false);
		expect(hasTag(['Project'], 'project')).toBe(true);
	});
});

describe('pool', () => {
	it('lets exclude win over include', () => {
		const f = filter({ includeFolders: ['work'], excludeFolders: ['work/private'] });
		expect(matches(note('work/a.md'), f)).toBe(true);
		expect(matches(note('work/private/a.md'), f)).toBe(false);
		expect(matches(note('home/a.md'), f)).toBe(false);
	});
	it('lets an excluded tag win over an included one', () => {
		const f = filter({ includeTags: ['study'], excludeTags: ['draft'] });
		expect(matches(note('a.md', { tags: ['study'] }), f)).toBe(true);
		expect(matches(note('b.md', { tags: ['study', 'draft'] }), f)).toBe(false);
		expect(matches(note('c.md', { tags: [] }), f)).toBe(false);
	});
	it('keeps notes that are not opted in out unless asked', () => {
		const notes = [note('a.md'), note('b.md', { optedIn: false })];
		expect(buildPool(notes, filter(), 20).notes.map((n) => n.path)).toEqual(['a.md']);
		expect(buildPool(notes, filter({ onlyOptedIn: false }), 20).notes).toHaveLength(2);
	});
	it('drops short notes, counts them, and sizes the rest', () => {
		const pool = buildPool([note('a.md', { words: 10 }), note('b.md', { words: 50, chunks: 2 }), note('c.md', { words: null, chunks: null })], filter(), 20);
		expect(pool).toMatchObject({ tooShort: 1, unscanned: 1, chunks: 2, words: 50 });
		expect(pool.notes.map((n) => n.path)).toEqual(['b.md', 'c.md']);
	});
	it('is empty when nothing matches', () => {
		expect(buildPool([note('a.md')], filter({ includeFolders: ['nope'] }), 20).notes).toEqual([]);
	});
	it('gives the same key for the same pool however it is written', () => {
		expect(poolKey(filter({ includeFolders: ['b/', 'a'] }))).toBe(poolKey(filter({ includeFolders: ['a', '/b'] })));
		expect(poolKey(filter({ includeFolders: ['a'] }))).not.toBe(poolKey(filter({ includeFolders: ['b'] })));
	});
});

describe('weights', () => {
	it('weights a note never practised at 1 and everything else above the floor', () => {
		expect(noteWeight(undefined, NOW)).toBe(1);
		expect(noteWeight({ lastAt: NOW, lastAccuracy: 1 }, NOW)).toBeCloseTo(0.15);
	});
	it('rises with time since practice and with weakness', () => {
		const fresh = noteWeight({ lastAt: NOW - DAY, lastAccuracy: 0.95 }, NOW);
		expect(noteWeight({ lastAt: NOW - 20 * DAY, lastAccuracy: 0.95 }, NOW)).toBeGreaterThan(fresh);
		expect(noteWeight({ lastAt: NOW - DAY, lastAccuracy: 0.6 }, NOW)).toBeGreaterThan(fresh);
		expect(noteWeight({ lastAt: NOW - 400 * DAY, lastAccuracy: 0 }, NOW)).toBeCloseTo(1);
	});
	it('reads the last qualifying practice of each note, following renames', () => {
		const session = (end: string, path: string, accuracy: number, qualifies = true): SessionSummary =>
			({ endedAt: end, qualifies, chunks: [{ notePath: path, accuracy }, { notePath: path, accuracy: accuracy + 0.1 }] }) as unknown as SessionSummary;
		const history = noteHistory(
			[session('2026-10-01T10:00:00Z', 'old.md', 0.7), session('2026-10-05T10:00:00Z', 'new.md', 0.8), session('2026-10-09T10:00:00Z', 'new.md', 0.1, false)],
			(p) => (p === 'old.md' ? 'new.md' : p),
		);
		expect(history.size).toBe(1);
		expect(history.get('new.md')?.lastAt).toBe(Date.parse('2026-10-05T10:00:00Z'));
		expect(history.get('new.md')?.lastAccuracy).toBeCloseTo(0.85);
	});
});

describe('pickNote', () => {
	const ctx = (seed: number, history: DrawContext['history'] = new Map()): DrawContext => ({ history, nowMs: NOW, rng: seeded(seed) });
	const paths = ['a', 'b', 'c', 'd'];

	it('returns nothing from an empty pool', () => {
		expect(pickNote('random', [], [], ctx(1))).toBeNull();
	});
	it('picks true random roughly evenly', () => {
		const counts = new Map<string, number>();
		const c = ctx(7);
		for (let i = 0; i < 4000; i++) {
			const p = pickNote('random', paths, [], c)?.path ?? '';
			counts.set(p, (counts.get(p) ?? 0) + 1);
		}
		for (const path of paths) expect(counts.get(path) ?? 0).toBeGreaterThan(850);
	});
	it('favours never-practised and stale notes when weighted, but lets every note appear', () => {
		const history = new Map([
			['a', { lastAt: NOW, lastAccuracy: 1 }],
			['b', { lastAt: NOW - 40 * DAY, lastAccuracy: 0.5 }],
			['c', { lastAt: NOW - DAY, lastAccuracy: 0.9 }],
		]);
		const counts = new Map<string, number>();
		const c = ctx(3, history);
		for (let i = 0; i < 6000; i++) {
			const p = pickNote('weighted', paths, [], c)?.path ?? '';
			counts.set(p, (counts.get(p) ?? 0) + 1);
		}
		expect(counts.get('d') ?? 0).toBeGreaterThan(counts.get('b') ?? 0);
		expect(counts.get('b') ?? 0).toBeGreaterThan(counts.get('a') ?? 0);
		expect(counts.get('a') ?? 0).toBeGreaterThan(0);
	});
	it('takes the longest-neglected note first, never-practised before any', () => {
		const history = new Map([
			['a', { lastAt: NOW - 5 * DAY, lastAccuracy: 1 }],
			['b', { lastAt: NOW - 30 * DAY, lastAccuracy: 1 }],
			['c', { lastAt: NOW - 1 * DAY, lastAccuracy: 1 }],
		]);
		expect(pickNote('neglected', ['a', 'b', 'c'], [], ctx(1, history))?.path).toBe('b');
		expect(pickNote('neglected', ['a', 'b', 'c', 'd'], [], ctx(1, history))?.path).toBe('d');
	});
	it('does not repeat a note until the whole bag has been drawn, then starts over', () => {
		const c = ctx(11);
		let seen: string[] = [];
		const drawn: string[] = [];
		for (let i = 0; i < 8; i++) {
			const pick = pickNote('bag', paths, seen, c);
			drawn.push(pick?.path ?? '');
			seen = pick?.seen ?? [];
		}
		expect(new Set(drawn.slice(0, 4)).size).toBe(4);
		expect(new Set(drawn.slice(4)).size).toBe(4);
	});
	it('treats a bag entry outside the candidates as used up', () => {
		const pick = pickNote('bag', ['a', 'b'], ['gone', 'a'], ctx(2));
		expect(pick?.path).toBe('b');
	});
	it('repeats exactly with the same seed', () => {
		const run = (): string[] => {
			const c = ctx(99);
			return Array.from({ length: 10 }, () => pickNote('random', paths, [], c)?.path ?? '');
		};
		expect(run()).toEqual(run());
	});
});

describe('shuffled and takeChunks', () => {
	const chunk = (id: string, words = 30): Chunk => ({ id, wordCount: words, headingPath: [], text: id }) as unknown as Chunk;
	it('keeps every item when shuffling', () => {
		expect([...shuffled([1, 2, 3, 4, 5], seeded(5))].sort()).toEqual([1, 2, 3, 4, 5]);
	});
	it('takes the right number in the note order, without repeats', () => {
		const chunks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => chunk(id));
		const taken = takeChunks(chunks, 3, 3, seeded(4)).map((c) => c.id);
		expect(taken).toHaveLength(3);
		expect(new Set(taken).size).toBe(3);
		expect([...taken].sort()).toEqual(taken);
	});
	it('respects the cap and the size of the note', () => {
		const chunks = ['a', 'b', 'c'].map((id) => chunk(id));
		expect(takeChunks(chunks, 10, 2, seeded(1))).toHaveLength(2);
		expect(takeChunks(chunks, 10, 10, seeded(1))).toHaveLength(3);
		expect(takeChunks(chunks, 0, 10, seeded(1))).toEqual([]);
	});
});

describe('drawRandom', () => {
	const chunk = (path: string, n: number, words = 30): Chunk => ({ id: `${path}#${n}`, wordCount: words, headingPath: [], text: '' }) as unknown as Chunk;
	const notes: Record<string, Chunk[]> = {
		'a.md': [0, 1, 2, 3, 4, 5].map((n) => chunk('a.md', n)),
		'b.md': [0, 1, 2, 3].map((n) => chunk('b.md', n)),
		'c.md': [0, 1, 2, 3].map((n) => chunk('c.md', n)),
		'tiny.md': [chunk('tiny.md', 0, 3)],
	};
	const base = (over: Partial<Parameters<typeof drawRandom>[0]> = {}): Parameters<typeof drawRandom>[0] => ({
		mode: 'random',
		chunks: 6,
		paths: Object.keys(notes),
		seen: [],
		minNoteWords: 20,
		ctx: { history: new Map(), nowMs: NOW, rng: seeded(21) },
		load: (path) => Promise.resolve(notes[path]),
		...over,
	});

	it('draws one whole note when asked for a note', async () => {
		const result = await drawRandom(base({ chunks: 0 }));
		expect(result.spec.entries).toHaveLength(1);
		expect(result.spec.entries[0]?.chunkIds).toBeUndefined();
		expect(result.spec.source).toBe('random');
	});
	it('draws the number of chunks asked for, mixing notes', async () => {
		const result = await drawRandom(base());
		const ids = result.spec.entries.flatMap((e) => e.chunkIds ?? []);
		expect(ids).toHaveLength(6);
		expect(new Set(ids).size).toBe(6);
		expect(result.spec.entries.length).toBeGreaterThanOrEqual(3);
		for (const entry of result.spec.entries) expect(entry.chunkIds?.length ?? 0).toBeLessThanOrEqual(2);
		expect(result.short).toBe(false);
	});
	it('passes over missing and too-short notes', async () => {
		const result = await drawRandom(base({ paths: ['tiny.md', 'missing.md', 'b.md'], chunks: 0 }));
		expect(result.spec.entries.map((e) => e.path)).toEqual(['b.md']);
		expect(result.skipped).toBe(2);
	});
	it('says when there were not enough chunks, and when there is nothing to draw', async () => {
		const few = await drawRandom(base({ paths: ['b.md'], chunks: 10 }));
		expect(few.short).toBe(true);
		expect(few.spec.entries[0]?.chunkIds).toHaveLength(4);
		const none = await drawRandom(base({ paths: [], chunks: 3 }));
		expect(none.spec.entries).toEqual([]);
		expect(none.short).toBe(true);
	});
	it('keeps every note of a multi-note draw in the bag, so the next draw does not repeat them', async () => {
		const many: Record<string, Chunk[]> = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((n) => [`${n}.md`, [chunk(`${n}.md`, 0), chunk(`${n}.md`, 1)]]));
		const run = (seen: string[], seed: number): Promise<Awaited<ReturnType<typeof drawRandom>>> =>
			drawRandom(base({ mode: 'bag', chunks: 3, paths: Object.keys(many), seen, ctx: { history: new Map(), nowMs: NOW, rng: seeded(seed) }, load: (p) => Promise.resolve(many[p]) }));
		const first = await run([], 1);
		expect(first.seen).toHaveLength(first.spec.entries.length);
		const second = await run(first.seen, 2);
		const a = first.spec.entries.map((e) => e.path);
		const b = second.spec.entries.map((e) => e.path);
		expect(b.filter((p) => a.includes(p))).toEqual([]);
	});
	it('drops bag entries for notes that left the pool', async () => {
		const result = await drawRandom(base({ mode: 'bag', chunks: 0, paths: ['b.md', 'c.md'], seen: ['gone.md', 'b.md'] }));
		expect(result.seen).not.toContain('gone.md');
	});
	it('carries the shuffle bag forward', async () => {
		const first = await drawRandom(base({ mode: 'bag', chunks: 0, paths: ['a.md', 'b.md', 'c.md'] }));
		const second = await drawRandom(base({ mode: 'bag', chunks: 0, paths: ['a.md', 'b.md', 'c.md'], seen: first.seen }));
		expect(second.spec.entries[0]?.path).not.toBe(first.spec.entries[0]?.path);
		expect(second.seen).toHaveLength(2);
	});
});

describe('presets', () => {
	const preset = (over: Partial<RandomPreset['options']['filter']> = {}): RandomPreset => ({
		id: 'p1',
		name: 'Work',
		options: { mode: 'bag', chunks: 3, filter: filter({ includeFolders: ['work', 'misc'], excludeFolders: ['work/private'], ...over }) },
	});
	it('follows a renamed folder, including excluded ones', () => {
		const [renamed] = renameInPresets([preset()], 'work', 'jobs');
		expect(renamed?.options.filter.includeFolders).toEqual(['jobs', 'misc']);
		expect(renamed?.options.filter.excludeFolders).toEqual(['jobs/private']);
	});
	it('does not touch a similarly named folder', () => {
		const [renamed] = renameInPresets([preset({ includeFolders: ['workshop'] })], 'work', 'jobs');
		expect(renamed?.options.filter.includeFolders).toEqual(['workshop']);
	});
	it('drops a deleted folder and what is under it', () => {
		const [cleaned] = removeFromPresets([preset()], 'work');
		expect(cleaned?.options.filter.includeFolders).toEqual(['misc']);
		expect(cleaned?.options.filter.excludeFolders).toEqual([]);
	});
	it('repairs bad saved data', () => {
		expect(normaliseOptions({ mode: 'nope', chunks: 9999, filter: { includeFolders: ['a', 5, ' ', 'a'], includeTags: ['#x'] } })).toMatchObject({
			mode: 'weighted',
			chunks: 50,
			filter: { includeFolders: ['a'], includeTags: ['x'], onlyOptedIn: true },
		});
		expect(normalisePresets([{ id: 'a', name: ' ', options: {} }, { id: 'a', name: 'One' }, { id: 'a', name: 'Dup' }, 7])).toEqual([
			{ id: 'a', name: 'One', options: normaliseOptions({}) },
		]);
		expect(normalisePresets('nope')).toEqual([]);
	});
});

describe('scheduleWeight', () => {
	it('weights a note never reviewed at 1', () => {
		expect(scheduleWeight(undefined)).toBe(1);
	});
	it('keeps a floor and rises with weakness and with due chunks', () => {
		const strong = scheduleWeight({ strength: 1, dueChunks: 0, totalChunks: 5 });
		expect(strong).toBeCloseTo(0.15);
		expect(scheduleWeight({ strength: 0.4, dueChunks: 0, totalChunks: 5 })).toBeGreaterThan(strong);
		expect(scheduleWeight({ strength: 1, dueChunks: 5, totalChunks: 5 })).toBeGreaterThan(strong);
		expect(scheduleWeight({ strength: 0, dueChunks: 5, totalChunks: 5 })).toBeCloseTo(1);
		expect(scheduleWeight({ strength: 1, dueChunks: 0, totalChunks: 0 })).toBeCloseTo(0.15);
	});
	it('is used by weighted picking when given', () => {
		const rng = seeded(8);
		const ctx: DrawContext = { history: new Map(), nowMs: NOW, rng, weight: (p) => (p === 'b' ? 1 : 0.05) };
		let b = 0;
		for (let i = 0; i < 1000; i++) if (pickNote('weighted', ['a', 'b', 'c'], [], ctx)?.path === 'b') b++;
		expect(b).toBeGreaterThan(800);
	});
});
