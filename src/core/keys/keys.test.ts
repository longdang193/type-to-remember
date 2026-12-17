import { describe, expect, it } from 'vitest';
import type { Rng } from '../random/types';
import type { SessionSummary } from '../types';
import { combineKeys, drillKeys, keyHeat } from './aggregate';
import { buildDrill, drillChunk, drillChunks, extractVocabulary, wordScore } from './drill';
import { MAX_GAP_MS, createKeyRecorder, keyOf } from './keystats';
import type { KeyStat } from './types';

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

describe('keyOf', () => {
	it('lower-cases, and gives nothing for white space', () => {
		expect(keyOf('A')).toBe('a');
		expect(keyOf(',')).toBe(',');
		expect(keyOf(' ')).toBeNull();
		expect(keyOf('\n')).toBeNull();
		expect(keyOf('')).toBeNull();
	});
});

describe('createKeyRecorder', () => {
	it('counts strokes and errors per key, ignoring case and spaces', () => {
		const r = createKeyRecorder();
		for (let i = 0; i < 4; i++) r.record('E', i === 0, i * 100);
		r.record(' ', true, 500);
		r.record('a', true, 600);
		const e = r.toWeakKeys().find((k) => k.key === 'e');
		expect(e).toMatchObject({ strokes: 4, errors: 3 });
		expect(r.toWeakKeys().some((k) => k.key === ' ')).toBe(false);
	});

	it('times a key from the keystroke before it, and ignores pauses and the very first stroke', () => {
		const r = createKeyRecorder();
		r.record('x', false, 0); // first stroke: no gap (and wrong, so the key is listed)
		r.record('x', true, 200);
		r.record('x', true, 500); // gap 300
		r.record('x', true, 500 + MAX_GAP_MS + 1); // a pause: not timed
		const x = r.toWeakKeys().find((k) => k.key === 'x');
		expect(x?.strokes).toBe(4);
		expect(x?.avgMs).toBe(250); // (200 + 300) / 2
	});

	it('leaves out keys with too few strokes', () => {
		const r = createKeyRecorder();
		r.record('q', false, 0);
		r.record('q', false, 100);
		expect(r.toWeakKeys()).toEqual([]);
	});

	it('puts the most often wrong keys first, then the slowest, and never exceeds the limit', () => {
		const r = createKeyRecorder();
		let t = 0;
		const press = (key: string, n: number, wrong: number, gap: number): void => {
			for (let i = 0; i < n; i++) {
				t += gap;
				r.record(key, i >= wrong, t);
			}
		};
		press('a', 10, 5, 100); // 50% wrong
		press('b', 10, 1, 100); // 10% wrong
		press('c', 10, 0, 900); // never wrong, very slow
		press('d', 10, 0, 100);
		const keys = r.toWeakKeys(3);
		expect(keys.map((k) => k.key)).toEqual(['a', 'b', 'c']);
		expect(r.toWeakKeys(2)).toHaveLength(2);
		// d is fine: never wrong and not slower than the middle key
		expect(r.toWeakKeys().some((k) => k.key === 'd')).toBe(false);
	});

	it('does not call a key slow just because it is the slowest of a fast bunch', () => {
		const r = createKeyRecorder();
		let t = 0;
		for (const [key, gap] of [['a', 100], ['b', 105], ['c', 110]] as const) {
			for (let i = 0; i < 4; i++) {
				t += gap;
				r.record(key, true, t);
			}
		}
		expect(r.toWeakKeys()).toEqual([]);
	});

	it('restores aggregate tallies without carrying key timing across a pause', () => {
		const before = createKeyRecorder();
		before.record('x', false, 100);
		before.record('x', true, 250);
		const restored = createKeyRecorder(before.snapshot());
		restored.record('x', true, 100_000);
		expect(restored.snapshot()).toEqual([{ key: 'x', strokes: 3, errors: 1, timedStrokes: 1, totalMilliseconds: 150 }]);
		expect(restored.toWeakKeys()).toEqual([{ key: 'x', strokes: 3, errors: 1, avgMs: 150 }]);
	});
});

const stat = (key: string, strokes: number, errors: number, avgMs: number): KeyStat => ({ key, strokes, errors, avgMs });
const session = (weakKeys: KeyStat[]): SessionSummary => ({ weakKeys }) as unknown as SessionSummary;

describe('combineKeys', () => {
	it('adds strokes and errors and weights the speed by strokes', () => {
		const out = combineKeys([session([stat('e', 10, 2, 100)]), session([stat('e', 30, 6, 200)])]);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ key: 'e', strokes: 40, errors: 8, avgMs: 175 });
		expect(out[0]?.errorRate).toBeCloseTo(0.2);
	});

	it('leaves out keys with too few strokes in all, and sorts the worst first', () => {
		const out = combineKeys([session([stat('a', 20, 2, 100), stat('b', 20, 10, 100), stat('c', 5, 5, 100)])]);
		expect(out.map((k) => k.key)).toEqual(['b', 'a']);
	});

	it('copes with sessions that have no key data', () => {
		expect(combineKeys([session([]), {} as SessionSummary])).toEqual([]);
	});
});

describe('keyHeat and drillKeys', () => {
	const ranks = combineKeys([session([stat('a', 20, 10, 400), stat('b', 20, 2, 100), stat('c', 20, 0, 100)])]);
	it('rates the worst key 1 and the others against it', () => {
		const heat = keyHeat(ranks);
		expect(heat.get('a')).toBe(1);
		expect(heat.get('b') ?? 0).toBeGreaterThan(0);
		expect(heat.get('b') ?? 0).toBeLessThan(0.5);
		expect(heat.get('c')).toBeCloseTo(0.3 * (100 / 400));
	});
	it('picks the keys worth drilling, weakest first, with their weights', () => {
		const keys = drillKeys(ranks, 2);
		expect(keys.map((k) => k.key)).toEqual(['a', 'b']);
		expect(keys[0]?.weight).toBe(1);
	});
	it('has nothing to drill when nothing is weak', () => {
		expect(drillKeys([])).toEqual([]);
		expect(keyHeat([]).size).toBe(0);
	});
});

describe('extractVocabulary', () => {
	it('takes whole words of useful length, lower case, once each, in order', () => {
		const words = extractVocabulary(['The quick brown fox, the QUICK dog! a to 12345', 'Quick: élan naïve']);
		expect(words).toEqual(['brown', 'dog', 'élan', 'fox', 'naïve', 'quick', 'the']);
	});
	it('drops words that are far too long', () => {
		expect(extractVocabulary(['internationalisation okay'])).toEqual(['okay']);
	});
});

describe('wordScore', () => {
	const keys = [{ key: 'z', weight: 1 }, { key: 'q', weight: 0.5 }];
	it('scores words by the weak keys they hold, and a repeat a little more', () => {
		expect(wordScore('quiet', keys)).toBeGreaterThan(0);
		expect(wordScore('zizz', keys)).toBeGreaterThan(wordScore('zip', keys) * 0.9);
		expect(wordScore('cat', keys)).toBe(0);
	});
	it('prefers a short word to a long one with the same key', () => {
		expect(wordScore('zap', keys)).toBeGreaterThan(wordScore('zapping', keys));
	});
});

describe('buildDrill', () => {
	const vocab = extractVocabulary(['zebra quartz puzzle jazz fizz quiz cat dog fish bird tree house river stone cloud plant wheat']);
	const keys = [{ key: 'z', weight: 1 }];

	it('gives different words that hold the weak key', () => {
		const words = buildDrill(vocab, keys, 5, seeded(3));
		expect(words).toHaveLength(5);
		expect(new Set(words).size).toBe(5);
		for (const w of words) expect(w.includes('z')).toBe(true);
	});

	it('is repeatable with the same random source and differs with another', () => {
		expect(buildDrill(vocab, keys, 5, seeded(3))).toEqual(buildDrill(vocab, keys, 5, seeded(3)));
		expect(buildDrill(vocab, keys, 5, seeded(3))).not.toEqual(buildDrill(vocab, keys, 5, seeded(99)));
	});

	it('fills up with other words when too few contain the key', () => {
		const words = buildDrill(vocab, keys, 10, seeded(1));
		expect(words).toHaveLength(10);
		expect(new Set(words).size).toBe(10);
	});

	it('draws random words when there are no weak keys, and gives what there is when the vocabulary is small', () => {
		expect(buildDrill(vocab, [], 4, seeded(2))).toHaveLength(4);
		expect(buildDrill(['one', 'two'], keys, 10, seeded(2))).toHaveLength(2);
		expect(buildDrill([], keys, 5, seeded(2))).toEqual([]);
	});
});

describe('drill chunks', () => {
	it('belong to no note and have a stable id', () => {
		const a = drillChunk(['one', 'two'], 0);
		expect(a).toMatchObject({ notePath: '', text: 'one two', wordCount: 2, index: 0 });
		expect(drillChunk(['one', 'two'], 0).id).toBe(a.id);
		expect(drillChunk(['one', 'three'], 0).id).not.toBe(a.id);
		expect(a.id.startsWith('drill-')).toBe(true);
	});
	it('are cut to the size asked for, numbered in order', () => {
		const chunks = drillChunks(['a1', 'a2', 'a3', 'a4', 'a5'], 2);
		expect(chunks.map((c) => c.text)).toEqual(['a1 a2', 'a3 a4', 'a5']);
		expect(chunks.map((c) => c.index)).toEqual([0, 1, 2]);
		expect(drillChunks([])).toEqual([]);
	});
});
