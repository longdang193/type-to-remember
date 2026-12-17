import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chunkSections } from '../../core/chunk/chunk';
import type { ExtractedChunk } from '../../core/chunk/chunk';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_EXTRACT_OPTIONS, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import { extractSections } from '../../core/extract/extract';
import type { ExtractedSection } from '../../core/extract/pieces';
import type { ExtractOptions } from '../../core/types';
import { createLineSession } from '../../modes/line/session';
import type { LineDocumentChunk, LineSessionDeps } from '../../modes/line/session';
import { layoutLiteralLines } from '../../core/chunk/lines';
import { evaluateLine } from '../../core/match/match';
import { buildInlineDocument, parseSourceBlocks, scanInlineStyles } from './inline-document';
import { focusedAttemptContent } from '../../modes/line/focused-attempt';
import { isTypeableInlineBlock } from './inline-controls';

const opts = (over: Partial<ExtractOptions> = {}): ExtractOptions => ({ ...DEFAULT_EXTRACT_OPTIONS, ...over });

function makeDeps(): LineSessionDeps {
	let ms = Date.UTC(2026, 9, 22, 10, 0, 0);
	let ids = 0;
	return {
		now: () => {
			ms += 500;
			return ms;
		},
		newId: () => `s-${++ids}`,
		tzOffsetMinutes: () => 60,
	};
}

function makeSession(markdown: string, notePath = 'note.md', extractOver: Partial<ExtractOptions> = {}) {
	const chunks = chunkSections(extractSections(markdown, opts(extractOver)), notePath);
	return createLineSession(
		chunks,
		{
			preset: { kind: 'none' },
			layout: { kind: 'words' },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note',
			level: 1,
		},
		makeDeps(),
	);
}

describe('parseSourceBlocks', () => {
	it('retains H1-H6, paragraphs, code, query, math, quotes, callouts, lists, tables, images, and hr in order while hiding frontmatter and comments', () => {
		const md = [
			'---',
			'title: Demo',
			'---',
			'<!-- hidden html -->',
			'# H1',
			'',
			'Intro paragraph.',
			'',
			'## H2',
			'### H3',
			'#### H4',
			'##### H5',
			'###### H6',
			'',
			'%% obsidian comment %%',
			'',
			'```ts',
			'const a = 1;',
			'```',
			'',
			'```dataview',
			'TABLE file.name',
			'```',
			'',
			'$$',
			'x^2 + y^2',
			'$$',
			'',
			'> [!note] Note',
			'> Callout body',
			'',
			'> Quote body',
			'',
			'- item one',
			'  continuation',
			'- item two',
			'',
			'| A | B |',
			'| --- | --- |',
			'| 1 | 2 |',
			'',
			'![pic](img.png)',
			'',
			'---',
		].join('\n');

		const blocks = parseSourceBlocks(md, 'note.md');
		expect(blocks.map((b) => (b.kind === 'heading' ? `h${b.level}` : b.kind))).toEqual([
			'heading',
			'paragraph',
			'heading',
			'heading',
			'heading',
			'heading',
			'heading',
			'code',
			'code',
			'math',
			'callout',
			'quote',
			'list',
			'table',
			'image',
			'hr',
		].map((kind, i) => (kind === 'heading' ? `h${(blocks[i] as { level: number }).level}` : kind)));

		const codeBlocks = blocks.filter((b) => b.kind === 'code');
		expect(codeBlocks[0]).toMatchObject({ language: 'ts', isQuery: false });
		expect(codeBlocks[1]).toMatchObject({ language: 'dataview', isQuery: true });
		expect(blocks.some((b) => b.rawMarkdown.includes('hidden html') || b.rawMarkdown.includes('obsidian comment') || b.rawMarkdown.includes('title: Demo'))).toBe(false);
	});
});

describe('buildInlineDocument', () => {
	it('keeps a focused paragraph mapped to its source block when it follows a typed heading', () => {
		const md = '# Networking\n\n## TCP\n\nFirst sentence. Second sentence.';
		const chunks = chunkSections(extractSections(md, opts()), 'note.md');
		const config = {
			preset: { kind: 'none' as const },
			layout: { kind: 'words' as const },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note' as const,
			level: 1 as const,
		};
		const main = createLineSession(chunks, config, makeDeps());
		const mainDoc = buildInlineDocument(main.document(), new Map([['note.md', md]]));
		expect(mainDoc.status).toBe('ready');
		if (mainDoc.status !== 'ready') return;
		const target = mainDoc.markers.find((anchor) => anchor.blockKind === 'paragraph' && anchor.sentenceIndex === 0);
		expect(target?.text).toBe('First sentence.');
		if (!target) return;

		const focused = focusedAttemptContent(chunks, main.document(), target);
		expect(focused?.chunks[0]?.text).toBe('First sentence. Second sentence.');
		if (!focused) return;
		const projection = createLineSession(focused.chunks, config, makeDeps());
		const focusedDoc = buildInlineDocument(projection.document(), new Map([['note.md', md]]));
		expect(focusedDoc.status).toBe('ready');
		if (focusedDoc.status !== 'ready') return;

		const heading = focusedDoc.sections[0]?.blocks.find((block) => block.kind === 'heading' && block.level === 1);
		const paragraph = focusedDoc.sections[0]?.blocks.find((block) => block.kind === 'paragraph');
		expect(heading).toMatchObject({ kind: 'heading', rawMarkdown: '# Networking', segments: [] });
		expect(paragraph?.kind).toBe('paragraph');
		if (paragraph?.kind !== 'paragraph') return;
		expect(paragraph.segments.flatMap((segment) => segment.slices).map((slice) => slice.text).join('')).toContain('First sentence. Second sentence.');
		expect(focusedDoc.markers.some((anchor) => anchor.text === 'First sentence.' && anchor.blockKind === 'paragraph')).toBe(true);

		const secondTarget = mainDoc.markers.find((anchor) => anchor.blockKind === 'paragraph' && anchor.sentenceIndex === 1);
		expect(secondTarget?.text).toBe('Second sentence.');
		if (!secondTarget) return;
		const secondFocused = focusedAttemptContent(chunks, main.document(), secondTarget);
		if (!secondFocused) return;
		const secondProjection = createLineSession(secondFocused.chunks, config, makeDeps());
		const secondDoc = buildInlineDocument(secondProjection.document(), new Map([['note.md', md]]));
		expect(secondDoc.status).toBe('ready');
		if (secondDoc.status !== 'ready') return;
		const secondParagraph = secondDoc.sections[0]?.blocks.find((block) => block.kind === 'paragraph');
		expect(secondParagraph?.kind).toBe('paragraph');
		if (secondParagraph?.kind !== 'paragraph') return;
		expect(secondParagraph.leadingText).toBe('First sentence.');
	});

	it('keeps the complete source prefix before a focused sentence in a real Markdown paragraph', () => {
		const md = [
			'---',
			'type-to-remember: true',
			'---',
			'',
			'# Networking',
			'',
			'## TCP',
			'',
			'TEST is a **connection-oriented** protocol. It uses a three-way handshake: SYN, SYN-ACK, then ACK, so both sides agree on initial sequence numbers before any data flows. See [[UDP|the other protocol]] for contrast.',
			'',
			'- Reliable delivery through acknowledgements',
			'- Ordered delivery through sequence numbers',
			'- Congestion control to protect the network',
		].join('\n');
		const chunks = chunkSections(extractSections(md, opts()), 'note.md');
		const config = {
			preset: { kind: 'none' as const },
			layout: { kind: 'words' as const },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note' as const,
			level: 1 as const,
		};
		const main = createLineSession(chunks, config, makeDeps());
		const mainDoc = buildInlineDocument(main.document(), new Map([['note.md', md]]));
		expect(mainDoc.status).toBe('ready');
		if (mainDoc.status !== 'ready') return;
		const target = mainDoc.markers.find((anchor) => anchor.blockKind === 'paragraph' && anchor.text.startsWith('It uses'));
		expect(target).toBeDefined();
		if (!target) return;

		const focused = focusedAttemptContent(chunks, main.document(), target);
		expect(focused).not.toBeNull();
		if (!focused) return;
		expect((focused.chunks[0] as ExtractedChunk).pieces[0]?.focusedPrefixText).toBe('TEST is a connection-oriented protocol. ');
		const projection = createLineSession(focused.chunks, config, makeDeps());
		const result = buildInlineDocument(projection.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;
		const paragraph = result.sections.flatMap((section) => section.blocks).find((block) => block.kind === 'paragraph');
		expect(paragraph?.kind).toBe('paragraph');
		if (paragraph?.kind !== 'paragraph') return;
		expect(paragraph.leadingText).toBe('TEST is a connection-oriented protocol.');
	});

	it('maps headings and paragraphs once in source order with excluded blocks in place', () => {
		const md = [
			'# Heading One',
			'',
			'First paragraph here.',
			'',
			'```ts',
			'const excluded = true;',
			'```',
			'',
			'Second paragraph here.',
		].join('\n');
		const session = makeSession(md, 'note.md', { lists: false, quotes: false, callouts: false });
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'code', 'paragraph']);

		const h1 = blocks[0];
		const p1 = blocks[1];
		const p2 = blocks[3];
		if (h1?.kind !== 'heading' || p1?.kind !== 'paragraph' || p2?.kind !== 'paragraph') throw new Error('Expected heading and paragraphs');

		expect(h1.level).toBe(1);
		expect(h1.segments.map((s) => s.slices.map((x) => x.text).join('')).join('')).toBe('Heading One');
		expect(p1.segments.map((s) => s.slices.map((x) => x.text).join('')).join('')).toBe('First paragraph here. ');
		expect(p1.segments[0]?.slices.at(-1)?.synthetic).toBe(true);
		expect(p2.segments.map((s) => s.slices.map((x) => x.text).join('')).join('')).toBe('Second paragraph here.');
	});

	it('preserves hard line breaks, inline styles, and excluded inline gaps without dropping characters', () => {
		const md = 'Area **is** $a^2$ *here*  \n[next](https://example.test) ~~done~~ ==now==.';
		const session = makeSession(md, 'note.md');
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const para = result.sections[0]?.blocks[0];
		if (para?.kind !== 'paragraph') throw new Error('Expected paragraph');
		expect(para.segments.length).toBeGreaterThanOrEqual(3);
		expect(para.segments[0]?.trailingGap?.rawMarkdown).toBe('$a^2$');
		expect(para.segments.some((seg) => seg.hardBreakAfter)).toBe(true);
		expect(para.segments.some((seg) => seg.leadingGap?.rawMarkdown === '[next](https://example.test)')).toBe(true);

		const allSlices = para.segments.flatMap((seg) => seg.slices);
		expect(allSlices.map((s) => s.text).join('')).toBe('Area is here done now.');
		expect(allSlices.some((s) => s.text.includes('is') && s.style.strong)).toBe(true);
		expect(allSlices.some((s) => s.text.includes('here') && s.style.em)).toBe(true);
		expect(allSlices.some((s) => s.text.includes('done') && s.style.del)).toBe(true);
		expect(allSlices.some((s) => s.text.includes('now') && s.style.mark)).toBe(true);
	});

	it('keeps unselected blocks read-only when practising a subset of chunks', () => {
		const unselectedWords = Array.from({ length: 35 }, (_, i) => `word${i}`).join(' ');
		const selectedWords = Array.from({ length: 35 }, (_, i) => `next${i}`).join(' ');
		const md = [
			'# First',
			'',
			`${unselectedWords}.`,
			'',
			'# Second',
			'',
			`${selectedWords}.`,
		].join('\n');
		const allChunks = chunkSections(extractSections(md, opts()), 'note.md');
		expect(allChunks.length).toBe(2);
		const onlySecond = allChunks.slice(-1);
		const session = createLineSession(
			onlySecond,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'heading', 'paragraph']);
		expect((blocks[0] as { segments: unknown[] }).segments).toHaveLength(0);
		expect((blocks[1] as { segments: unknown[] }).segments).toHaveLength(0);
		expect((blocks[2] as { segments: unknown[] }).segments.length).toBeGreaterThan(0);
		expect((blocks[3] as { segments: unknown[] }).segments.length).toBeGreaterThan(0);
	});

	it('keeps incomplete fine provenance inside its semantic container with reduced fidelity instead of whole-note fallback', () => {
		const mdHtml = 'Paragraph with <span>inline html</span> here.';
		const sessionHtml = makeSession(mdHtml);
		const htmlDoc = buildInlineDocument(sessionHtml.document(), new Map([['note.md', mdHtml]]));
		expect(htmlDoc.status).toBe('ready');
		if (htmlDoc.status !== 'ready') return;
		const htmlBlock = htmlDoc.sections[0]?.blocks[0];
		expect(htmlBlock?.kind).toBe('paragraph');
		if (htmlBlock?.kind !== 'paragraph') return;
		expect(htmlBlock.reducedFidelity).toBe(true);
		expect(htmlBlock.segments.flatMap((s) => s.slices).map((s) => s.text).join('')).toBe('Paragraph with inline html here.');
		expect(htmlBlock.segments.flatMap((s) => s.slices).every((s) => s.coarseOnly)).toBe(true);
		expect(htmlDoc.anchors.map((a) => a.text)).toEqual(['Paragraph with inline html here.']);

		const mdList = '- first <span>item</span>\n- second item';
		const sessionList = makeSession(mdList, 'note.md', { lists: true });
		const listDoc = buildInlineDocument(sessionList.document(), new Map([['note.md', mdList]]));
		expect(listDoc.status).toBe('ready');
		if (listDoc.status !== 'ready') return;
		const listBlock = listDoc.sections[0]?.blocks[0];
		expect(listBlock?.kind).toBe('list');
		if (listBlock?.kind !== 'list') return;
		expect(listBlock.reducedFidelity).toBe(true);
		expect(isTypeableInlineBlock(listBlock)).toBe(true);
		expect(listBlock.segments?.flatMap((s) => s.slices).map((s) => s.text).join('')).toBe('first item second item');
		expect(listBlock.segments?.length).toBeGreaterThan(0);
		expect(listBlock.markers?.map((m) => m.text)).toEqual(['first item', 'second item']);
	});

	it('keeps unselected list items read-only', () => {
		const md = 'Intro paragraph.\n\n- first item\n- second item';
		const session = makeSession(md, 'note.md', { lists: false });
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;
		const list = result.sections[0]?.blocks.find((block) => block.kind === 'list');
		expect(list?.kind).toBe('list');
		if (list?.kind !== 'list') return;
		expect(list.segments).toEqual([]);
		expect(isTypeableInlineBlock(list)).toBe(false);
	});

	it('maps selected list items in a note with headings, links, and adjacent paragraphs', () => {
		const md = [
			'# Networking',
			'',
			'## TCP',
			'',
			'TEST is a **connection-oriented** protocol. It uses a three-way handshake: SYN, SYN-ACK, then ACK, so both sides agree on initial sequence numbers before any data flows. See [[UDP|the other protocol]] for contrast.',
			'',
			'- Reliable delivery through acknowledgements',
			'- Ordered delivery through sequence numbers',
			'- Congestion control to protect the network',
			'',
			'## UDP',
			'',
			'TEST2 is connectionless and has no handshake, no ordering and no retransmission, which makes it fast and light. It suits DNS lookups, video calls and games where a late packet is worse than a lost one.',
		].join('\n');
		const session = makeSession(md, 'note.md', { lists: true });
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;
		const list = result.sections[0]?.blocks.find((block) => block.kind === 'list');
		expect(list?.kind).toBe('list');
		if (list?.kind !== 'list') return;
		expect(list.segments?.length).toBeGreaterThan(0);
		expect(list.markers?.length).toBe(3);
		expect(isTypeableInlineBlock(list)).toBe(true);
	});

	it('preserves shared pieceId and blockOccurrence across typing segments of a split list item', () => {
		const md = [
			'- Reliable delivery through acknowledgements',
			'- Ordered delivery through sequence numbers',
			'- Congestion control to protect the network',
		].join('\n');
		const session = makeSession(md, 'note.md', { lists: true });
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const list = result.sections[0]?.blocks.find((block) => block.kind === 'list');
		expect(list?.kind).toBe('list');
		if (list?.kind !== 'list') return;

		// Words layout cuts 15 words into 8 + 7, splitting item 2 across two typing lines/segments.
		expect(list.segments).toHaveLength(4);
		const segText = (idx: number): string => list.segments[idx]?.slices.map((s) => s.text).join('') ?? '';
		expect(segText(0)).toBe('Reliable delivery through acknowledgements ');
		expect(segText(1)).toBe('Ordered delivery through sequence ');
		expect(segText(2)).toBe('numbers ');
		expect(segText(3)).toBe('Congestion control to protect the network');

		expect(list.segments[1]?.pieceId).toBeTruthy();
		expect(list.segments[1]?.pieceId).toBe(list.segments[2]?.pieceId);
		expect(list.segments[1]?.blockOccurrence).toBe(list.segments[2]?.blockOccurrence);
		expect(list.segments[0]?.pieceId).not.toBe(list.segments[1]?.pieceId);
		expect(list.segments[2]?.pieceId).not.toBe(list.segments[3]?.pieceId);

		// Legacy mapped provenance-only chunks (without extracted pieces) still split distinct list items by blockOccurrence.
		const itemTexts = [
			'Reliable delivery through acknowledgements',
			'Ordered delivery through sequence numbers',
			'Congestion control to protect the network',
		];
		const baseChunk = session.document()[0]!.chunk;
		const spans = [];
		let pCursor = 0;
		let fCursor = 0;
		for (let i = 0; i < itemTexts.length; i++) {
			const item = itemTexts[i]!;
			const lineStart = md.indexOf(item);
			spans.push({
				practiceStart: pCursor,
				practiceEnd: pCursor + item.length,
				feedbackStart: fCursor,
				feedbackEnd: fCursor + item.length,
				sourceStart: lineStart,
				sourceEnd: lineStart + item.length,
				block: { occurrence: i, kind: 'list-item' as const },
			});
			pCursor += item.length;
			fCursor += item.length;
			if (i < itemTexts.length - 1) {
				spans.push({
					practiceStart: pCursor,
					practiceEnd: pCursor + 1,
					feedbackStart: fCursor,
					feedbackEnd: fCursor + 1,
					sourceStart: lineStart + item.length,
					sourceEnd: lineStart + item.length,
					block: { occurrence: i, kind: 'list-item' as const },
					synthetic: true,
				});
				pCursor += 1;
				fCursor += 1;
			}
		}
		const legacyChunk = {
			...baseChunk,
			provenance: { status: 'mapped' as const, spans },
		};
		delete (legacyChunk as { pieces?: unknown }).pieces;
		const legacySession = createLineSession(
			[legacyChunk],
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const legacyDoc = buildInlineDocument(legacySession.document(), new Map([['note.md', md]]));
		expect(legacyDoc.status).toBe('ready');
		if (legacyDoc.status !== 'ready') return;
		const legacyList = legacyDoc.sections[0]?.blocks.find((block) => block.kind === 'list');
		if (legacyList?.kind !== 'list') throw new Error('Expected legacy list block');
		expect(legacyList.segments).toHaveLength(4);
		expect(legacyList.segments[1]?.blockOccurrence).toBe(legacyList.segments[2]?.blockOccurrence);
		expect(legacyList.segments[0]?.blockOccurrence).not.toBe(legacyList.segments[1]?.blockOccurrence);
		expect(legacyList.segments[2]?.blockOccurrence).not.toBe(legacyList.segments[3]?.blockOccurrence);
	});

	it('splits long paragraphs without whole-note fallback or repeated-text guessing', () => {
		const sentence = (p: string): string => `${Array.from({ length: 28 }, (_, i) => `${p}${i}`).join(' ')} end.`;
		const repeated = sentence('Rep');
		const md = `${sentence('Alpha')} ${repeated} ${sentence('Beta')} ${repeated}`;
		const session = makeSession(md, 'long.md');
		expect(session.document().length).toBeGreaterThanOrEqual(2);
		const result = buildInlineDocument(session.document(), new Map([['long.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks).toHaveLength(1);
		const para = blocks[0];
		if (para?.kind !== 'paragraph') throw new Error('Expected paragraph');
		expect(para.reducedFidelity).toBeFalsy();
		expect(result.anchors.map((a) => a.text)).toEqual([sentence('Alpha'), repeated, sentence('Beta'), repeated]);
		expect(result.anchors[1]?.sourceStart).not.toBe(result.anchors[3]?.sourceStart);
		expect(result.anchors[3]?.sourceStart).toBe(md.lastIndexOf(repeated));
	});

	it('interleaves unresolved fallback pieces by extraction order with piece-local sentence markers and no invented source positions', () => {
		const md = '# Heading\n\nMapped paragraph.\n\n```ts\nconst skipped = true;\n```\n\nFinal paragraph.';
		const extracted = extractSections(md, opts({ codeBlocks: 'skip' }));
		const hPiece = extracted[0]?.headingPiece;
		const p1 = extracted[0]?.pieces[0];
		const p2 = extracted[0]?.pieces[1];
		if (!hPiece || !p1 || !p2) throw new Error('Expected extracted pieces');

		// Inject an unowned fallback piece between p1 and p2 (without sourceBlock identity).
		const section: ExtractedSection = {
			headingPath: ['Heading'],
			heading: 'Heading',
			paragraphs: [p1.text, 'Fallback one. Fallback two.', p2.text],
			headingPiece: hPiece,
			headingProvenance: hPiece.provenance,
			pieces: [
				{ ...p1, extractionOrder: 1 },
				{
					pieceId: 'unmapped-piece-2',
					extractionOrder: 2,
					text: 'Fallback one. Fallback two.',
					provenance: { status: 'failed', spans: [], failure: 'missing block identity' },
				},
				{ ...p2, extractionOrder: 3 },
			],
		};

		const chunks = chunkSections([section], 'note.md');
		const session = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);

		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;

		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'code', 'fallback', 'paragraph']);

		const fallback = blocks[3];
		if (fallback?.kind !== 'fallback') throw new Error('Expected fallback piece block');
		expect(fallback.pieceId).toBe('unmapped-piece-2');
		expect(fallback.extractionOrder).toBe(2);
		expect(fallback.reducedFidelity).toBe(true);
		expect('sourceStart' in fallback).toBe(false);
		expect(fallback.segments.flatMap((s) => s.slices).filter((s) => !s.synthetic).map((s) => s.text).join('')).toBe('Fallback one. Fallback two.');
		expect(fallback.segments.flatMap((s) => s.slices).every((s) => s.sourceStart === undefined && s.pieceId === 'unmapped-piece-2')).toBe(true);

		expect(fallback.markers).toHaveLength(2);
		expect(fallback.markers[0]).toMatchObject({
			kind: 'piece',
			pieceId: 'unmapped-piece-2',
			localStart: 0,
			localEnd: 'Fallback one.'.length,
			text: 'Fallback one.',
		});
		expect(fallback.markers[1]).toMatchObject({
			kind: 'piece',
			pieceId: 'unmapped-piece-2',
			localStart: 'Fallback one. '.length,
			localEnd: 'Fallback one. Fallback two.'.length,
			text: 'Fallback two.',
		});
		expect('sourceStart' in (fallback.markers[0] ?? {})).toBe(false);

		// Appears once (no duplication).
		const allMarkerTexts = result.markers.map((m) => m.text);
		expect(allMarkerTexts.filter((t) => t === 'Fallback one.')).toHaveLength(1);
	});

	it('keeps exact and comments code inside their original code blocks with literal whitespace and tab conversion', () => {
		const md = [
			'Intro.',
			'',
			'```py',
			'def f():',
			'',
			'\treturn   1',
			'```',
			'',
			'```js',
			'// hello comment',
			'const x = 1;',
			'```',
		].join('\n');

		// Exact code mode with literal line layout.
		const exactChunks = chunkSections(extractSections(md, opts({ codeBlocks: 'exact' })), 'code.md');
		const exactDocChunks: LineDocumentChunk[] = exactChunks.map((chunk, chunkIndex) => {
			const codePiece = chunk.pieces.find((p) => p.sourceBlock?.codeMode === 'exact');
			const lines = codePiece && chunk.pieces.length === 1
				? layoutLiteralLines(chunk.text).map((l, lineIndex) => ({
					id: `${chunkIndex}:${lineIndex}`,
					chunkIndex,
					lineIndex,
					text: l.text,
					status: 'pending' as const,
					typed: '',
					cursor: 0,
					charStates: evaluateLine(l.text, '', DEFAULT_MATCH_OPTIONS),
				}))
				: createLineSession([chunk], {
					preset: { kind: 'none' },
					layout: { kind: 'words' },
					match: DEFAULT_MATCH_OPTIONS,
					thresholds: DEFAULT_THRESHOLDS,
					dayStartsAt: DEFAULT_DAY_STARTS_AT,
					source: 'note',
					level: 1,
				}, makeDeps()).document()[0]!.lines;
			return { chunk, chunkIndex, lines };
		});
		// Build a clean exact-code-only LineDocumentChunk test for the py block.
		const pyMd = '```py\ndef f():\n\n\treturn   1\n```';
		const pyChunk = chunkSections(extractSections(pyMd, opts({ codeBlocks: 'exact' })), 'py.md')[0]!;
		const pyLiteral = layoutLiteralLines(pyChunk.text);
		const pyDoc = buildInlineDocument([{
			chunk: pyChunk,
			chunkIndex: 0,
			lines: pyLiteral.map((l, lineIndex) => ({
				id: `0:${lineIndex}`,
				chunkIndex: 0,
				lineIndex,
				text: l.text,
				status: lineIndex === 0 ? 'active' : 'pending',
				typed: '',
				cursor: 0,
				charStates: evaluateLine(l.text, '', DEFAULT_MATCH_OPTIONS),
			})),
		}], new Map([['py.md', pyMd]]));
		expect(pyDoc.status).toBe('ready');
		if (pyDoc.status !== 'ready') return;
		const pyBlock = pyDoc.sections[0]?.blocks[0];
		expect(pyBlock?.kind).toBe('code');
		if (pyBlock?.kind !== 'code') return;
		expect(pyBlock.codeMode).toBe('exact');
		expect(pyBlock.language).toBe('py');
		expect(pyBlock.segments?.map((s) => s.slices.map((x) => x.text).join(''))).toEqual([
			'def f():',
			'',
			'    return   1',
		]);
		expect(pyBlock.literalLines?.map((l) => l.isEmpty)).toEqual([false, true, false]);
		expect(exactDocChunks.length).toBeGreaterThanOrEqual(1);

		// Comments mode keeps the code container and exposes only eligible comment text.
		const commentsSession = makeSession(md, 'c.md', { codeBlocks: 'comments' });
		const commentsDoc = buildInlineDocument(commentsSession.document(), new Map([['c.md', md]]));
		expect(commentsDoc.status).toBe('ready');
		if (commentsDoc.status !== 'ready') return;
		const blocks = commentsDoc.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'code', 'code']);
		const pyReadonly = blocks[1];
		const jsComments = blocks[2];
		if (pyReadonly?.kind !== 'code' || jsComments?.kind !== 'code') throw new Error('Expected code blocks');
		expect(pyReadonly.segments ?? []).toHaveLength(0);
		expect(jsComments.codeMode).toBe('comments');
		expect(jsComments.segments?.flatMap((s) => s.slices).map((s) => s.text).join('')).toBe('hello comment');
	});

	it('keeps quotes, callouts, and tables in their semantic containers when eligible while keeping block math read-only', () => {
		const md = [
			'> Quote line.',
			'',
			'> [!info] Callout',
			'> Callout line.',
			'',
			'| A | B |',
			'| --- | --- |',
			'| 1 | 2 |',
			'',
			'$$x^2$$',
		].join('\n');
		const session = makeSession(md, 'blocks.md', { quotes: true, callouts: true, tables: true, math: true });
		const doc = buildInlineDocument(session.document(), new Map([['blocks.md', md]]));
		expect(doc.status).toBe('ready');
		if (doc.status !== 'ready') return;

		const blocks = doc.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['quote', 'callout', 'table', 'math']);
		for (const block of blocks) {
			if (block.kind === 'fallback' || block.kind === 'heading' || block.kind === 'paragraph') {
				throw new Error('Expected semantic container block');
			}
			if (block.kind === 'math') {
				expect(isTypeableInlineBlock(block)).toBe(false);
				expect(block.markers ?? []).toHaveLength(0);
			} else {
				expect((block.segments ?? []).length).toBeGreaterThan(0);
				expect((block.markers ?? []).length).toBeGreaterThan(0);
				expect(block.reducedFidelity).toBe(true);
			}
		}
	});

	it('keeps identical fallback pieces independently addressable across reflow and handles legacy chunks without duplication', () => {
		const section: ExtractedSection = {
			headingPath: [],
			heading: null,
			paragraphs: ['Same line. Second line.', 'Same line. Second line.'],
			pieces: [
				{
					pieceId: 'fb-0',
					extractionOrder: 0,
					text: 'Same line. Second line.',
					provenance: { status: 'failed', spans: [], failure: 'no block' },
				},
				{
					pieceId: 'fb-1',
					extractionOrder: 1,
					text: 'Same line. Second line.',
					provenance: { status: 'failed', spans: [], failure: 'no block' },
				},
			],
		};
		const chunks = chunkSections([section], 'fb.md');
		const session = createLineSession(
			chunks,
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const narrow = buildInlineDocument(session.document(), new Map([['fb.md', '']]));
		expect(narrow.status).toBe('ready');
		if (narrow.status !== 'ready') return;
		expect(narrow.markers).toHaveLength(4);
		expect(new Set(narrow.markers.map((m) => m.id)).size).toBe(4);

		session.setLineLayout({ kind: 'width', maxCells: 10 });
		const refit = buildInlineDocument(session.document(), new Map([['fb.md', '']]));
		expect(refit.status).toBe('ready');
		if (refit.status !== 'ready') return;
		expect(refit.markers.map((m) => m.id)).toEqual(narrow.markers.map((m) => m.id));

		// Legacy chunk without pieces or provenance renders once without duplicating source blocks.
		const legacyMd = 'Plain legacy text.';
		const legacySession = createLineSession(
			[{
				id: 'legacy-0',
				notePath: 'legacy.md',
				headingPath: [],
				text: legacyMd,
				wordCount: 3,
				keyTerms: [],
				contentHash: 'h',
				index: 0,
			}],
			{
				preset: { kind: 'none' },
				layout: { kind: 'words' },
				match: DEFAULT_MATCH_OPTIONS,
				thresholds: DEFAULT_THRESHOLDS,
				dayStartsAt: DEFAULT_DAY_STARTS_AT,
				source: 'note',
				level: 1,
			},
			makeDeps(),
		);
		const legacyDoc = buildInlineDocument(legacySession.document(), new Map([['legacy.md', legacyMd]]));
		expect(legacyDoc.status).toBe('ready');
		if (legacyDoc.status !== 'ready') return;
		expect(legacyDoc.sections[0]?.blocks).toHaveLength(1);
		expect(legacyDoc.sections[0]?.blocks[0]?.kind).toBe('fallback');
	});

	it('handles duplicate headings and paragraphs at distinct source positions', () => {
		const md = '# Repeat\n\nSame sentence.\n\n# Repeat\n\nSame sentence.';
		const session = makeSession(md);
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;
		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks).toHaveLength(4);
		expect(blocks.every((b) => b.kind !== 'fallback' && (b as { segments: unknown[] }).segments.length > 0)).toBe(true);
		const b0 = blocks[0];
		const b1 = blocks[1];
		const b2 = blocks[2];
		const b3 = blocks[3];
		if (!b0 || b0.kind === 'fallback' || !b1 || b1.kind === 'fallback' || !b2 || b2.kind === 'fallback' || !b3 || b3.kind === 'fallback') {
			throw new Error('Expected source blocks');
		}
		expect(b0.sourceStart).not.toBe(b2.sourceStart);
		expect(b1.sourceStart).not.toBe(b3.sourceStart);

		expect(result.anchors.map((a) => a.text)).toEqual(['Repeat', 'Same sentence.', 'Repeat', 'Same sentence.']);
		expect(new Set(result.anchors.map((a) => a.id)).size).toBe(4);
		expect(result.anchors[0]?.blockOccurrence).not.toBe(result.anchors[2]?.blockOccurrence);
		expect(result.anchors[1]?.blockOccurrence).not.toBe(result.anchors[3]?.blockOccurrence);
	});

	it('creates German/Unicode sentence anchors across inline math gaps and preserves identity across reflow', () => {
		const md = [
			'Das ist z. B. ein **langer** Satz mit $x^2$ und Dr. Müller bzw. Frau Groß 🌍.',
			'',
			'Zweiter Satz hier! Zweiter Satz hier!',
		].join('\n');
		const session = makeSession(md, 'de.md');
		const narrow = buildInlineDocument(session.document(), new Map([['de.md', md]]));
		expect(narrow.status).toBe('ready');
		if (narrow.status !== 'ready') return;

		expect(narrow.anchors.map((a) => a.text)).toEqual([
			'Das ist z. B. ein langer Satz mit und Dr. Müller bzw. Frau Groß.',
			'Zweiter Satz hier!',
			'Zweiter Satz hier!',
		]);
		expect(narrow.anchors[0]?.ranges.length).toBeGreaterThanOrEqual(2);
		expect(narrow.anchors[1]?.id).not.toBe(narrow.anchors[2]?.id);
		expect(narrow.anchors[1]?.sourceStart).not.toBe(narrow.anchors[2]?.sourceStart);

		// Reflow to wide lines: anchor IDs and source offsets remain identical while rendered ranges update.
		session.setLineLayout({ kind: 'width', maxCells: 200, spaceCells: 1.5 });
		const wide = buildInlineDocument(session.document(), new Map([['de.md', md]]));
		expect(wide.status).toBe('ready');
		if (wide.status !== 'ready') return;

		expect(wide.anchors.map((a) => ({ id: a.id, sourceStart: a.sourceStart, sourceEnd: a.sourceEnd, text: a.text }))).toEqual(
			narrow.anchors.map((a) => ({ id: a.id, sourceStart: a.sourceStart, sourceEnd: a.sourceEnd, text: a.text })),
		);
		// Second paragraph now fits on one visual line instead of wrapping, yet keeps the same anchor IDs.
		expect(wide.anchors[1]?.ranges[0]?.lineId).toBe(wide.anchors[2]?.ranges[0]?.lineId);
		expect(wide.anchors[1]?.ranges[0]?.segmentCharStart).toBe(0);
		expect(wide.anchors[2]?.ranges[0]?.segmentCharStart).toBe(19);
	});

	it('scans nested inline emphasis while excluding read-only links and keeping inline code literal', () => {
		const linkRanges = scanInlineStyles('[**bold** text](https://example.test)', 0);
		expect(linkRanges).toEqual([]);

		const nestedRanges = scanInlineStyles('**bold *italic* end** and `a*b`', 0);
		expect(nestedRanges.some((r) => r.style.strong && r.style.em)).toBe(true);
		expect(nestedRanges.some((r) => r.style.strong && !r.style.em)).toBe(true);
		expect(nestedRanges.some((r) => !r.style.strong && !r.style.em)).toBe(true);
	});

	it('covers every eligible non-empty line in multiline exact-code marker ranges', () => {
		const md = '```ts\nconst a = 1;\n\nconst b = 2;\nconst c = 3;\n```';
		const chunk = chunkSections(extractSections(md, opts({ codeBlocks: 'exact' })), 'code.md')[0]!;
		const literal = layoutLiteralLines(chunk.text);
		const doc = buildInlineDocument([{
			chunk,
			chunkIndex: 0,
			lines: literal.map((l, lineIndex) => ({
				id: `0:${lineIndex}`,
				chunkIndex: 0,
				lineIndex,
				text: l.text,
				status: lineIndex === 0 ? 'active' : 'pending',
				typed: '',
				cursor: 0,
				charStates: evaluateLine(l.text, '', DEFAULT_MATCH_OPTIONS),
			})),
		}], new Map([['code.md', md]]));

		expect(doc.status).toBe('ready');
		if (doc.status !== 'ready') return;
		const codeBlock = doc.sections[0]?.blocks[0];
		expect(codeBlock?.kind).toBe('code');
		if (codeBlock?.kind !== 'code') return;

		expect(codeBlock.markers).toHaveLength(1);
		const marker = codeBlock.markers?.[0];
		expect(marker?.ranges.map((r) => ({
			lineIndex: r.lineIndex,
			lineCharStart: r.lineCharStart,
			lineCharEnd: r.lineCharEnd,
		}))).toEqual([
			{ lineIndex: 0, lineCharStart: 0, lineCharEnd: 'const a = 1;'.length },
			{ lineIndex: 2, lineCharStart: 0, lineCharEnd: 'const b = 2;'.length },
			{ lineIndex: 3, lineCharStart: 0, lineCharEnd: 'const c = 3;'.length },
		]);
	});

	it('keeps inline paragraph/list segments seamless and code markers visible in styles.css', () => {
		const css = readFileSync(resolve(process.cwd(), 'styles.css'), 'utf8');
		const inlineDocBlock = css.match(/\.ttr-lines\.ttr-inline-doc\s*\{[^}]*\}/)?.[0] ?? '';
		expect(inlineDocBlock).toContain('--ttr-word-space: normal;');

		const blockGutterRule = css.match(/\.ttr-inline-doc\s+\.ttr-doc-block:not\(\.ttr-doc-readonly,\s*\.ttr-doc-hr\)\s*\{[^}]*\}/)?.[0] ?? '';
		expect(blockGutterRule).toContain('padding-left: 1.75rem;');

		const promptResetRule = css.match(/\.ttr-inline-doc\s+\.ttr-doc-block\s+\.ttr-prompt,\s*\.ttr-practice\s+\.ttr-inline-doc\s+\.ttr-doc-block\s+\.ttr-inline-input\s*\{[^}]*\}/)?.[0] ?? '';
		expect(promptResetRule).toContain('padding-inline: 0;');
		expect(promptResetRule).toContain('border-inline-width: 0;');

		const codeBlockRule = css.match(/\.ttr-doc-code\s*\{[^}]*\}/)?.[0] ?? '';
		expect(codeBlockRule).toContain('overflow-x: auto;');
		expect(codeBlockRule).toContain('white-space: pre;');
		expect(codeBlockRule).toContain('padding-block:');

		const codePromptRule = css.match(/\.ttr-doc-code\s+\.ttr-prompt\s*\{[^}]*\}/)?.[0] ?? '';
		expect(codePromptRule).toContain('white-space: pre;');
	});

	it('places leading, internal, and trailing read-only gaps on paragraphs, headings, and lists without duplicating or losing context', () => {
		const md = [
			'# 🎉 Title [ref](a.md)',
			'',
			'[Docs](docs.md) First prose word [[Note|Alias]] second word. End [tail](tail.md)',
			'',
			'[Only Link](only.md)',
			'',
			'🎉 🔥',
			'',
			'- [Read-only item](item.md)',
			'- 📌 Typeable **item** with <https://example.org> end 🎉',
		].join('\n');

		const session = makeSession(md, 'folder/source.md', { lists: true });
		const doc = buildInlineDocument(session.document(), new Map([['folder/source.md', md]]));
		expect(doc.status).toBe('ready');
		if (doc.status !== 'ready') return;

		const blocks = doc.sections[0]?.blocks ?? [];
		expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'paragraph', 'paragraph', 'list']);

		const h1 = blocks[0];
		if (h1?.kind !== 'heading') throw new Error('Expected heading');
		expect(h1.segments[0]?.leadingGap).toEqual({ kind: 'gap', rawMarkdown: '🎉', notePath: 'folder/source.md' });
		expect(h1.segments.at(-1)?.trailingGap).toEqual({ kind: 'gap', rawMarkdown: '[ref](a.md)', notePath: 'folder/source.md' });
		expect(h1.segments.flatMap((s) => s.slices).map((s) => s.text).join('')).toBe('Title');

		const p1 = blocks[1];
		if (p1?.kind !== 'paragraph') throw new Error('Expected paragraph');
		expect(p1.segments[0]?.leadingGap).toEqual({ kind: 'gap', rawMarkdown: '[Docs](docs.md)', notePath: 'folder/source.md' });
		expect(p1.segments.some((s) => s.trailingGap?.rawMarkdown === '[[Note|Alias]]')).toBe(true);
		expect(p1.segments.at(-1)?.trailingGap).toEqual({ kind: 'gap', rawMarkdown: '[tail](tail.md)', notePath: 'folder/source.md' });
		expect(p1.segments.flatMap((s) => s.slices).filter((s) => !s.synthetic).map((s) => s.text).join('')).toBe(
			'First prose word second word. End',
		);

		const pLink = blocks[2];
		const pEmoji = blocks[3];
		if (pLink?.kind !== 'paragraph' || pEmoji?.kind !== 'paragraph') throw new Error('Expected readonly paragraphs');
		expect(pLink.segments).toEqual([]);
		expect(pLink.readonlyOnly).toBe(true);
		expect(isTypeableInlineBlock(pLink)).toBe(false);
		expect(pEmoji.segments).toEqual([]);
		expect(pEmoji.readonlyOnly).toBe(true);
		expect(isTypeableInlineBlock(pEmoji)).toBe(false);

		const list = blocks[4];
		if (list?.kind !== 'list') throw new Error('Expected list');
		expect(list.reducedFidelity).toBeFalsy();
		expect(list.items).toHaveLength(2);
		expect(list.items?.[0]?.segments).toEqual([]);
		expect(list.items?.[0]?.rawBody).toBe('[Read-only item](item.md)');
		expect(list.items?.[1]?.segments[0]?.leadingGap?.rawMarkdown).toBe('📌');
		expect(list.items?.[1]?.segments.some((s) => s.trailingGap?.rawMarkdown === '<https://example.org>')).toBe(true);
		expect(list.items?.[1]?.segments.at(-1)?.trailingGap?.rawMarkdown).toBe('🎉');
	});

	it('preserves read-only gaps across layout line breaks and focused sentence jumps without reintroducing excluded text in fallback', () => {
		const md = [
			'[Lead](lead.md) One two three four five six $x$ seven eight. [Bridge](mid.md) Final sentence.',
			'',
			'Intro <span>html</span> and [excluded](skip.md) end.',
		].join('\n');
		const chunks = chunkSections(extractSections(md, opts()), 'note.md');
		const config = {
			preset: { kind: 'none' as const },
			layout: { kind: 'words' as const },
			match: DEFAULT_MATCH_OPTIONS,
			thresholds: DEFAULT_THRESHOLDS,
			dayStartsAt: DEFAULT_DAY_STARTS_AT,
			source: 'note' as const,
			level: 1 as const,
		};
		const session = createLineSession(chunks, config, makeDeps());
		const doc = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(doc.status).toBe('ready');
		if (doc.status !== 'ready') return;

		const p0 = doc.sections[0]?.blocks[0];
		if (p0?.kind !== 'paragraph') throw new Error('Expected first paragraph');
		// $x$ sits right around the Words line boundary and must still attach as a gap.
		expect(p0.segments.some((s) => s.trailingGap?.rawMarkdown === '$x$')).toBe(true);
		expect(p0.segments.some((s) => s.trailingGap?.rawMarkdown === '[Bridge](mid.md)')).toBe(true);

		// Jump to "Final sentence." and verify leadingPrefixParts keeps [Lead], the typed sentence, and [Bridge].
		const target = doc.markers.find((m) => m.text === 'Final sentence.');
		expect(target).toBeDefined();
		if (!target) return;
		const focused = focusedAttemptContent(chunks, session.document(), target);
		expect(focused).not.toBeNull();
		if (!focused) return;
		const focusedSession = createLineSession(focused.chunks, config, makeDeps());
		const focusedDoc = buildInlineDocument(focusedSession.document(), new Map([['note.md', md]]));
		expect(focusedDoc.status).toBe('ready');
		if (focusedDoc.status !== 'ready') return;
		const focusedP0 = focusedDoc.sections[0]?.blocks[0];
		if (focusedP0?.kind !== 'paragraph') throw new Error('Expected focused paragraph');
		expect(focusedP0.leadingPrefixParts).toEqual([
			{ kind: 'gap', gap: { kind: 'gap', rawMarkdown: '[Lead](lead.md)', notePath: 'note.md' } },
			{ kind: 'text', text: 'One two three four five six ' },
			{ kind: 'gap', gap: { kind: 'gap', rawMarkdown: '$x$', notePath: 'note.md' } },
			{ kind: 'text', text: 'seven eight. ' },
			{ kind: 'gap', gap: { kind: 'gap', rawMarkdown: '[Bridge](mid.md)', notePath: 'note.md' } },
		]);
		expect(focusedP0.segments[0]?.leadingGap).toBeUndefined();

		// Tier 2 local fallback paragraph must never reintroduce excluded link text into typing slices.
		const p1 = doc.sections[0]?.blocks[1];
		if (p1?.kind !== 'paragraph') throw new Error('Expected fallback paragraph');
		expect(p1.reducedFidelity).toBe(true);
		const p1Text = p1.segments.flatMap((s) => s.slices).map((s) => s.text).join('');
		expect(p1Text).toBe('Intro html and end.');
		expect(p1Text).not.toContain('excluded');
	});
});
