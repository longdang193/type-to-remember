import { describe, expect, it } from 'vitest';
import { chunkSections } from '../../core/chunk/chunk';
import { DEFAULT_DAY_STARTS_AT, DEFAULT_EXTRACT_OPTIONS, DEFAULT_MATCH_OPTIONS, DEFAULT_THRESHOLDS } from '../../core/defaults';
import { extractSections } from '../../core/extract/extract';
import type { ExtractOptions } from '../../core/types';
import { createLineSession } from '../../modes/line/session';
import type { LineSessionDeps } from '../../modes/line/session';
import { buildInlineDocument, parseSourceBlocks, scanInlineStyles } from './inline-document';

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

	it('preserves hard line breaks, inline styles, and excluded inline math gaps without dropping characters', () => {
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

		const allSlices = para.segments.flatMap((seg) => seg.slices);
		expect(allSlices.map((s) => s.text).join('')).toBe('Area is here next done now.');
		expect(allSlices.some((s) => s.text.includes('is') && s.style.strong)).toBe(true);
		expect(allSlices.some((s) => s.text.includes('here') && s.style.em)).toBe(true);
		expect(allSlices.some((s) => s.text.includes('next') && s.style.link)).toBe(true);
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

	it('returns a detectable fallback when provenance fails (e.g. HTML or eligible list items)', () => {
		const mdHtml = 'Paragraph with <span>inline html</span> here.';
		const sessionHtml = makeSession(mdHtml);
		expect(buildInlineDocument(sessionHtml.document(), new Map([['note.md', mdHtml]])).status).toBe('fallback');

		const mdList = '- first item\n- second item';
		const sessionList = makeSession(mdList, 'note.md', { lists: true });
		expect(buildInlineDocument(sessionList.document(), new Map([['note.md', mdList]])).status).toBe('fallback');
	});

	it('handles duplicate headings and paragraphs at distinct source positions', () => {
		const md = '# Repeat\n\nSame sentence.\n\n# Repeat\n\nSame sentence.';
		const session = makeSession(md);
		const result = buildInlineDocument(session.document(), new Map([['note.md', md]]));
		expect(result.status).toBe('ready');
		if (result.status !== 'ready') return;
		const blocks = result.sections[0]?.blocks ?? [];
		expect(blocks).toHaveLength(4);
		expect(blocks.every((b) => (b as { segments: unknown[] }).segments.length > 0)).toBe(true);
		expect(blocks[0]?.sourceStart).not.toBe(blocks[2]?.sourceStart);
		expect(blocks[1]?.sourceStart).not.toBe(blocks[3]?.sourceStart);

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
			'Das ist z. B. ein langer Satz mit und Dr. Müller bzw. Frau Groß 🌍.',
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

	it('scans nested inline emphasis and links accurately', () => {
		const ranges = scanInlineStyles('[**bold** text](https://example.test)', 0);
		expect(ranges.some((r) => r.style.link && r.style.strong)).toBe(true);
		expect(ranges.some((r) => r.style.link && !r.style.strong)).toBe(true);
	});
});
