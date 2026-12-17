import { describe, expect, it } from 'vitest';
import { DEFAULT_CHUNK_LIMITS, DEFAULT_EXTRACT_OPTIONS } from '../defaults';
import { extractSections } from '../extract/extract';
import type { Section } from '../types';
import { chunkSections, isPractisable, splitLongParagraph, totalWords } from './chunk';
import { contentHashOf, hashText, normaliseForHash } from './hash';
import { isValidProvenance } from '../provenance';

/** n distinct words: w1 w2 ... */
const words = (n: number, prefix = 'w'): string => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(' ');
const section = (paragraphs: string[], heading: string | null = null, path: string[] = []): Section => ({
	headingPath: path,
	heading,
	paragraphs,
});

describe('hashText', () => {
	it('is deterministic and 14 hex characters', () => {
		expect(hashText('hello')).toBe(hashText('hello'));
		expect(hashText('hello')).toMatch(/^[0-9a-f]{14}$/);
	});
	it('differs for different text', () => {
		expect(hashText('hello')).not.toBe(hashText('hellp'));
	});
});

describe('contentHashOf', () => {
	it('is stable across whitespace-only edits', () => {
		expect(contentHashOf('one two  three\nfour')).toBe(contentHashOf('  one two three four '));
	});
	it('changes when a word changes', () => {
		expect(contentHashOf('one two three')).not.toBe(contentHashOf('one two four'));
	});
	it('treats composed and decomposed accents as the same text', () => {
		expect(normaliseForHash('café')).toBe(normaliseForHash('café'));
	});
});

describe('splitLongParagraph', () => {
	it('leaves a paragraph within the target alone', () => {
		expect(splitLongParagraph(words(80), DEFAULT_CHUNK_LIMITS)).toHaveLength(1);
	});
	it('splits a long paragraph at sentence boundaries', () => {
		const sentence = (p: string): string => `${words(30, p)}.`;
		const parts = splitLongParagraph([sentence('a'), sentence('b'), sentence('c'), sentence('d')].join(' '), DEFAULT_CHUNK_LIMITS);
		expect(parts).toHaveLength(2);
		for (const part of parts) expect(part.split(/\s+/).length).toBeLessThanOrEqual(80);
	});
	it('cuts a single over-long sentence by words', () => {
		const parts = splitLongParagraph(words(300), DEFAULT_CHUNK_LIMITS);
		expect(parts.map((p) => p.split(/\s+/).length)).toEqual([80, 80, 80, 60]);
	});
});

describe('chunkSections', () => {
	it('returns no chunks for no sections', () => {
		expect(chunkSections([], 'a.md')).toEqual([]);
	});

	it('keeps one mid-sized paragraph as one chunk with a typed heading line', () => {
		const [chunk] = chunkSections([section([words(40)], 'Title', ['Title'])], 'n.md');
		expect(chunk?.text.startsWith('Title\n')).toBe(true);
		expect(chunk?.wordCount).toBe(40);
		expect(chunk?.headingPath).toEqual(['Title']);
		expect(chunk?.notePath).toBe('n.md');
		expect(chunk?.index).toBe(0);
		expect(chunk?.keyTerms).toEqual([]);
	});

	it('merges small paragraphs up to the target', () => {
		const chunks = chunkSections([section([words(20, 'a'), words(20, 'b'), words(20, 'c')])], 'n.md');
		expect(chunks).toHaveLength(1);
		expect(chunks[0]?.wordCount).toBe(60);
	});

	it('starts a new chunk rather than exceed the target when the first is big enough', () => {
		const chunks = chunkSections([section([words(50, 'a'), words(50, 'b')])], 'n.md');
		expect(chunks.map((c) => c.wordCount)).toEqual([50, 50]);
	});

	it('does not cross a heading when the chunk is already big enough', () => {
		const chunks = chunkSections(
			[section([words(40, 'a')], 'A', ['A']), section([words(40, 'b')], 'B', ['B'])],
			'n.md',
		);
		expect(chunks).toHaveLength(2);
		expect(chunks[1]?.headingPath).toEqual(['B']);
	});

	it('merges a tiny section into the next so no chunk is needlessly small', () => {
		const chunks = chunkSections(
			[section([words(10, 'a')], 'A', ['A']), section([words(40, 'b')], 'B', ['B'])],
			'n.md',
		);
		expect(chunks).toHaveLength(1);
		expect(chunks[0]?.text).toContain('\nB\n');
		expect(chunks[0]?.wordCount).toBe(50);
	});

	it('joins a short tail to the previous chunk when the hard cap allows', () => {
		const chunks = chunkSections([section([words(70, 'a'), words(10, 'b')])], 'n.md');
		expect(chunks).toHaveLength(1);
		expect(chunks[0]?.wordCount).toBe(80);
	});

	it('never exceeds the hard cap when merging', () => {
		const chunks = chunkSections([section([words(80, 'a'), words(100, 'b')])], 'n.md');
		for (const chunk of chunks) expect(chunk.wordCount).toBeLessThanOrEqual(DEFAULT_CHUNK_LIMITS.hardCapWords);
	});

	it('gives duplicate chunks different ids but the same hash', () => {
		const same = words(60, 'x');
		const chunks = chunkSections([section([same], 'A', ['A']), section([same], 'A', ['A'])], 'n.md');
		expect(chunks).toHaveLength(2);
		expect(chunks[0]?.contentHash).toBe(chunks[1]?.contentHash);
		expect(chunks[0]?.id).not.toBe(chunks[1]?.id);
	});

	it('keeps the id when only the note path changes (renames keep progress)', () => {
		const a = chunkSections([section([words(40)])], 'old/name.md');
		const b = chunkSections([section([words(40)])], 'new/name.md');
		expect(a[0]?.id).toBe(b[0]?.id);
	});

	it('keeps ids stable across a whitespace-only edit of the note', () => {
		const make = (md: string): string | undefined =>
			chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'n.md')[0]?.id;
		const text = `# Heading\n\n${words(40)}`;
		expect(make(text)).toBe(make(text.replace(/ w2 /, '   w2\t')));
	});

	it('handles a single-word paragraph', () => {
		const chunks = chunkSections([section(['Hello'])], 'n.md');
		expect(chunks[0]?.wordCount).toBe(1);
	});

	it('carries source spans across paragraphs and marks the chunk joiner synthetic', () => {
		const source = `${words(20, 'a')}\n\n${words(20, 'b')}`;
		const chunks = chunkSections(extractSections(source, DEFAULT_EXTRACT_OPTIONS), 'n.md');
		const map = chunks[0]?.provenance;
		expect(map?.status).toBe('mapped');
		expect(map && isValidProvenance(map, chunks[0]?.text.length ?? 0)).toBe(true);
		expect(map?.spans.filter((span) => span.synthetic).map((span) => [span.practiceStart, span.practiceEnd])).toEqual([[words(20, 'a').length, words(20, 'a').length + 1]]);
		expect(new Set(map?.spans.filter((span) => !span.synthetic).map((span) => span.block.occurrence)).size).toBe(2);
	});

	it('maps typed heading and paragraph offsets in the final chunk', () => {
		const source = '# **Titel**\n\nBody text';
		const chunks = chunkSections(extractSections(source, DEFAULT_EXTRACT_OPTIONS), 'n.md');
		const map = chunks[0]?.provenance;
		expect(chunks[0]?.text).toBe('Titel\nBody text');
		expect(map?.status).toBe('mapped');
		expect(map?.spans.some((span) => span.block.kind === 'heading' && source.slice(span.sourceStart, span.sourceEnd).includes('Titel'))).toBe(true);
		expect(map?.spans.some((span) => span.synthetic && chunks[0]?.text.slice(span.practiceStart, span.practiceEnd) === '\n')).toBe(true);
		expect(map && isValidProvenance(map, chunks[0]?.text.length ?? 0)).toBe(true);
	});
});

describe('isPractisable', () => {
	it('needs at least the minimum words (default 20)', () => {
		expect(isPractisable(chunkSections([section([words(19)])], 'n.md'))).toBe(false);
		expect(isPractisable(chunkSections([section([words(20)])], 'n.md'))).toBe(true);
	});
	it('counts body words only, not typed headings', () => {
		const chunks = chunkSections([section([words(10)], 'A long heading with five words', ['A'])], 'n.md');
		expect(totalWords(chunks)).toBe(10);
		expect(isPractisable(chunks)).toBe(false);
	});
	it('is false for a heading-only or code-only note', () => {
		const run = (md: string): boolean =>
			isPractisable(chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'n.md'));
		expect(run('# Only a heading')).toBe(false);
		expect(run('```\ncode only\n```')).toBe(false);
		expect(run('')).toBe(false);
	});
});
