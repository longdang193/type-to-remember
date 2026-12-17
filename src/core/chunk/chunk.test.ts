import { describe, expect, it } from 'vitest';
import { DEFAULT_CHUNK_LIMITS, DEFAULT_EXTRACT_OPTIONS } from '../defaults';
import { extractSections } from '../extract/extract';
import type { Section } from '../types';
import type { ExtractedSection } from '../extract/pieces';
import { chunkSections, isPractisable, splitLongParagraph, syntheticStructuralJoinOffsets, totalWords } from './chunk';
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

	it('retains piece IDs, monotonic extraction order, and rebased source ranges across long paragraph splits with repeated sentences', () => {
		const s1 = `${words(30, 'a')}.`;
		const s2 = `${words(30, 'b')}.`;
		const repeated = `${words(30, 'r')}.`;
		const source = `${s1} ${repeated} ${s2} ${repeated}`;
		const chunks = chunkSections(extractSections(source, DEFAULT_EXTRACT_OPTIONS), 'n.md');
		expect(chunks.length).toBeGreaterThanOrEqual(2);

		const allPieces = chunks.flatMap((c) => c.pieces);
		expect(allPieces.length).toBe(2);
		expect(allPieces[0]?.pieceId).toBe(allPieces[1]?.pieceId);
		expect(allPieces[0]?.extractionOrder).toBe(allPieces[1]?.extractionOrder);
		expect(allPieces[0]?.splitIndex).toBe(0);
		expect(allPieces[1]?.splitIndex).toBe(1);
		expect(allPieces[0]?.splitCount).toBe(2);
		expect(allPieces[1]?.splitCount).toBe(2);

		// First part points to the first occurrence of `repeated`, second part points to the second occurrence.
		const p0 = allPieces[0]!;
		const p1 = allPieces[1]!;
		expect(p0.provenance.status).toBe('mapped');
		expect(p1.provenance.status).toBe('mapped');
		expect(isValidProvenance(p0.provenance, p0.text.length)).toBe(true);
		expect(isValidProvenance(p1.provenance, p1.text.length)).toBe(true);

		const firstRepeatedStart = source.indexOf(repeated);
		const secondRepeatedStart = source.lastIndexOf(repeated);
		expect(p0.provenance.spans.at(-1)?.sourceEnd).toBe(firstRepeatedStart + repeated.length);
		expect(p1.provenance.spans.at(-1)?.sourceEnd).toBe(secondRepeatedStart + repeated.length);
	});

	it('retains coarse block ownership and piece order through chunk merging and tail merging without inventing missing block identity', () => {
		const sec: ExtractedSection = {
			headingPath: ['Title'],
			heading: 'Title',
			paragraphs: [words(10, 'p'), words(10, 'u'), words(40, 'm')],
			pieces: [
				{
					pieceId: 'piece:1:paragraph:10-50',
					extractionOrder: 1,
					text: words(10, 'p'),
					sourceBlock: { occurrence: 1, kind: 'paragraph', sourceStart: 10, sourceEnd: 50 },
					provenance: { status: 'failed', spans: [], failure: 'no fine map' },
				},
				{
					pieceId: 'piece:2:fallback',
					extractionOrder: 2,
					text: words(10, 'u'),
					provenance: { status: 'failed', spans: [], failure: 'unowned' },
				},
				{
					pieceId: 'piece:3:paragraph:60-200',
					extractionOrder: 3,
					text: words(40, 'm'),
					sourceBlock: { occurrence: 2, kind: 'paragraph', sourceStart: 60, sourceEnd: 200 },
					provenance: { status: 'failed', spans: [], failure: 'no fine map' },
				},
			],
			headingPiece: {
				pieceId: 'piece:0:heading:0-8',
				extractionOrder: 0,
				text: 'Title',
				sourceBlock: { occurrence: 0, kind: 'heading', sourceStart: 0, sourceEnd: 8 },
				provenance: { status: 'failed', spans: [], failure: 'no fine map' },
			},
		};
		const chunks = chunkSections([sec], 'n.md');
		const flat = chunks.flatMap((c) => c.pieces.map((p) => ({ chunk: c, piece: p })));
		expect(flat.map((x) => x.piece.extractionOrder)).toEqual([0, 1, 2, 3]);
		expect(flat.map((x) => x.piece.pieceId)).toEqual([
			'piece:0:heading:0-8',
			'piece:1:paragraph:10-50',
			'piece:2:fallback',
			'piece:3:paragraph:60-200',
		]);
		expect(flat[2]?.piece.sourceBlock).toBeUndefined();
		for (const { chunk, piece } of flat) {
			expect(chunk.text.slice(piece.chunkStart, piece.chunkEnd)).toBe(piece.text);
		}
	});

	it('preserves indentation and line breaks when an exact-code block exceeds targetMaxWords', () => {
		const codeLines = Array.from({ length: 30 }, (_, i) => `    const item_${i} = ${i} + 1;`);
		const md = ['```ts', ...codeLines, '```'].join('\n');
		const chunks = chunkSections(extractSections(md, { ...DEFAULT_EXTRACT_OPTIONS, codeBlocks: 'exact' }), 'code.md');
		expect(chunks.length).toBeGreaterThanOrEqual(2);
		for (const chunk of chunks) {
			for (const line of chunk.text.split('\n')) {
				expect(line.startsWith('    const item_')).toBe(true);
			}
			expect(chunk.pieces.every((p) => p.sourceBlock?.kind === 'code' && p.sourceBlock.codeMode === 'exact')).toBe(true);
		}
	});

	it('rebases provenance across splits containing surrogate-pair emoji and preserves newline boundary when merging exact code with prose', () => {
		const emojiSentence = (p: string): string => `${words(28, p)} a🌍b end.`;
		const longEmoji = `${emojiSentence('a')} ${emojiSentence('b')} ${emojiSentence('c')}`;
		const emojiChunks = chunkSections(extractSections(longEmoji, DEFAULT_EXTRACT_OPTIONS), 'emoji.md');
		expect(emojiChunks.length).toBe(2);
		for (const c of emojiChunks) {
			for (const piece of c.pieces) {
				expect(piece.provenance.status).toBe('mapped');
				expect(isValidProvenance(piece.provenance, piece.text.length)).toBe(true);
			}
		}

		const mixedMd = 'Lead prose.\n\n```py\n    x = 1\n```\n\nTrail prose.';
		const mixedChunks = chunkSections(extractSections(mixedMd, { ...DEFAULT_EXTRACT_OPTIONS, codeBlocks: 'exact' }), 'mix.md');
		expect(mixedChunks).toHaveLength(1);
		expect(mixedChunks[0]?.text).toBe('Lead prose.\n    x = 1\nTrail prose.');
		for (const piece of mixedChunks[0]?.pieces ?? []) {
			expect(mixedChunks[0]?.text.slice(piece.chunkStart, piece.chunkEnd)).toBe(piece.text);
		}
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

describe('syntheticStructuralJoinOffsets', () => {
	it('identifies synthetic join spaces between paragraphs, list items, and across excluded blocks while ignoring ordinary spaces', () => {
		const md = [
			'First para.',
			'',
			'- first item',
			'  continuation line',
			'- second item',
			'',
			'```ts',
			'const excluded = true;',
			'```',
			'',
			'Trailing para.',
		].join('\n');
		const [chunk] = chunkSections(extractSections(md, { ...DEFAULT_EXTRACT_OPTIONS, lists: true, codeBlocks: 'skip' }), 'n.md');
		expect(chunk).toBeDefined();
		if (!chunk) return;

		// Continuation list item marks chunk provenance failed, yet pieces still locate every structural join.
		expect(chunk.provenance?.status).toBe('failed');
		const joins = [...syntheticStructuralJoinOffsets(chunk)].sort((a, b) => a - b);
		expect(joins.map((pos) => chunk.text.slice(pos - 5, pos + 6))).toEqual([
			'para. first',
			' line secon',
			' item Trail',
		]);
		// Ordinary word spaces inside pieces are not marked.
		expect(syntheticStructuralJoinOffsets(chunk).has(chunk.text.indexOf('para.') - 1)).toBe(false);
		expect(syntheticStructuralJoinOffsets(chunk).has(chunk.text.indexOf('continuation') - 1)).toBe(false);
	});

	it('does not mark spaces between split parts of the same paragraph or inside exact code', () => {
		const longPara = `${words(35, 'a')}. ${words(35, 'b')}.`;
		const [sameParaChunk] = chunkSections(
			extractSections(longPara, DEFAULT_EXTRACT_OPTIONS),
			'long.md',
			{ minWords: 50, targetMaxWords: 60, hardCapWords: 120 },
		);
		expect(sameParaChunk).toBeDefined();
		if (sameParaChunk) {
			expect(sameParaChunk.pieces).toHaveLength(2);
			expect(sameParaChunk.pieces[0]?.pieceId).toBe(sameParaChunk.pieces[1]?.pieceId);
			expect(syntheticStructuralJoinOffsets(sameParaChunk).size).toBe(0);
		}

		const exactMd = 'Lead prose.\n\n```ts\n    const  x = 1;\n```\n\nTrail prose.';
		const [mixed] = chunkSections(extractSections(exactMd, { ...DEFAULT_EXTRACT_OPTIONS, codeBlocks: 'exact' }), 'code.md');
		expect(mixed).toBeDefined();
		if (mixed) {
			expect(syntheticStructuralJoinOffsets(mixed).size).toBe(0);
		}
	});

	it('handles legacy provenance-only chunks and refuses to guess when metadata is absent', () => {
		const md = 'Alpha one.\n\nBravo two.';
		const [extracted] = chunkSections(extractSections(md, DEFAULT_EXTRACT_OPTIONS), 'n.md');
		expect(extracted).toBeDefined();
		if (!extracted) return;

		const legacyMapped = { ...extracted };
		delete (legacyMapped as { pieces?: unknown }).pieces;
		const legacyJoins = [...syntheticStructuralJoinOffsets(legacyMapped)];
		expect(legacyJoins).toEqual(['Alpha one.'.length]);

		const unowned = {
			...legacyMapped,
			provenance: { status: 'failed' as const, spans: [], failure: 'missing' },
		};
		expect(syntheticStructuralJoinOffsets(unowned).size).toBe(0);
	});
});
