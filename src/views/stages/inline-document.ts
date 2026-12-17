import type { ChunkPiece, CoarseSourceBlock, ExtractedChunk } from '../../core/chunk/chunk';
import { layoutLiteralLines } from '../../core/chunk/lines';
import type { LiteralLayoutLine } from '../../core/chunk/lines';
import { stripFrontmatter } from '../../core/extract/frontmatter';
import { ESCAPABLE, extractReadonlyInlineGap, matchReadonlyInlineAt, simplifyInline, stripInlineComments } from '../../core/extract/inline';
import { failedProvenance, findClosingEmphasis, isValidProvenance, mapInlineProvenance } from '../../core/provenance';
import { buildBlockSentenceAnchors, segmentSentences } from '../../core/sentence-anchors';
import type { SentenceAnchor, SentenceRenderedRange } from '../../core/sentence-anchors';
import type { Chunk, CodeBlockMode, ProvenanceMap, ProvenanceSpan } from '../../core/types';
import type { LineDocumentChunk, LineDocumentLine } from '../../modes/line/session';

export type { SentenceAnchor, SentenceRenderedRange } from '../../core/sentence-anchors';

const QUERY_LANGUAGES = new Set(['dataview', 'dataviewjs', 'query', 'tasks', 'base']);

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/;
const HORIZONTAL_RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FOOTNOTE_DEFINITION = /^\s{0,3}\[\^[^\]]+\]:/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const QUOTE_PREFIX = /^\s*(?:>\s?)+/;
const CALLOUT_HEAD = /^\[![\w-]+\][+-]?/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TASK_MARKER = /^\[[ xX/-]\]\s+/;
const CONTINUATION = /^(?:\s{2,}|\t)\S/;
const HARD_BREAK_GAP = /^ {2,}\r?\n[ \t]*$/;

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface InlineCharStyle {
	strong?: boolean;
	em?: boolean;
	del?: boolean;
	mark?: boolean;
	link?: boolean;
}

export interface InlineTextSlice {
	kind: 'text';
	lineId: string;
	chunkIndex: number;
	lineIndex: number;
	/** Half-open Unicode code-point offsets within the parent LineDocumentLine. */
	charStart: number;
	charEnd: number;
	/** Half-open UTF-16 offsets in raw source Markdown when block ownership is known. */
	sourceStart?: number;
	sourceEnd?: number;
	blockOccurrence?: number;
	/** True when block ownership is known without exact character provenance. */
	coarseOnly?: boolean;
	/** Piece identity and local UTF-16 offsets when rendered in a fallback piece. */
	pieceId?: string;
	pieceLocalStart?: number;
	pieceLocalEnd?: number;
	text: string;
	style: InlineCharStyle;
	synthetic?: boolean;
}

export interface InlineExcludedGap {
	kind: 'gap';
	rawMarkdown: string;
	notePath: string;
}

export interface InlineInputSegment {
	key: string;
	lineId: string;
	chunkIndex: number;
	lineIndex: number;
	/** Half-open Unicode code-point offsets within the parent LineDocumentLine. */
	charStart: number;
	charEnd: number;
	/** Source piece identity when backed by extracted pieces (omitted for whole-chunk legacy provenance). */
	pieceId?: string;
	/** 0-based source block occurrence when block ownership is known. */
	blockOccurrence?: number;
	slices: InlineTextSlice[];
	leadingGap?: InlineExcludedGap;
	trailingGap?: InlineExcludedGap;
	hardBreakAfter?: boolean;
}

export type InlineBlockKind =
	| 'heading'
	| 'paragraph'
	| 'code'
	| 'math'
	| 'quote'
	| 'callout'
	| 'list'
	| 'table'
	| 'image'
	| 'hr'
	| 'footnote';

export interface InlineSourceAnchor {
	kind: 'source';
	id: string;
	notePath: string;
	blockKey: string;
	blockKind: InlineBlockKind;
	blockOccurrence: number;
	sentenceIndex: number;
	text: string;
	sourceStart: number;
	sourceEnd: number;
	exactSource: boolean;
	ranges: SentenceRenderedRange[];
}

export interface InlineFallbackAnchor {
	kind: 'piece';
	id: string;
	notePath: string;
	blockKey: string;
	blockKind: 'fallback';
	pieceId: string;
	extractionOrder: number;
	sentenceIndex: number;
	text: string;
	/** Half-open UTF-16 offsets within the fallback piece text. */
	localStart: number;
	localEnd: number;
	ranges: SentenceRenderedRange[];
}

export type InlineDocumentAnchor = InlineSourceAnchor | InlineFallbackAnchor;

export interface InlineHeadingBlock {
	kind: 'heading';
	key: string;
	notePath: string;
	level: HeadingLevel;
	sourceStart: number;
	sourceEnd: number;
	rawMarkdown: string;
	segments: InlineInputSegment[];
	anchors: SentenceAnchor[];
	markers?: InlineDocumentAnchor[];
	reducedFidelity?: boolean;
	readonlyOnly?: boolean;
}

export type InlinePrefixPart =
	| { kind: 'text'; text: string }
	| { kind: 'gap'; gap: InlineExcludedGap };

export interface InlineParagraphBlock {
	kind: 'paragraph';
	key: string;
	notePath: string;
	sourceStart: number;
	sourceEnd: number;
	rawMarkdown: string;
	segments: InlineInputSegment[];
	/** Practice text before the first projected segment, kept visible when a sentence jump slices a chunk. */
	leadingText?: string;
	/** Source-ordered text and read-only gap prefix parts when omitted leading text contains read-only gaps. */
	leadingPrefixParts?: InlinePrefixPart[];
	anchors: SentenceAnchor[];
	markers?: InlineDocumentAnchor[];
	reducedFidelity?: boolean;
	readonlyOnly?: boolean;
}

export interface InlineListItemEntry {
	key: string;
	sourceStart: number;
	sourceEnd: number;
	rawBody: string;
	segments: InlineInputSegment[];
}

export interface InlineListBlock extends Omit<InlineParagraphBlock, 'kind'> {
	kind: 'list';
	items?: InlineListItemEntry[];
}

export interface InlineReadonlyBlock {
	kind: 'code' | 'math' | 'quote' | 'callout' | 'table' | 'image' | 'hr' | 'footnote';
	key: string;
	notePath: string;
	sourceStart: number;
	sourceEnd: number;
	rawMarkdown: string;
	language?: string;
	isQuery?: boolean;
	codeBody?: string;
	codeMode?: CodeBlockMode;
	literalLines?: LiteralLayoutLine[];
	segments?: InlineInputSegment[];
	anchors?: SentenceAnchor[];
	markers?: InlineDocumentAnchor[];
	reducedFidelity?: boolean;
}

export interface InlineFallbackPieceBlock {
	kind: 'fallback';
	key: string;
	notePath: string;
	pieceId: string;
	partId: string;
	extractionOrder: number;
	splitIndex: number;
	reducedFidelity: true;
	/** Plain practice text for read-only fallback display (not a Markdown source position). */
	rawMarkdown: string;
	segments: InlineInputSegment[];
	markers: InlineFallbackAnchor[];
}

export type InlineSourceBlock = InlineHeadingBlock | InlineParagraphBlock | InlineListBlock | InlineReadonlyBlock;

export type InlineDocumentBlock = InlineSourceBlock | InlineFallbackPieceBlock;

export interface InlineNoteSection {
	notePath: string;
	blocks: InlineDocumentBlock[];
}

export type InlineDocumentResult =
	| {
		status: 'ready';
		sections: InlineNoteSection[];
		segmentsByLineId: Map<string, InlineInputSegment[]>;
		anchors: SentenceAnchor[];
		markers: InlineDocumentAnchor[];
	}
	| { status: 'fallback'; reason: string };

interface CommentState {
	closer: '-->' | '%%' | null;
}

function stripComments(line: string, state: CommentState): string {
	let out = '';
	let rest = line;
	for (;;) {
		if (state.closer !== null) {
			const end = rest.indexOf(state.closer);
			if (end < 0) return out;
			rest = rest.slice(end + state.closer.length);
			state.closer = null;
			continue;
		}
		const html = rest.indexOf('<!--');
		const obsidian = rest.indexOf('%%');
		if (html >= 0 && (obsidian < 0 || html < obsidian)) {
			out += rest.slice(0, html);
			rest = rest.slice(html + 4);
			state.closer = '-->';
		} else if (obsidian >= 0) {
			out += rest.slice(0, obsidian);
			rest = rest.slice(obsidian + 2);
			state.closer = '%%';
		} else {
			return out + rest;
		}
	}
}

interface RawLine {
	raw: string;
	start: number;
	end: number;
}

function splitLinesWithOffsets(markdown: string): RawLine[] {
	const sourceBody = stripFrontmatter(markdown);
	const bodyOffset = markdown.length - sourceBody.length;
	if (sourceBody === '') return [];
	const rawLines = sourceBody.replace(/\r\n?/g, '\n').split('\n');
	const out: RawLine[] = [];
	let cursor = 0;
	for (const raw of rawLines) {
		const start = bodyOffset + cursor;
		const end = start + raw.length;
		out.push({ raw, start, end });
		cursor += raw.length;
		if (sourceBody[cursor] === '\r' && sourceBody[cursor + 1] === '\n') cursor += 2;
		else if (sourceBody[cursor] === '\r' || sourceBody[cursor] === '\n') cursor++;
	}
	return out;
}

function isStandaloneImageParagraph(raw: string): boolean {
	const stripped = raw
		.replace(/!\[\[[^\]]*\]\]/g, '')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.trim();
	return stripped === '' && raw.includes('!');
}

/**
 * Parse raw Markdown into ordered structural source blocks with UTF-16 offsets, keeping
 * frontmatter and comments hidden as in reading view.
 */
export function parseSourceBlocks(markdown: string, notePath = '', typeBlockMode = false): InlineSourceBlock[] {
	const lines = splitLinesWithOffsets(markdown);
	const blocks: InlineSourceBlock[] = [];
	const comments: CommentState = { closer: null };
	let blockOrdinal = 0;

	type BufferedKind = 'paragraph' | 'quote' | 'callout' | 'list' | 'table' | 'footnote';
	let bufKind: BufferedKind | null = null;
	let bufStart = 0;
	let bufEnd = 0;
	let lastWasList = false;

	const keyFor = (kind: InlineBlockKind, start: number): string => `${notePath}:${blockOrdinal++}:${kind}:${start}`;

	const flushBuffer = (): void => {
		if (!bufKind) return;
		const raw = markdown.slice(bufStart, bufEnd);
		if (bufKind === 'paragraph') {
			if (isStandaloneImageParagraph(raw)) {
				blocks.push({ kind: 'image', key: keyFor('image', bufStart), notePath, sourceStart: bufStart, sourceEnd: bufEnd, rawMarkdown: raw });
			} else {
				blocks.push({ kind: 'paragraph', key: keyFor('paragraph', bufStart), notePath, sourceStart: bufStart, sourceEnd: bufEnd, rawMarkdown: raw, segments: [], anchors: [] });
			}
		} else if (bufKind === 'list') {
			blocks.push({ kind: 'list', key: keyFor('list', bufStart), notePath, sourceStart: bufStart, sourceEnd: bufEnd, rawMarkdown: raw, segments: [], anchors: [] });
		} else {
			blocks.push({ kind: bufKind, key: keyFor(bufKind, bufStart), notePath, sourceStart: bufStart, sourceEnd: bufEnd, rawMarkdown: raw });
		}
		bufKind = null;
		bufStart = 0;
		bufEnd = 0;
	};

	const pushBuffer = (kind: BufferedKind, start: number, end: number): void => {
		if (bufKind !== null && bufKind !== kind) flushBuffer();
		if (bufKind === null) {
			bufKind = kind;
			bufStart = start;
		}
		bufEnd = end;
	};

	let fence: { marker: string; language: string; start: number; lines: string[]; end: number } | null = null;
	let typeBlockMarker: string | null = null;
	let mathFence: { start: number; end: number } | null = null;

	const closeFence = (): void => {
		if (!fence) return;
		const rawMarkdown = markdown.slice(fence.start, fence.end);
		blocks.push({
			kind: 'code',
			key: keyFor('code', fence.start),
			notePath,
			sourceStart: fence.start,
			sourceEnd: fence.end,
			rawMarkdown,
			language: fence.language,
			isQuery: QUERY_LANGUAGES.has(fence.language.toLowerCase()),
			codeBody: fence.lines.join('\n'),
		});
		fence = null;
	};

	for (const { raw, start, end } of lines) {
		if (fence) {
			fence.end = end;
			const close = new RegExp(`^\\s*${fence.marker[0] === '`' ? '`' : '~'}{${fence.marker.length},}\\s*$`);
			if (close.test(raw)) closeFence();
			else fence.lines.push(raw);
			continue;
		}
		if (typeBlockMode && typeBlockMarker !== null) {
			const close = new RegExp(`^\\s*${typeBlockMarker[0] === '`' ? '`' : '~'}{${typeBlockMarker.length},}\\s*$`);
			if (close.test(raw)) {
				flushBuffer();
				typeBlockMarker = null;
				lastWasList = false;
				continue;
			}
		}

		const openFence = FENCE_OPEN.exec(raw);
		if (openFence?.[1] !== undefined) {
			flushBuffer();
			lastWasList = false;
			if (typeBlockMode && (openFence[2] ?? '').toLowerCase() === 'ad-type') {
				typeBlockMarker = openFence[1];
			} else {
				fence = { marker: openFence[1], language: openFence[2] ?? '', start, lines: [], end };
			}
			continue;
		}

		if (mathFence) {
			mathFence.end = end;
			if (raw.includes('$$')) {
				blocks.push({
					kind: 'math',
					key: keyFor('math', mathFence.start),
					notePath,
					sourceStart: mathFence.start,
					sourceEnd: mathFence.end,
					rawMarkdown: markdown.slice(mathFence.start, mathFence.end),
				});
				mathFence = null;
			}
			continue;
		}

		const line = stripComments(raw, comments);
		const trimmed = line.trim();
		if (trimmed === '' && raw.trim() !== '') continue;

		if (trimmed.startsWith('$$')) {
			flushBuffer();
			lastWasList = false;
			if (trimmed.length > 2 && trimmed.endsWith('$$')) {
				blocks.push({
					kind: 'math',
					key: keyFor('math', start),
					notePath,
					sourceStart: start,
					sourceEnd: end,
					rawMarkdown: markdown.slice(start, end),
				});
			} else {
				mathFence = { start, end };
			}
			continue;
		}

		if (trimmed === '') {
			flushBuffer();
			lastWasList = false;
			continue;
		}

		const heading = HEADING.exec(line);
		if (heading?.[1] !== undefined) {
			flushBuffer();
			lastWasList = false;
			const level = Math.min(6, Math.max(1, heading[1].length)) as HeadingLevel;
			blocks.push({
				kind: 'heading',
				key: keyFor('heading', start),
				notePath,
				level,
				sourceStart: start,
				sourceEnd: end,
				rawMarkdown: markdown.slice(start, end),
				segments: [],
				anchors: [],
			});
			continue;
		}

		if (HORIZONTAL_RULE.test(line)) {
			flushBuffer();
			lastWasList = false;
			blocks.push({ kind: 'hr', key: keyFor('hr', start), notePath, sourceStart: start, sourceEnd: end, rawMarkdown: markdown.slice(start, end) });
			continue;
		}

		if (FOOTNOTE_DEFINITION.test(line)) {
			flushBuffer();
			lastWasList = false;
			pushBuffer('footnote', start, end);
			continue;
		}

		if (TABLE_ROW.test(line) || (bufKind === 'table' && TABLE_SEPARATOR.test(line))) {
			lastWasList = false;
			pushBuffer('table', start, end);
			continue;
		}

		if (QUOTE_PREFIX.test(line)) {
			lastWasList = false;
			const body = line.replace(QUOTE_PREFIX, '').trim();
			const kind: BufferedKind = bufKind === 'callout' || bufKind === 'quote'
				? bufKind
				: CALLOUT_HEAD.test(body)
				? 'callout'
				: 'quote';
			pushBuffer(kind, start, end);
			continue;
		}

		if (LIST_ITEM.test(line)) {
			lastWasList = true;
			pushBuffer('list', start, end);
			continue;
		}

		if (lastWasList && CONTINUATION.test(line)) {
			pushBuffer('list', start, end);
			continue;
		}
		lastWasList = false;

		if (bufKind === 'footnote' && CONTINUATION.test(line)) {
			pushBuffer('footnote', start, end);
			continue;
		}

		pushBuffer('paragraph', start, end);
	}

	flushBuffer();
	closeFence();
	if (mathFence) {
		blocks.push({
			kind: 'math',
			key: keyFor('math', mathFence.start),
			notePath,
			sourceStart: mathFence.start,
			sourceEnd: mathFence.end,
			rawMarkdown: markdown.slice(mathFence.start, mathFence.end),
		});
	}
	return blocks;
}

interface StyledRange {
	start: number;
	end: number;
	style: InlineCharStyle;
}

function mergeStyle(a: InlineCharStyle, b: InlineCharStyle): InlineCharStyle {
	return {
		strong: a.strong || b.strong || undefined,
		em: a.em || b.em || undefined,
		del: a.del || b.del || undefined,
		mark: a.mark || b.mark || undefined,
		link: a.link || b.link || undefined,
	};
}

function delimiterStyle(delimiter: string): InlineCharStyle {
	switch (delimiter) {
		case '***':
			return { strong: true, em: true };
		case '**':
		case '__':
			return { strong: true };
		case '*':
		case '_':
			return { em: true };
		case '~~':
			return { del: true };
		case '==':
			return { mark: true };
		default:
			return {};
	}
}

/**
 * Scan inline source formatting (emphasis, highlight, strike) using the same delimiter
 * precedence as `mapInlineProvenance`, skipping read-only inline tokens and keeping inline code literal.
 */
export function scanInlineStyles(source: string, sourceOffset: number, inherited: InlineCharStyle = {}): StyledRange[] {
	const ranges: StyledRange[] = [];
	const pushRange = (start: number, end: number, style: InlineCharStyle): void => {
		if (end <= start) return;
		const absStart = sourceOffset + start;
		const absEnd = sourceOffset + end;
		const prev = ranges.at(-1);
		if (
			prev &&
			prev.end === absStart &&
			Boolean(prev.style.strong) === Boolean(style.strong) &&
			Boolean(prev.style.em) === Boolean(style.em) &&
			Boolean(prev.style.del) === Boolean(style.del) &&
			Boolean(prev.style.mark) === Boolean(style.mark) &&
			Boolean(prev.style.link) === Boolean(style.link)
		) {
			prev.end = absEnd;
		} else {
			ranges.push({ start: absStart, end: absEnd, style });
		}
	};

	const delimiterPairs: Array<[string, string]> = [
		['***', '***'],
		['**', '**'],
		['*', '*'],
		['__', '__'],
		['_', '_'],
		['~~', '~~'],
		['==', '=='],
	];

	let cursor = 0;
	const openDelimiters: string[] = [];
	while (cursor < source.length) {
		const rest = source.slice(cursor);
		let activeStyle = inherited;
		for (const delim of openDelimiters) {
			activeStyle = mergeStyle(activeStyle, delimiterStyle(delim));
		}

		if (source[cursor] === '\\' && cursor + 1 < source.length && ESCAPABLE.includes(source[cursor + 1] ?? '')) {
			pushRange(cursor, cursor + 2, activeStyle);
			cursor += 2;
			continue;
		}

		if (source[cursor] === '`') {
			const codeMatch = /^`([^`]+)`/.exec(rest);
			if (codeMatch) {
				pushRange(cursor + 1, cursor + 1 + (codeMatch[1] ?? '').length, activeStyle);
				cursor += codeMatch[0].length;
				continue;
			}
		}

		const readonlyLen = matchReadonlyInlineAt(source, cursor, source.length, source, 0);
		if (readonlyLen > 0) {
			cursor += readonlyLen;
			continue;
		}

		const activeClose = openDelimiters.at(-1);
		if (activeClose && rest.startsWith(activeClose)) {
			cursor += activeClose.length;
			openDelimiters.pop();
			continue;
		}

		let delimiter: string | null = null;
		for (const [open] of delimiterPairs) {
			if (!rest.startsWith(open)) continue;
			if (findClosingEmphasis(source, cursor, source.length, open) > cursor + open.length) {
				delimiter = open;
				break;
			}
		}
		if (delimiter) {
			openDelimiters.push(delimiter);
			cursor += delimiter.length;
			continue;
		}

		const point = String.fromCodePoint(source.codePointAt(cursor) ?? 0);
		pushRange(cursor, cursor + point.length, activeStyle);
		cursor += point.length;
	}

	return ranges;
}

function styleAt(ranges: readonly StyledRange[], offset: number): InlineCharStyle {
	for (const r of ranges) {
		if (offset >= r.start && offset < r.end) return r.style;
	}
	return {};
}

interface LineLocation {
	line: LineDocumentLine;
	practiceStart: number;
	practiceEnd: number;
	utf16ToChar: Map<number, number>;
}

function locateLinesInChunk(chunkText: string, lines: readonly LineDocumentLine[]): LineLocation[] | null {
	const out: LineLocation[] = [];
	let cursor = 0;
	for (const line of lines) {
		if (line.text === '') {
			if (chunkText[cursor] === '\n') cursor++;
		} else {
			while (chunkText[cursor] === '\n') cursor++;
		}
		if (!chunkText.startsWith(line.text, cursor)) return null;
		const utf16ToChar = new Map<number, number>();
		let utf16 = 0;
		let cp = 0;
		utf16ToChar.set(0, 0);
		for (const ch of line.text) {
			utf16 += ch.length;
			cp++;
			utf16ToChar.set(utf16, cp);
		}
		out.push({
			line,
			practiceStart: cursor,
			practiceEnd: cursor + line.text.length,
			utf16ToChar,
		});
		cursor += line.text.length;
	}
	return out;
}

function sourceBlockMatchesKind(sourceKind: CoarseSourceBlock['kind'] | ProvenanceSpan['block']['kind'], blockKind: InlineBlockKind): boolean {
	if (sourceKind === blockKind) return true;
	if (sourceKind === 'list-item' && blockKind === 'list') return true;
	if (sourceKind === 'quote' && blockKind === 'callout') return true;
	return false;
}

function findTargetBlockBySpan(blocks: readonly InlineSourceBlock[], span: ProvenanceSpan): InlineSourceBlock | null {
	for (const block of blocks) {
		if (!sourceBlockMatchesKind(span.block.kind, block.kind)) continue;
		if (span.sourceStart >= block.sourceStart && span.sourceEnd <= block.sourceEnd) return block;
	}
	return null;
}

function findTargetBlockBySourceBlock(blocks: readonly InlineSourceBlock[], sourceBlock: CoarseSourceBlock): InlineSourceBlock | null {
	for (const block of blocks) {
		if (!sourceBlockMatchesKind(sourceBlock.kind, block.kind)) continue;
		if (sourceBlock.sourceStart >= block.sourceStart && sourceBlock.sourceEnd <= block.sourceEnd) return block;
	}
	return null;
}

interface ResolvedPieceEntry {
	piece: ChunkPiece;
	useSpanTarget: boolean;
	legacyUnowned: boolean;
}

function resolveChunkPieces(chunk: Chunk, nextOrder: () => number): ResolvedPieceEntry[] {
	const maybeExtracted = chunk as Partial<ExtractedChunk>;
	if (Array.isArray(maybeExtracted.pieces) && maybeExtracted.pieces.length > 0) {
		return maybeExtracted.pieces.map((piece) => ({ piece, useSpanTarget: false, legacyUnowned: false }));
	}
	const map = chunk.provenance;
	if (map && map.status === 'mapped' && isValidProvenance(map, chunk.text.length)) {
		const order = nextOrder();
		return [{
			piece: {
				pieceId: chunk.id,
				partId: chunk.id,
				extractionOrder: order,
				splitIndex: 0,
				splitCount: 1,
				text: chunk.text,
				chunkStart: 0,
				chunkEnd: chunk.text.length,
				provenance: map,
			},
			useSpanTarget: true,
			legacyUnowned: false,
		}];
	}
	const order = nextOrder();
	return [{
		piece: {
			pieceId: chunk.id,
			partId: chunk.id,
			extractionOrder: order,
			splitIndex: 0,
			splitCount: 1,
			text: chunk.text,
			chunkStart: 0,
			chunkEnd: chunk.text.length,
			provenance: map ?? failedProvenance('Source provenance is unavailable'),
		},
		useSpanTarget: false,
		legacyUnowned: true,
	}];
}

function orderKey(extractionOrder: number, splitIndex: number): number {
	return extractionOrder * 10000 + splitIndex;
}

function buildUtf16ToCp(text: string): Map<number, number> {
	const map = new Map<number, number>();
	let utf16 = 0;
	let cp = 0;
	map.set(0, 0);
	for (const ch of text) {
		utf16 += ch.length;
		cp += 1;
		map.set(utf16, cp);
	}
	return map;
}

function buildRangesForSegments(
	segments: readonly InlineInputSegment[],
	sentenceStart: number,
	sentenceEnd: number,
	segmentMeta: ReadonlyArray<{ seg: InlineInputSegment; blockUtf16Start: number; blockUtf16End: number; utf16ToCp: Map<number, number> }>,
): SentenceRenderedRange[] {
	const ranges: SentenceRenderedRange[] = [];
	for (const meta of segmentMeta) {
		if (meta.blockUtf16End <= sentenceStart || meta.blockUtf16Start >= sentenceEnd) continue;
		const relStart = Math.max(sentenceStart, meta.blockUtf16Start) - meta.blockUtf16Start;
		const relEnd = Math.min(sentenceEnd, meta.blockUtf16End) - meta.blockUtf16Start;
		const segCpStart = meta.utf16ToCp.get(relStart);
		const segCpEnd = meta.utf16ToCp.get(relEnd);
		if (segCpStart === undefined || segCpEnd === undefined || segCpEnd <= segCpStart) continue;
		ranges.push({
			lineId: meta.seg.lineId,
			chunkIndex: meta.seg.chunkIndex,
			lineIndex: meta.seg.lineIndex,
			segmentKey: meta.seg.key,
			lineCharStart: meta.seg.charStart + segCpStart,
			lineCharEnd: meta.seg.charStart + segCpEnd,
			segmentCharStart: segCpStart,
			segmentCharEnd: segCpEnd,
		});
	}
	void segments;
	return ranges;
}

function buildContainerMarkers(
	block: InlineSourceBlock,
	occurrence: number,
): InlineSourceAnchor[] {
	const segs = block.segments ?? [];
	if (segs.length === 0) return [];
	if (block.kind === 'code' && block.codeMode === 'exact') {
		const eligible = segs.filter((s) => s.charEnd > s.charStart);
		const targetSegs = eligible.length > 0 ? eligible : (segs[0] ? [segs[0]] : []);
		if (targetSegs.length === 0) return [];
		return [{
			kind: 'source',
			id: `${block.notePath}:${occurrence}:code:${block.sourceStart}-${block.sourceEnd}:0`,
			notePath: block.notePath,
			blockKey: block.key,
			blockKind: 'code',
			blockOccurrence: occurrence,
			sentenceIndex: 0,
			text: block.codeBody ?? segs.map((s) => s.slices.map((x) => x.text).join('')).join('\n'),
			sourceStart: block.sourceStart,
			sourceEnd: block.sourceEnd,
			exactSource: false,
			ranges: targetSegs.map((seg) => ({
				lineId: seg.lineId,
				chunkIndex: seg.chunkIndex,
				lineIndex: seg.lineIndex,
				segmentKey: seg.key,
				lineCharStart: seg.charStart,
				lineCharEnd: seg.charEnd,
				segmentCharStart: 0,
				segmentCharEnd: seg.charEnd - seg.charStart,
			})),
		}];
	}

	let blockText = '';
	const segmentMeta: Array<{ seg: InlineInputSegment; blockUtf16Start: number; blockUtf16End: number; utf16ToCp: Map<number, number> }> = [];
	const itemGroups: Array<{ occ: number; start: number; end: number }> = [];
	const needItemBreak = block.kind === 'list' || block.kind === 'table';

	for (const seg of segs) {
		const segStart = blockText.length;
		let segText = '';
		for (const slice of seg.slices) {
			const sliceStart = blockText.length;
			blockText += slice.text;
			segText += slice.text;
			const sliceEnd = blockText.length;
			if (needItemBreak && !slice.synthetic && slice.blockOccurrence !== undefined) {
				const prev = itemGroups.at(-1);
				if (prev && prev.occ === slice.blockOccurrence) {
					prev.end = sliceEnd;
				} else {
					itemGroups.push({ occ: slice.blockOccurrence, start: sliceStart, end: sliceEnd });
				}
			}
		}
		segmentMeta.push({ seg, blockUtf16Start: segStart, blockUtf16End: blockText.length, utf16ToCp: buildUtf16ToCp(segText) });
	}

	const sentences: Array<{ start: number; end: number; text: string }> = needItemBreak && itemGroups.length > 0
		? itemGroups.flatMap((group) =>
			segmentSentences(blockText.slice(group.start, group.end)).map((s) => ({
				start: group.start + s.start,
				end: group.start + s.end,
				text: s.text,
			})),
		)
		: segmentSentences(blockText);
	const out: InlineSourceAnchor[] = [];
	for (let i = 0; i < sentences.length; i++) {
		const sentence = sentences[i];
		if (!sentence) continue;
		const ranges = buildRangesForSegments(segs, sentence.start, sentence.end, segmentMeta);
		if (ranges.length === 0) continue;
		out.push({
			kind: 'source',
			id: `${block.notePath}:${occurrence}:${block.kind}:${block.sourceStart}-${block.sourceEnd}:${i}`,
			notePath: block.notePath,
			blockKey: block.key,
			blockKind: block.kind,
			blockOccurrence: occurrence,
			sentenceIndex: i,
			text: sentence.text,
			sourceStart: block.sourceStart,
			sourceEnd: block.sourceEnd,
			exactSource: !block.reducedFidelity,
			ranges,
		});
	}
	return out;
}

function buildFallbackMarkers(block: InlineFallbackPieceBlock): InlineFallbackAnchor[] {
	if (block.segments.length === 0) return [];
	let pieceText = '';
	const segmentMeta: Array<{ seg: InlineInputSegment; blockUtf16Start: number; blockUtf16End: number; utf16ToCp: Map<number, number> }> = [];
	for (const seg of block.segments) {
		const start = pieceText.length;
		const segText = seg.slices.map((s) => s.text).join('');
		pieceText += segText;
		segmentMeta.push({ seg, blockUtf16Start: start, blockUtf16End: pieceText.length, utf16ToCp: buildUtf16ToCp(segText) });
	}
	const sentences = segmentSentences(pieceText);
	const out: InlineFallbackAnchor[] = [];
	for (let i = 0; i < sentences.length; i++) {
		const sentence = sentences[i];
		if (!sentence) continue;
		const ranges = buildRangesForSegments(block.segments, sentence.start, sentence.end, segmentMeta);
		if (ranges.length === 0) continue;
		out.push({
			kind: 'piece',
			id: `${block.notePath}:piece:${block.pieceId}:${sentence.start}-${sentence.end}:${i}`,
			notePath: block.notePath,
			blockKey: block.key,
			blockKind: 'fallback',
			pieceId: block.pieceId,
			extractionOrder: block.extractionOrder,
			sentenceIndex: i,
			text: sentence.text,
			localStart: sentence.start,
			localEnd: sentence.end,
			ranges,
		});
	}
	return out;
}

function stylesEqual(a: InlineCharStyle, b: InlineCharStyle): boolean {
	return (
		Boolean(a.strong) === Boolean(b.strong) &&
		Boolean(a.em) === Boolean(b.em) &&
		Boolean(a.del) === Boolean(b.del) &&
		Boolean(a.mark) === Boolean(b.mark) &&
		Boolean(a.link) === Boolean(b.link)
	);
}

function ensureSegments(block: InlineSourceBlock): InlineInputSegment[] {
	if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'list') return block.segments;
	block.segments ??= [];
	return block.segments;
}

function recoverListItemProvenance(
	rawMarkdown: string,
	sourceBlock: CoarseSourceBlock,
	canonicalText: string,
): ProvenanceMap {
	if (sourceBlock.kind !== 'list-item') {
		return failedProvenance('Not a list item');
	}
	const rawItem = rawMarkdown.slice(sourceBlock.sourceStart, sourceBlock.sourceEnd);
	if (rawItem.includes('\n') || rawItem.includes('\r')) {
		return failedProvenance('List continuation mapping is unsupported');
	}
	const match = LIST_ITEM.exec(rawItem);
	if (!match) {
		return failedProvenance('List item marker could not be parsed');
	}
	const rawAfterMarker = match[3] ?? '';
	const rawBody = rawAfterMarker.replace(TASK_MARKER, '');
	if (rawBody === '') {
		return failedProvenance('List item has no body');
	}
	const bodyStart = sourceBlock.sourceStart + (rawItem.length - rawBody.length);
	return mapInlineProvenance(rawBody, canonicalText, bodyStart, { occurrence: sourceBlock.occurrence, kind: 'list-item' }, false);
}

function blockContentRange(block: InlineHeadingBlock | InlineParagraphBlock): { contentStart: number; contentEnd: number } {
	if (block.kind === 'heading') {
		const headingMatch = HEADING.exec(block.rawMarkdown);
		const content = headingMatch?.[2] ?? '';
		const contentStart = headingMatch ? block.sourceStart + block.rawMarkdown.indexOf(content) : block.sourceStart;
		return { contentStart, contentEnd: contentStart + content.length };
	}
	return { contentStart: block.sourceStart, contentEnd: block.sourceEnd };
}

interface ParsedListItemRange {
	sourceStart: number;
	sourceEnd: number;
	bodyStart: number;
	rawBody: string;
}

function parseListItemRanges(rawMarkdown: string, blockStart: number): ParsedListItemRange[] {
	const rawLines = rawMarkdown.replace(/\r\n?/g, '\n').split('\n');
	const items: ParsedListItemRange[] = [];
	let cursor = 0;
	for (const raw of rawLines) {
		const lineStart = blockStart + cursor;
		const lineEnd = lineStart + raw.length;
		cursor += raw.length;
		if (rawMarkdown[cursor] === '\r' && rawMarkdown[cursor + 1] === '\n') cursor += 2;
		else if (rawMarkdown[cursor] === '\r' || rawMarkdown[cursor] === '\n') cursor++;

		const itemMatch = LIST_ITEM.exec(raw);
		if (itemMatch) {
			const rawAfterMarker = itemMatch[3] ?? '';
			const bodyStart = lineStart + (raw.length - rawAfterMarker.length);
			items.push({
				sourceStart: lineStart,
				sourceEnd: lineEnd,
				bodyStart,
				rawBody: rawAfterMarker,
			});
		} else if (items.length > 0 && CONTINUATION.test(raw)) {
			const prev = items[items.length - 1]!;
			prev.sourceEnd = lineEnd;
			prev.rawBody += `\n${raw.trim()}`;
		}
	}
	return items;
}

function splitPrefixWithGaps(prefixMarkdown: string, notePath: string): InlinePrefixPart[] | undefined {
	const cleaned = stripInlineComments(prefixMarkdown);
	const parts: InlinePrefixPart[] = [];
	let hasGap = false;
	let textStart = 0;
	let cursor = 0;

	const flushText = (end: number, spaceBeforeGap: boolean): void => {
		if (end <= textStart) return;
		const rawChunk = cleaned.slice(textStart, end);
		const simplified = simplifyInline(rawChunk, { math: false });
		if (simplified === '') return;
		const needsTrailingSpace = spaceBeforeGap && /\s$/.test(rawChunk) && !/\s$/.test(simplified);
		const text = needsTrailingSpace ? `${simplified} ` : simplified;
		const prev = parts.at(-1);
		if (prev?.kind === 'text') prev.text += text;
		else parts.push({ kind: 'text', text });
	};

	while (cursor < cleaned.length) {
		if (cleaned[cursor] === '\\' && cursor + 1 < cleaned.length && ESCAPABLE.includes(cleaned[cursor + 1] ?? '')) {
			cursor += 2;
			continue;
		}
		if (cleaned[cursor] === '`') {
			const closeAt = cleaned.indexOf('`', cursor + 1);
			if (closeAt > cursor + 1) {
				cursor = closeAt + 1;
				continue;
			}
		}
		const len = matchReadonlyInlineAt(cleaned, cursor, cleaned.length, cleaned, 0);
		if (len > 0) {
			hasGap = true;
			flushText(cursor, true);
			const rawToken = cleaned.slice(cursor, cursor + len);
			const prev = parts.at(-1);
			if (prev?.kind === 'gap' && cleaned.slice(textStart, cursor).trim() === '') {
				prev.gap.rawMarkdown = `${prev.gap.rawMarkdown} ${rawToken}`;
			} else {
				parts.push({ kind: 'gap', gap: { kind: 'gap', rawMarkdown: rawToken, notePath } });
			}
			cursor += len;
			textStart = cursor;
			continue;
		}
		const cp = cleaned.codePointAt(cursor) ?? 0;
		cursor += String.fromCodePoint(cp).length;
	}
	flushText(cleaned.length, false);
	return hasGap && parts.length > 0 ? parts : undefined;
}

function attachSourceGaps(
	segments: readonly InlineInputSegment[],
	rawMarkdown: string,
	notePath: string,
	contentStart: number,
	contentEnd: number,
	hasLeadingPrefix: boolean,
): void {
	if (segments.length === 0) return;

	const firstBound = (seg: InlineInputSegment): number | undefined =>
		seg.slices.find((s) => !s.synthetic && !s.coarseOnly && s.sourceStart !== undefined)?.sourceStart;
	const lastBound = (seg: InlineInputSegment): number | undefined => {
		for (let i = seg.slices.length - 1; i >= 0; i--) {
			const s = seg.slices[i]!;
			if (!s.synthetic && !s.coarseOnly && s.sourceEnd !== undefined) return s.sourceEnd;
		}
		return undefined;
	};

	const firstSeg = segments[0]!;
	if (!hasLeadingPrefix && !firstSeg.leadingGap) {
		const firstStart = firstBound(firstSeg);
		if (firstStart !== undefined && firstStart > contentStart) {
			const gap = extractReadonlyInlineGap(rawMarkdown.slice(contentStart, firstStart), rawMarkdown, contentStart);
			if (gap !== null) firstSeg.leadingGap = { kind: 'gap', rawMarkdown: gap, notePath };
		}
	}

	for (let i = 0; i + 1 < segments.length; i++) {
		const prevSeg = segments[i]!;
		const currSeg = segments[i + 1]!;
		if (prevSeg.trailingGap || currSeg.leadingGap) continue;
		const prevEnd = lastBound(prevSeg);
		const currStart = firstBound(currSeg);
		if (prevEnd === undefined || currStart === undefined || prevEnd >= currStart) continue;
		const gap = extractReadonlyInlineGap(rawMarkdown.slice(prevEnd, currStart), rawMarkdown, prevEnd);
		if (gap === null) continue;
		if (prevSeg.hardBreakAfter) {
			currSeg.leadingGap = { kind: 'gap', rawMarkdown: gap, notePath };
		} else {
			prevSeg.trailingGap = { kind: 'gap', rawMarkdown: gap, notePath };
		}
	}

	const lastSeg = segments[segments.length - 1]!;
	if (!lastSeg.trailingGap) {
		const lastEnd = lastBound(lastSeg);
		if (lastEnd !== undefined && lastEnd < contentEnd) {
			const tailRaw = rawMarkdown.slice(lastEnd, contentEnd);
			if (simplifyInline(tailRaw, { math: false }) === '') {
				const gap = extractReadonlyInlineGap(tailRaw, rawMarkdown, lastEnd);
				if (gap !== null) lastSeg.trailingGap = { kind: 'gap', rawMarkdown: gap, notePath };
			}
		}
	}
}

function leadingPracticeText(block: InlineParagraphBlock): string | undefined {
	const first = block.segments
		.flatMap((segment) => segment.slices)
		.find((slice) => !slice.synthetic && slice.sourceStart !== undefined);
	if (first?.sourceStart === undefined || first.sourceStart <= block.sourceStart) return undefined;
	const sourceEnd = Math.min(first.sourceStart, block.sourceEnd);
	const prefix = simplifyInline(block.rawMarkdown.slice(0, sourceEnd - block.sourceStart), { math: false });
	return prefix === '' ? undefined : prefix;
}

function hasExactSpanCoverage(map: ProvenanceMap, pieceLength: number, relStart: number, relEnd: number): boolean {
	if (map.status !== 'mapped' || !isValidProvenance(map, pieceLength)) return false;
	let covered = relStart;
	for (const span of map.spans) {
		if (span.practiceEnd <= relStart || span.practiceStart >= relEnd) continue;
		const s = Math.max(span.practiceStart, relStart);
		const e = Math.min(span.practiceEnd, relEnd);
		if (s !== covered) return false;
		covered = e;
	}
	return covered === relEnd;
}

/**
 * Build the ordered source-block presentation for a LineSession document from raw Markdown,
 * practice pieces, and optional character provenance. Incomplete fine mappings stay inside
 * their owning semantic block container; missing block identity falls back locally in
 * extraction order without inventing Markdown source positions or duplicating text.
 */
export function buildInlineDocument(
	docChunks: readonly LineDocumentChunk[],
	sourceByPath: ReadonlyMap<string, string>,
): InlineDocumentResult {
	if (docChunks.length === 0) return { status: 'fallback', reason: 'No practice chunks are available' };

	// Group contiguous chunks by notePath; non-contiguous repetition of the same note falls back cleanly.
	const noteGroups: Array<{ notePath: string; chunks: LineDocumentChunk[] }> = [];
	const seenNotes = new Set<string>();
	for (const docChunk of docChunks) {
		const path = docChunk.chunk.notePath;
		const last = noteGroups.at(-1);
		if (last && last.notePath === path) {
			last.chunks.push(docChunk);
		} else {
			if (seenNotes.has(path)) {
				return { status: 'fallback', reason: 'Interleaved multi-note sessions use Under layout' };
			}
			seenNotes.add(path);
			noteGroups.push({ notePath: path, chunks: [docChunk] });
		}
	}

	const sections: InlineNoteSection[] = [];
	const segmentsByLineId = new Map<string, InlineInputSegment[]>();
	const anchors: SentenceAnchor[] = [];
	const allMarkers: InlineDocumentAnchor[] = [];

	for (const group of noteGroups) {
		const rawMarkdown = sourceByPath.get(group.notePath);
		if (rawMarkdown === undefined) {
			return { status: 'fallback', reason: 'Source Markdown is unavailable for inline rendering' };
		}

		const typeBlockMode = group.chunks.some(({ chunk }) =>
			((chunk as ExtractedChunk).pieces ?? []).some((piece) => piece.sourceBlock?.language?.toLowerCase() === 'ad-type'),
		);
		const blocks = parseSourceBlocks(rawMarkdown, group.notePath, typeBlockMode);
		const blockStyles = new Map<string, StyledRange[]>();
		const getStyles = (block: InlineSourceBlock): StyledRange[] => {
			if (block.kind !== 'heading' && block.kind !== 'paragraph' && block.kind !== 'list') return [];
			let cached = blockStyles.get(block.key);
			if (!cached) {
				if (block.kind === 'heading') {
					const headingMatch = HEADING.exec(block.rawMarkdown);
					const content = headingMatch?.[2] ?? '';
					const contentOffset = headingMatch ? block.sourceStart + block.rawMarkdown.indexOf(content) : block.sourceStart;
					cached = scanInlineStyles(content, contentOffset);
				} else {
					cached = scanInlineStyles(block.rawMarkdown, block.sourceStart);
				}
				blockStyles.set(block.key, cached);
			}
			return cached;
		};

		const blockOrder = new Map<string, number>();
		const blockOccurrenceByKey = new Map<string, number>();
		const exactCodePiecesByBlockKey = new Map<string, ChunkPiece[]>();
		const fallbackBlocks = new Map<string, InlineFallbackPieceBlock>();
		let hasOnlyLegacyUnowned = true;
		let syntheticOrder = 0;

		const recordBlockOrder = (block: InlineSourceBlock, piece: ChunkPiece, occ?: number): void => {
			const key = orderKey(piece.extractionOrder, piece.splitIndex);
			const existing = blockOrder.get(block.key);
			if (existing === undefined || key < existing) blockOrder.set(block.key, key);
			if (occ !== undefined && !blockOccurrenceByKey.has(block.key)) {
				blockOccurrenceByKey.set(block.key, occ);
			}
		};

		const getFallbackBlock = (piece: ChunkPiece): InlineFallbackPieceBlock => {
			let fb = fallbackBlocks.get(piece.partId);
			if (!fb) {
				fb = {
					kind: 'fallback',
					key: `${group.notePath}:fallback:${piece.partId}`,
					notePath: group.notePath,
					pieceId: piece.pieceId,
					partId: piece.partId,
					extractionOrder: piece.extractionOrder,
					splitIndex: piece.splitIndex,
					reducedFidelity: true,
					rawMarkdown: piece.text,
					segments: [],
					markers: [],
				};
				fallbackBlocks.set(piece.partId, fb);
			}
			return fb;
		};

		let lastTargetSourceBlock: InlineSourceBlock | null = null;
		let segOrdinal = 0;

		for (const { chunk, chunkIndex, lines } of group.chunks) {
			const entries = resolveChunkPieces(chunk, () => syntheticOrder++);
			if (entries.some((e) => !e.legacyUnowned)) hasOnlyLegacyUnowned = false;

			const located = locateLinesInChunk(chunk.text, lines);
			if (!located) {
				return { status: 'fallback', reason: 'Line layout could not be aligned with chunk text' };
			}

			for (const loc of located) {
				const { line, practiceStart, practiceEnd, utf16ToChar } = loc;
				const expectedChars = Array.from(line.text).length;

				if (practiceEnd === practiceStart) {
					const owner = entries.find((e) =>
						practiceStart >= e.piece.chunkStart &&
						practiceStart <= e.piece.chunkEnd &&
						e.piece.sourceBlock?.codeMode === 'exact',
					) ?? entries.find((e) => practiceStart >= e.piece.chunkStart && practiceStart <= e.piece.chunkEnd);
					if (owner) {
						const target = owner.piece.sourceBlock
							? findTargetBlockBySourceBlock(blocks, owner.piece.sourceBlock)
							: null;
						const emptySeg: InlineInputSegment = {
							key: `${line.id}:${segOrdinal++}`,
							lineId: line.id,
							chunkIndex,
							lineIndex: line.lineIndex,
							charStart: 0,
							charEnd: 0,
							slices: [],
						};
						if (target) {
							recordBlockOrder(target, owner.piece, owner.piece.sourceBlock?.occurrence);
							if (target.kind === 'code' && owner.piece.sourceBlock?.codeMode) {
								target.codeMode = owner.piece.sourceBlock.codeMode;
								const list = exactCodePiecesByBlockKey.get(target.key) ?? [];
								if (!list.some((p) => p.partId === owner.piece.partId)) list.push(owner.piece);
								exactCodePiecesByBlockKey.set(target.key, list);
							}
							ensureSegments(target).push(emptySeg);
							segmentsByLineId.set(line.id, [emptySeg]);
						} else {
							const fb = getFallbackBlock(owner.piece);
							fb.segments.push(emptySeg);
							segmentsByLineId.set(line.id, [emptySeg]);
						}
					} else {
						segmentsByLineId.set(line.id, []);
					}
					continue;
				}

				const lineSegments: InlineInputSegment[] = [];
				let lineCursor = practiceStart;

				for (let ei = 0; ei < entries.length && lineCursor < practiceEnd; ei++) {
					const entry = entries[ei]!;
					const piece = entry.piece;
					const nextPiece = entries[ei + 1]?.piece;
					if (lineCursor >= (nextPiece ? nextPiece.chunkStart : piece.chunkEnd)) continue;

					const territoryEnd = nextPiece && nextPiece.chunkStart > piece.chunkEnd
						? Math.min(practiceEnd, nextPiece.chunkStart)
						: Math.min(practiceEnd, piece.chunkEnd);
					if (territoryEnd <= lineCursor) continue;

					const bodyStart = Math.max(lineCursor, piece.chunkStart);
					const bodyEnd = Math.min(territoryEnd, piece.chunkEnd);
					const relPieceStart = Math.max(0, bodyStart - piece.chunkStart);
					const relPieceEnd = Math.max(relPieceStart, bodyEnd - piece.chunkStart);

					let effectiveProvenance = piece.provenance;
					if (
						effectiveProvenance.status !== 'mapped' &&
						!entry.useSpanTarget &&
						piece.sourceBlock?.kind === 'list-item' &&
						piece.splitCount === 1 &&
						!piece.focusedPrefixText
					) {
						const recovered = recoverListItemProvenance(rawMarkdown, piece.sourceBlock, piece.text);
						if (recovered.status === 'mapped') effectiveProvenance = recovered;
					}

					// Determine whether Tier 1 precise provenance applies to this piece slice.
					const canUseFine =
						bodyEnd > bodyStart &&
						hasExactSpanCoverage(effectiveProvenance, piece.text.length, relPieceStart, relPieceEnd) &&
						(() => {
							if (entry.useSpanTarget) {
								return effectiveProvenance.spans
									.filter((s) => !s.synthetic && s.practiceEnd > relPieceStart && s.practiceStart < relPieceEnd)
									.every((s) => findTargetBlockBySpan(blocks, s) !== null);
							}
							return piece.sourceBlock !== undefined && findTargetBlockBySourceBlock(blocks, piece.sourceBlock) !== null;
						})();

					if (canUseFine) {
						const overlapping = effectiveProvenance.spans.filter(
							(s) => s.practiceEnd > relPieceStart && s.practiceStart < relPieceEnd,
						);
						let currentSeg: InlineInputSegment | null = null;
						let currentBlock: InlineSourceBlock | null = null;
						let currentBlockOccurrence: number | undefined;
						let prevNonSyntheticSpan: ProvenanceSpan | null = null;
						let pendingLeadingGap: InlineExcludedGap | undefined;

						const finalizeSeg = (): void => {
							if (currentSeg && currentBlock) {
								ensureSegments(currentBlock).push(currentSeg);
								lineSegments.push(currentSeg);
							}
							currentSeg = null;
							currentBlockOccurrence = undefined;
						};

						for (const span of overlapping) {
							const sStart = Math.max(span.practiceStart, relPieceStart) + piece.chunkStart;
							const sEnd = Math.min(span.practiceEnd, relPieceEnd) + piece.chunkStart;
							const relStart = sStart - practiceStart;
							const relEnd = sEnd - practiceStart;
							const charStart = utf16ToChar.get(relStart);
							const charEnd = utf16ToChar.get(relEnd);
							if (charStart === undefined || charEnd === undefined) {
								return { status: 'fallback', reason: 'Unicode character boundary could not be mapped safely' };
							}
							const sliceText = line.text.slice(relStart, relEnd);
							const targetBlock: InlineSourceBlock | null = span.synthetic
								? (currentBlock ?? lastTargetSourceBlock)
								: entry.useSpanTarget
								? findTargetBlockBySpan(blocks, span)
								: piece.sourceBlock
								? findTargetBlockBySourceBlock(blocks, piece.sourceBlock)
								: null;
							if (!targetBlock) {
								return { status: 'fallback', reason: 'Target source block could not be resolved' };
							}
							lastTargetSourceBlock = targetBlock;
							recordBlockOrder(targetBlock, piece, span.block.occurrence);

							if (!span.synthetic && prevNonSyntheticSpan && currentBlock === targetBlock && prevNonSyntheticSpan.sourceEnd < span.sourceStart) {
								const gapRaw = rawMarkdown.slice(prevNonSyntheticSpan.sourceEnd, span.sourceStart);
								const gapExpr = extractReadonlyInlineGap(gapRaw, rawMarkdown, prevNonSyntheticSpan.sourceEnd);
								if (gapExpr !== null) {
									if (currentSeg) {
										currentSeg.trailingGap = { kind: 'gap', rawMarkdown: gapExpr, notePath: group.notePath };
										finalizeSeg();
									} else {
										pendingLeadingGap = { kind: 'gap', rawMarkdown: gapExpr, notePath: group.notePath };
									}
								}
							}

							const splitsListItem =
								targetBlock.kind === 'list' &&
								!span.synthetic &&
								currentBlock === targetBlock &&
								currentBlockOccurrence !== undefined &&
								span.block.occurrence !== currentBlockOccurrence;
							if (currentBlock !== targetBlock || splitsListItem) {
								pendingLeadingGap = undefined;
								finalizeSeg();
								currentBlock = targetBlock;
							}
							if (!span.synthetic) currentBlockOccurrence = span.block.occurrence;
							if (!currentSeg) {
								currentSeg = {
									key: `${line.id}:${segOrdinal++}`,
									lineId: line.id,
									chunkIndex,
									lineIndex: line.lineIndex,
									charStart,
									charEnd,
									pieceId: entry.useSpanTarget ? undefined : piece.pieceId,
									blockOccurrence: span.synthetic ? (currentBlockOccurrence ?? piece.sourceBlock?.occurrence) : span.block.occurrence,
									slices: [],
									...(pendingLeadingGap ? { leadingGap: pendingLeadingGap } : {}),
								};
								pendingLeadingGap = undefined;
							}

							const styles = span.synthetic ? [] : getStyles(targetBlock);
							const oneToOne = !span.synthetic && span.sourceEnd - span.sourceStart === span.practiceEnd - span.practiceStart;
							const spanUtf16OffsetInSource = oneToOne
								? span.sourceStart + ((sStart - piece.chunkStart) - span.practiceStart)
								: span.sourceStart;

							let subCp = charStart;
							let subUtf16 = 0;
							let activeRunStartCp = subCp;
							let activeRunStartUtf16 = 0;
							let activeStyle = span.synthetic ? {} : styleAt(styles, spanUtf16OffsetInSource);

							const pushSlice = (
								charFrom: number,
								charTo: number,
								runUtf16Start: number,
								runUtf16End: number,
								text: string,
								style: InlineCharStyle,
								synthetic?: boolean,
							): void => {
								if (!currentSeg || charTo <= charFrom) return;
								const sliceSourceStart = span.synthetic
									? span.sourceStart
									: oneToOne
									? spanUtf16OffsetInSource + runUtf16Start
									: span.sourceStart;
								const sliceSourceEnd = span.synthetic
									? span.sourceEnd
									: oneToOne
									? spanUtf16OffsetInSource + runUtf16End
									: span.sourceEnd;
								const prev = currentSeg.slices.at(-1);
								const prevOneToOne = prev && prev.sourceStart !== undefined && prev.sourceEnd !== undefined
									? prev.sourceEnd - prev.sourceStart === prev.text.length
									: false;
								const nextOneToOne = sliceSourceEnd - sliceSourceStart === text.length;
								const canMergeSource = prev !== undefined && prev.sourceStart !== undefined && prev.sourceEnd !== undefined && (
									(prevOneToOne && nextOneToOne && prev.sourceEnd === sliceSourceStart) ||
									(prev.sourceStart === sliceSourceStart && prev.sourceEnd === sliceSourceEnd)
								);
								if (
									prev &&
									prev.charEnd === charFrom &&
									Boolean(prev.synthetic) === Boolean(synthetic) &&
									!prev.coarseOnly &&
									prev.blockOccurrence === span.block.occurrence &&
									canMergeSource &&
									stylesEqual(prev.style, style)
								) {
									prev.charEnd = charTo;
									prev.text += text;
									prev.sourceEnd = sliceSourceEnd;
								} else {
									currentSeg.slices.push({
										kind: 'text',
										lineId: line.id,
										chunkIndex,
										lineIndex: line.lineIndex,
										charStart: charFrom,
										charEnd: charTo,
										sourceStart: sliceSourceStart,
										sourceEnd: sliceSourceEnd,
										blockOccurrence: span.block.occurrence,
										text,
										style,
										synthetic,
									});
								}
							};

							for (const point of sliceText) {
								const pointStyle = span.synthetic
									? {}
									: oneToOne
									? styleAt(styles, spanUtf16OffsetInSource + subUtf16)
									: styleAt(styles, span.sourceStart);
								if (subCp > activeRunStartCp && !stylesEqual(pointStyle, activeStyle)) {
									pushSlice(activeRunStartCp, subCp, activeRunStartUtf16, subUtf16, sliceText.slice(activeRunStartUtf16, subUtf16), activeStyle, span.synthetic);
									activeRunStartCp = subCp;
									activeRunStartUtf16 = subUtf16;
									activeStyle = pointStyle;
								}
								subCp++;
								subUtf16 += point.length;
							}
							if (subCp > activeRunStartCp) {
								pushSlice(activeRunStartCp, subCp, activeRunStartUtf16, subUtf16, sliceText.slice(activeRunStartUtf16), activeStyle, span.synthetic);
							}
							currentSeg.charEnd = charEnd;

							if (
								!span.synthetic &&
								targetBlock.kind === 'paragraph' &&
								sliceText === ' ' &&
								HARD_BREAK_GAP.test(rawMarkdown.slice(span.sourceStart, span.sourceEnd)) &&
								sEnd < territoryEnd
							) {
								currentSeg.hardBreakAfter = true;
								finalizeSeg();
							}

							if (!span.synthetic) prevNonSyntheticSpan = span;
						}

						// Attach trailing synthetic joiner between pieces on the same line.
						if (territoryEnd > bodyEnd && currentSeg && currentBlock) {
							const jRelStart = bodyEnd - practiceStart;
							const jRelEnd = territoryEnd - practiceStart;
							const jCharStart = utf16ToChar.get(jRelStart);
							const jCharEnd = utf16ToChar.get(jRelEnd);
							if (jCharStart === undefined || jCharEnd === undefined) {
								return { status: 'fallback', reason: 'Unicode character boundary could not be mapped safely' };
							}
							const anchorEnd = prevNonSyntheticSpan?.sourceEnd ?? currentBlock.sourceEnd;
							const occ = prevNonSyntheticSpan?.block.occurrence ?? piece.sourceBlock?.occurrence ?? 0;
							currentSeg.slices.push({
								kind: 'text',
								lineId: line.id,
								chunkIndex,
								lineIndex: line.lineIndex,
								charStart: jCharStart,
								charEnd: jCharEnd,
								sourceStart: anchorEnd,
								sourceEnd: anchorEnd,
								blockOccurrence: occ,
								text: line.text.slice(jRelStart, jRelEnd),
								style: {},
								synthetic: true,
							});
							currentSeg.charEnd = jCharEnd;
						}

						finalizeSeg();
					} else {
						const targetBlock = piece.sourceBlock
							? findTargetBlockBySourceBlock(blocks, piece.sourceBlock)
							: null;

						const tRelStart = lineCursor - practiceStart;
						const tRelEnd = territoryEnd - practiceStart;
						const tCharStart = utf16ToChar.get(tRelStart);
						const tCharEnd = utf16ToChar.get(tRelEnd);
						if (tCharStart === undefined || tCharEnd === undefined) {
							return { status: 'fallback', reason: 'Unicode character boundary could not be mapped safely' };
						}
						const bRelEnd = bodyEnd - practiceStart;
						const bCharEnd = utf16ToChar.get(bRelEnd);
						if (bCharEnd === undefined) {
							return { status: 'fallback', reason: 'Unicode character boundary could not be mapped safely' };
						}

						const slices: InlineTextSlice[] = [];
						if (targetBlock && piece.sourceBlock) {
							// Tier 2: Known coarse block ownership, incomplete fine provenance.
							lastTargetSourceBlock = targetBlock;
							recordBlockOrder(targetBlock, piece, piece.sourceBlock.occurrence);
			if (targetBlock.kind === 'paragraph' && piece.focusedPrefixText) {
				targetBlock.leadingText = piece.focusedPrefixText.trimEnd();
			}
							targetBlock.reducedFidelity = true;
							if (targetBlock.kind === 'code' && piece.sourceBlock.codeMode) {
								targetBlock.codeMode = piece.sourceBlock.codeMode;
								if (piece.sourceBlock.codeMode === 'exact') {
									const list = exactCodePiecesByBlockKey.get(targetBlock.key) ?? [];
									if (!list.some((p) => p.partId === piece.partId)) list.push(piece);
									exactCodePiecesByBlockKey.set(targetBlock.key, list);
								}
							}

							if (bCharEnd > tCharStart) {
								slices.push({
									kind: 'text',
									lineId: line.id,
									chunkIndex,
									lineIndex: line.lineIndex,
									charStart: tCharStart,
									charEnd: bCharEnd,
									sourceStart: targetBlock.sourceStart,
									sourceEnd: targetBlock.sourceEnd,
									blockOccurrence: piece.sourceBlock.occurrence,
									coarseOnly: true,
									text: line.text.slice(tRelStart, bRelEnd),
									style: {},
								});
							}
							if (tCharEnd > bCharEnd) {
								slices.push({
									kind: 'text',
									lineId: line.id,
									chunkIndex,
									lineIndex: line.lineIndex,
									charStart: bCharEnd,
									charEnd: tCharEnd,
									sourceStart: targetBlock.sourceEnd,
									sourceEnd: targetBlock.sourceEnd,
									blockOccurrence: piece.sourceBlock.occurrence,
									coarseOnly: true,
									text: line.text.slice(bRelEnd, tRelEnd),
									style: {},
									synthetic: true,
								});
							}
							const seg: InlineInputSegment = {
								key: `${line.id}:${segOrdinal++}`,
								lineId: line.id,
								chunkIndex,
								lineIndex: line.lineIndex,
								charStart: tCharStart,
								charEnd: tCharEnd,
								pieceId: entry.useSpanTarget ? undefined : piece.pieceId,
								blockOccurrence: piece.sourceBlock.occurrence,
								slices,
							};
							ensureSegments(targetBlock).push(seg);
							lineSegments.push(seg);
						} else {
							// Tier 3: Unrecoverable block identity -> plain fallback piece without invented source offsets.
							const fb = getFallbackBlock(piece);
							if (bCharEnd > tCharStart) {
								slices.push({
									kind: 'text',
									lineId: line.id,
									chunkIndex,
									lineIndex: line.lineIndex,
									charStart: tCharStart,
									charEnd: bCharEnd,
									pieceId: piece.pieceId,
									pieceLocalStart: Math.max(0, lineCursor - piece.chunkStart),
									pieceLocalEnd: Math.max(0, bodyEnd - piece.chunkStart),
									text: line.text.slice(tRelStart, bRelEnd),
									style: {},
								});
							}
							if (tCharEnd > bCharEnd) {
								slices.push({
									kind: 'text',
									lineId: line.id,
									chunkIndex,
									lineIndex: line.lineIndex,
									charStart: bCharEnd,
									charEnd: tCharEnd,
									pieceId: piece.pieceId,
									text: line.text.slice(bRelEnd, tRelEnd),
									style: {},
									synthetic: true,
								});
							}
							const seg: InlineInputSegment = {
								key: `${line.id}:${segOrdinal++}`,
								lineId: line.id,
								chunkIndex,
								lineIndex: line.lineIndex,
								charStart: tCharStart,
								charEnd: tCharEnd,
								pieceId: entry.useSpanTarget ? undefined : piece.pieceId,
								slices,
							};
							fb.segments.push(seg);
							lineSegments.push(seg);
						}
					}

					lineCursor = territoryEnd;
				}

				// Completeness & ordering invariant check: no character lost, duplicated, or reordered.
				let verifyCp = 0;
				let rebuilt = '';
				for (const seg of lineSegments) {
					if (seg.charStart !== verifyCp) {
						return { status: 'fallback', reason: 'Segment alignment mismatch' };
					}
					for (const slice of seg.slices) rebuilt += slice.text;
					verifyCp = seg.charEnd;
				}
				if (verifyCp !== expectedChars || rebuilt !== line.text) {
					return { status: 'fallback', reason: 'Document alignment could not preserve all characters' };
				}
				segmentsByLineId.set(line.id, lineSegments);
			}
		}

		// Finalize anchors, read-only gaps, and markers on mapped source blocks.
		for (const block of blocks) {
			if (typeBlockMode && (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'list') && block.segments.length === 0) {
				block.readonlyOnly = true;
			}
			if (block.kind === 'paragraph' && block.segments.length === 0) {
				if (simplifyInline(block.rawMarkdown, { math: false }) === '') block.readonlyOnly = true;
			}
			if (block.kind === 'heading' && block.segments.length === 0) {
				const { contentStart, contentEnd } = blockContentRange(block);
				if (simplifyInline(rawMarkdown.slice(contentStart, contentEnd), { math: false }) === '') block.readonlyOnly = true;
			}
			if (block.kind === 'list' && block.segments.length === 0) {
				const itemRanges = parseListItemRanges(block.rawMarkdown, block.sourceStart);
				if (
					itemRanges.length > 0 &&
					itemRanges.every((it) => simplifyInline(it.rawBody.replace(TASK_MARKER, ''), { math: false }) === '')
				) {
					block.readonlyOnly = true;
				}
			}
			if (block.kind === 'paragraph' && block.segments.length > 0) {
				block.leadingText ??= leadingPracticeText(block);
				if (!block.reducedFidelity && block.leadingText) {
					const firstSlice = block.segments
						.flatMap((s) => s.slices)
						.find((s) => !s.synthetic && !s.coarseOnly && s.sourceStart !== undefined);
					if (firstSlice?.sourceStart !== undefined && firstSlice.sourceStart > block.sourceStart) {
						const prefixRaw = rawMarkdown.slice(block.sourceStart, Math.min(firstSlice.sourceStart, block.sourceEnd));
						block.leadingPrefixParts = splitPrefixWithGaps(prefixRaw, block.notePath);
					}
				}
			}
			if ((block.kind === 'heading' || block.kind === 'paragraph') && block.segments.length > 0) {
				if (!block.reducedFidelity) {
					const { contentStart, contentEnd } = blockContentRange(block);
					const hasLeadingPrefix = block.kind === 'paragraph' && Boolean(block.leadingText || block.leadingPrefixParts);
					attachSourceGaps(block.segments, rawMarkdown, block.notePath, contentStart, contentEnd, hasLeadingPrefix);
				}
				const anchorSegments: Array<{
					key: string;
					lineId: string;
					chunkIndex: number;
					lineIndex: number;
					lineCharStart: number;
					slices: Array<{ text: string; sourceStart: number; sourceEnd: number; blockOccurrence: number; synthetic?: boolean }>;
				}> = [];
				for (let si = 0; si < block.segments.length; si++) {
					const seg = block.segments[si]!;
					const prev = block.segments[si - 1];
					if (prev && prev.chunkIndex !== seg.chunkIndex) {
						const prevText = prev.slices.map((s) => s.text).join('');
						const currText = seg.slices.map((s) => s.text).join('');
						if (prevText !== '' && currText !== '' && !/\s$/.test(prevText) && !/^\s/.test(currText)) {
							const prevEnd = prev.slices.at(-1)?.sourceEnd ?? block.sourceStart;
							const occ = prev.slices.at(-1)?.blockOccurrence ?? blockOccurrenceByKey.get(block.key) ?? 0;
							anchorSegments.push({
								key: `__chunk_gap__:${seg.key}`,
								lineId: '',
								chunkIndex: -1,
								lineIndex: -1,
								lineCharStart: 0,
								slices: [{ text: ' ', sourceStart: prevEnd, sourceEnd: prevEnd, blockOccurrence: occ, synthetic: true }],
							});
						}
					}
					anchorSegments.push({
						key: seg.key,
						lineId: seg.lineId,
						chunkIndex: seg.chunkIndex,
						lineIndex: seg.lineIndex,
						lineCharStart: seg.charStart,
						slices: seg.slices.map((s) => ({
							text: s.text,
							sourceStart: s.sourceStart ?? block.sourceStart,
							sourceEnd: s.sourceEnd ?? block.sourceEnd,
							blockOccurrence: s.blockOccurrence ?? blockOccurrenceByKey.get(block.key) ?? 0,
							synthetic: s.synthetic,
						})),
					});
				}
				block.anchors = buildBlockSentenceAnchors({
					notePath: block.notePath,
					blockKey: block.key,
					blockKind: block.kind,
					blockSourceStart: block.sourceStart,
					blockSourceEnd: block.sourceEnd,
					segments: anchorSegments,
				});
				anchors.push(...block.anchors);
				block.markers = block.anchors.map((a) => ({
					kind: 'source',
					...a,
					blockKind: block.kind,
					exactSource: !block.reducedFidelity,
				}));
				continue;
			}
			if ((block.kind === 'list' || (block.kind !== 'heading' && block.kind !== 'paragraph' && block.kind !== 'math')) && block.segments && block.segments.length > 0) {
				if (block.kind === 'list' && !block.reducedFidelity) {
					const itemRanges = parseListItemRanges(block.rawMarkdown, block.sourceStart);
					if (itemRanges.length > 0) {
						const itemSegGroups = new Map<number, InlineInputSegment[]>();
						for (const seg of block.segments) {
							const segStart = seg.slices.find((s) => !s.synthetic && !s.coarseOnly && s.sourceStart !== undefined)?.sourceStart;
							const idx = segStart !== undefined
								? itemRanges.findIndex((it) => segStart >= it.sourceStart && segStart <= it.sourceEnd)
								: -1;
							if (idx >= 0) {
								const list = itemSegGroups.get(idx) ?? [];
								list.push(seg);
								itemSegGroups.set(idx, list);
							}
						}
						for (const [idx, segs] of itemSegGroups) {
							const itemRange = itemRanges[idx];
							if (!itemRange) continue;
							const bodyWithoutTask = itemRange.rawBody.replace(TASK_MARKER, '');
							const bodyStart = itemRange.bodyStart + (itemRange.rawBody.length - bodyWithoutTask.length);
							attachSourceGaps(segs, rawMarkdown, block.notePath, bodyStart, itemRange.sourceEnd, false);
						}
						const matchedSegCount = [...itemSegGroups.values()].reduce((sum, list) => sum + list.length, 0);
						if (matchedSegCount === block.segments.length) {
							block.items = itemRanges.map((itemRange, idx) => ({
								key: `${block.key}:item:${idx}`,
								sourceStart: itemRange.sourceStart,
								sourceEnd: itemRange.sourceEnd,
								rawBody: itemRange.rawBody,
								segments: itemSegGroups.get(idx) ?? [],
							}));
						}
					}
				}
				if (block.kind === 'code' && block.codeMode === 'exact') {
					const codePieces = exactCodePiecesByBlockKey.get(block.key) ?? [];
					const combinedRawCode = block.codeBody ?? codePieces.map((p) => p.text).join('\n');
					const literal = layoutLiteralLines(combinedRawCode);
					block.literalLines = literal;
					block.reducedFidelity = literal.some((l) => l.tabExpanded);
				}
				const occ = blockOccurrenceByKey.get(block.key) ?? 0;
				block.markers = buildContainerMarkers(block, occ);
			}
		}

		// Finalize piece-local markers on fallback blocks and sort by extraction order.
		const sortedFallbacks = [...fallbackBlocks.values()].sort(
			(a, b) => orderKey(a.extractionOrder, a.splitIndex) - orderKey(b.extractionOrder, b.splitIndex),
		);
		for (const fb of sortedFallbacks) {
			fb.markers = buildFallbackMarkers(fb);
		}

		// Interleave source blocks and fallback pieces in extraction order.
		const orderedBlocks: InlineDocumentBlock[] = [];
		if (hasOnlyLegacyUnowned && blockOrder.size === 0) {
			orderedBlocks.push(...sortedFallbacks);
		} else {
			let fbCursor = 0;
			for (const block of blocks) {
				const bOrder = blockOrder.get(block.key);
				if (bOrder !== undefined) {
					while (
						fbCursor < sortedFallbacks.length &&
						orderKey(sortedFallbacks[fbCursor]!.extractionOrder, sortedFallbacks[fbCursor]!.splitIndex) < bOrder
					) {
						orderedBlocks.push(sortedFallbacks[fbCursor++]!);
					}
				}
				orderedBlocks.push(block);
			}
			while (fbCursor < sortedFallbacks.length) {
				orderedBlocks.push(sortedFallbacks[fbCursor++]!);
			}
		}

		for (const block of orderedBlocks) {
			if (block.kind === 'fallback') {
				allMarkers.push(...block.markers);
			} else if (block.markers) {
				allMarkers.push(...block.markers);
			}
		}

		sections.push({ notePath: group.notePath, blocks: orderedBlocks });
	}

	return { status: 'ready', sections, segmentsByLineId, anchors, markers: allMarkers };
}
