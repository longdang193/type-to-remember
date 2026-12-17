import { stripFrontmatter } from '../../core/extract/frontmatter';
import { isValidProvenance } from '../../core/provenance';
import { buildBlockSentenceAnchors } from '../../core/sentence-anchors';
import type { SentenceAnchor } from '../../core/sentence-anchors';
import type { ProvenanceSpan } from '../../core/types';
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
const CONTINUATION = /^(?:\s{2,}|\t)\S/;
const HARD_BREAK_GAP = /^ {2,}\r?\n[ \t]*$/;
const INLINE_MATH = /\${1,2}(?=\S)([^$\n]*?\S)\${1,2}(?!\d)/g;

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
	/** Half-open UTF-16 offsets in raw source Markdown. */
	sourceStart: number;
	sourceEnd: number;
	blockOccurrence: number;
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
	slices: InlineTextSlice[];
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
}

export interface InlineParagraphBlock {
	kind: 'paragraph';
	key: string;
	notePath: string;
	sourceStart: number;
	sourceEnd: number;
	rawMarkdown: string;
	segments: InlineInputSegment[];
	anchors: SentenceAnchor[];
}

export interface InlineReadonlyBlock {
	kind: 'code' | 'math' | 'quote' | 'callout' | 'list' | 'table' | 'image' | 'hr' | 'footnote';
	key: string;
	notePath: string;
	sourceStart: number;
	sourceEnd: number;
	rawMarkdown: string;
	language?: string;
	isQuery?: boolean;
	codeBody?: string;
}

export type InlineDocumentBlock = InlineHeadingBlock | InlineParagraphBlock | InlineReadonlyBlock;

export interface InlineNoteSection {
	notePath: string;
	blocks: InlineDocumentBlock[];
}

export type InlineDocumentResult =
	| { status: 'ready'; sections: InlineNoteSection[]; segmentsByLineId: Map<string, InlineInputSegment[]>; anchors: SentenceAnchor[] }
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
export function parseSourceBlocks(markdown: string, notePath = ''): InlineDocumentBlock[] {
	const lines = splitLinesWithOffsets(markdown);
	const blocks: InlineDocumentBlock[] = [];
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

		const openFence = FENCE_OPEN.exec(raw);
		if (openFence?.[1] !== undefined) {
			flushBuffer();
			lastWasList = false;
			fence = { marker: openFence[1], language: openFence[2] ?? '', start, lines: [], end };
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
 * Scan inline source formatting (emphasis, highlight, strike, link labels, autolinks)
 * using the same delimiter precedence as `mapInlineProvenance`.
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
	let openDelimiter: string | null = null;
	while (cursor < source.length) {
		const rest = source.slice(cursor);
		const activeStyle = openDelimiter ? mergeStyle(inherited, delimiterStyle(openDelimiter)) : inherited;

		const link = /^\[([^\]]*)\]\(([^)]*)\)/.exec(rest);
		if (link) {
			const label = link[1] ?? '';
			const labelRanges = scanInlineStyles(label, sourceOffset + cursor + 1, mergeStyle(activeStyle, { link: true }));
			for (const r of labelRanges) ranges.push(r);
			cursor += link[0].length;
			continue;
		}

		const auto = /^<(https?:\/\/[^>\s]+)>/.exec(rest);
		if (auto) {
			const url = auto[1] ?? '';
			pushRange(cursor + 1, cursor + 1 + url.length, mergeStyle(activeStyle, { link: true }));
			cursor += auto[0].length;
			continue;
		}

		const mathMatch = /^\${1,2}(?=\S)([^$\n]*?\S)\${1,2}(?!\d)/.exec(rest);
		if (mathMatch) {
			cursor += mathMatch[0].length;
			continue;
		}

		if (source[cursor] === '\\' && cursor + 1 < source.length) {
			pushRange(cursor, cursor + 2, activeStyle);
			cursor += 2;
			continue;
		}

		if (openDelimiter && rest.startsWith(openDelimiter)) {
			cursor += openDelimiter.length;
			openDelimiter = null;
			continue;
		}

		let delimiter: string | null = null;
		for (const [open, close] of delimiterPairs) {
			if (!rest.startsWith(open)) continue;
			const closeAt = source.indexOf(close, cursor + open.length);
			if (closeAt > cursor + open.length) {
				delimiter = open;
				break;
			}
		}
		if (delimiter) {
			openDelimiter = delimiter;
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

function extractInlineMathGap(rawGap: string): string | null {
	// Ignore URL tail if the previous span was a Markdown link label before `](url)`.
	const cleaned = rawGap.replace(/^\]\([^)]*\)/, '');
	const matches = [...cleaned.matchAll(INLINE_MATH)].map((m) => m[0]);
	return matches.length > 0 ? matches.join(' ') : null;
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
		while (chunkText[cursor] === '\n') cursor++;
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

function findTargetBlock(blocks: readonly InlineDocumentBlock[], span: ProvenanceSpan): InlineHeadingBlock | InlineParagraphBlock | null {
	for (const block of blocks) {
		if (block.kind !== 'heading' && block.kind !== 'paragraph') continue;
		if (span.sourceStart >= block.sourceStart && span.sourceEnd <= block.sourceEnd) {
			if (span.block.kind === 'heading' && block.kind !== 'heading') continue;
			if (span.block.kind === 'paragraph' && block.kind !== 'paragraph') continue;
			return block;
		}
	}
	return null;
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

/**
 * Build the ordered source-block presentation for a LineSession document from raw Markdown and
 * chunk provenance. Any unsupported mapping or alignment gap returns `{ status: 'fallback', reason }`
 * so the caller can fall back cleanly to Under/Below without dropping or duplicating text.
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

	for (const group of noteGroups) {
		const rawMarkdown = sourceByPath.get(group.notePath);
		if (rawMarkdown === undefined) {
			return { status: 'fallback', reason: 'Source Markdown is unavailable for inline rendering' };
		}

		const blocks = parseSourceBlocks(rawMarkdown, group.notePath);
		const blockStyles = new Map<string, StyledRange[]>();
		const getStyles = (block: InlineHeadingBlock | InlineParagraphBlock): StyledRange[] => {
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

		let lastTargetBlock: InlineHeadingBlock | InlineParagraphBlock | null = null;
		let segOrdinal = 0;

		for (const { chunk, chunkIndex, lines } of group.chunks) {
			const map = chunk.provenance;
			if (!map || map.status !== 'mapped' || !isValidProvenance(map, chunk.text.length)) {
				return {
					status: 'fallback',
					reason: map?.failure ?? 'This note contains syntax or blocks not yet supported inline',
				};
			}

			const located = locateLinesInChunk(chunk.text, lines);
			if (!located) {
				return { status: 'fallback', reason: 'Line layout could not be aligned with chunk text' };
			}

			for (const loc of located) {
				const { line, practiceStart, practiceEnd, utf16ToChar } = loc;
				const expectedChars = Array.from(line.text).length;
				if (practiceEnd === practiceStart) {
					segmentsByLineId.set(line.id, []);
					continue;
				}

				const overlapping = map.spans.filter((s) => s.practiceEnd > practiceStart && s.practiceStart < practiceEnd);
				let coveredUntil = practiceStart;
				const lineSegments: InlineInputSegment[] = [];

				let currentSeg: InlineInputSegment | null = null;
				let currentBlock: InlineHeadingBlock | InlineParagraphBlock | null = null;
				let prevNonSyntheticSpan: ProvenanceSpan | null = null;

				const finalizeSegment = (): void => {
					if (currentSeg && currentBlock) {
						currentBlock.segments.push(currentSeg);
						lineSegments.push(currentSeg);
					}
					currentSeg = null;
				};

				for (const span of overlapping) {
					const sStart = Math.max(span.practiceStart, practiceStart);
					const sEnd = Math.min(span.practiceEnd, practiceEnd);
					if (sStart !== coveredUntil) {
						return { status: 'fallback', reason: 'Source mapping has a coverage gap' };
					}
					coveredUntil = sEnd;

					const relStart = sStart - practiceStart;
					const relEnd = sEnd - practiceStart;
					const charStart = utf16ToChar.get(relStart);
					const charEnd = utf16ToChar.get(relEnd);
					if (charStart === undefined || charEnd === undefined) {
						return { status: 'fallback', reason: 'Unicode character boundary could not be mapped safely' };
					}

					const sliceText = line.text.slice(relStart, relEnd);
					let targetBlock: InlineHeadingBlock | InlineParagraphBlock | null;
					if (span.synthetic) {
						targetBlock = currentBlock ?? lastTargetBlock;
					} else {
						targetBlock = findTargetBlock(blocks, span);
					}
					if (!targetBlock) {
						return { status: 'fallback', reason: 'This note contains block types that use Under layout' };
					}
					lastTargetBlock = targetBlock;

					// Detect excluded inline math gap between two spans of the same block & line.
					if (!span.synthetic && prevNonSyntheticSpan && currentBlock === targetBlock && prevNonSyntheticSpan.sourceEnd < span.sourceStart) {
						const gapRaw = rawMarkdown.slice(prevNonSyntheticSpan.sourceEnd, span.sourceStart);
						const mathExpr = extractInlineMathGap(gapRaw);
						if (mathExpr !== null && currentSeg) {
							currentSeg.trailingGap = { kind: 'gap', rawMarkdown: mathExpr, notePath: group.notePath };
							finalizeSegment();
						}
					}

					if (currentBlock !== targetBlock) {
						finalizeSegment();
						currentBlock = targetBlock;
					}

					if (!currentSeg) {
						currentSeg = {
							key: `${line.id}:${segOrdinal++}`,
							lineId: line.id,
							chunkIndex,
							lineIndex: line.lineIndex,
							charStart,
							charEnd,
							slices: [],
						};
					}

					// Partition slice by inline formatting boundaries when source maps 1:1 in UTF-16.
					const styles = span.synthetic ? [] : getStyles(targetBlock);
					const spanUtf16OffsetInSource = !span.synthetic && span.sourceEnd - span.sourceStart === span.practiceEnd - span.practiceStart
						? span.sourceStart + (sStart - span.practiceStart)
						: span.sourceStart;
					const oneToOne = !span.synthetic && span.sourceEnd - span.sourceStart === span.practiceEnd - span.practiceStart;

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
						const prevOneToOne = prev ? prev.sourceEnd - prev.sourceStart === prev.text.length : false;
						const nextOneToOne = sliceSourceEnd - sliceSourceStart === text.length;
						const canMergeSource = prev !== undefined && (
							(prevOneToOne && nextOneToOne && prev.sourceEnd === sliceSourceStart) ||
							(prev.sourceStart === sliceSourceStart && prev.sourceEnd === sliceSourceEnd)
						);
						if (
							prev &&
							prev.charEnd === charFrom &&
							Boolean(prev.synthetic) === Boolean(synthetic) &&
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

					// Detect explicit two-space hard break at this space span.
					if (
						!span.synthetic &&
						targetBlock.kind === 'paragraph' &&
						sliceText === ' ' &&
						HARD_BREAK_GAP.test(rawMarkdown.slice(span.sourceStart, span.sourceEnd)) &&
						sEnd < practiceEnd
					) {
						currentSeg.hardBreakAfter = true;
						finalizeSegment();
					}

					if (!span.synthetic) prevNonSyntheticSpan = span;
				}

				finalizeSegment();
				if (coveredUntil !== practiceEnd) {
					return { status: 'fallback', reason: 'Source mapping did not cover the full practice line' };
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

		for (const block of blocks) {
			if ((block.kind !== 'heading' && block.kind !== 'paragraph') || block.segments.length === 0) continue;
			block.anchors = buildBlockSentenceAnchors({
				notePath: block.notePath,
				blockKey: block.key,
				blockKind: block.kind,
				blockSourceStart: block.sourceStart,
				blockSourceEnd: block.sourceEnd,
				segments: block.segments.map((seg) => ({
					key: seg.key,
					lineId: seg.lineId,
					chunkIndex: seg.chunkIndex,
					lineIndex: seg.lineIndex,
					lineCharStart: seg.charStart,
					slices: seg.slices,
				})),
			});
			anchors.push(...block.anchors);
		}

		sections.push({ notePath: group.notePath, blocks });
	}

	return { status: 'ready', sections, segmentsByLineId, anchors };
}
