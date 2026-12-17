import type { CodeBlockMode, ExtractOptions, ProvenanceMap, SourceBlockIdentity } from '../types';
import { failedProvenance, mapInlineProvenance } from '../provenance';
import { stripFrontmatter } from './frontmatter';
import { simplifyInline } from './inline';
import { makePieceId } from './pieces';
import type { CoarseSourceBlock, ExtractedPiece, ExtractedSection, SourceBlockKind } from './pieces';

export type { CoarseSourceBlock, ExtractedPiece, ExtractedSection, SourceBlockKind } from './pieces';

/** Fenced blocks in these languages are queries, never typeable, whatever the code-block setting. */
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
const CODE_COMMENT = /^\s*(?:\/\/+|#+|--)\s?(.*)$/;

interface CommentState {
	closer: '-->' | '%%' | null;
}

/** Remove HTML and Obsidian comments from one line, carrying open comments across lines. */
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

interface Fence {
	marker: string;
	language: string;
	lines: string[];
	start: number;
	end: number;
}

type ParagraphKind = 'text' | 'quote' | 'callout';

/**
 * Markdown to sections of typeable paragraphs. Pure; follows initial-details/06-content-pipeline.md.
 * Known limit: Setext headings (underlined with === or ---) are not recognised.
 */
export function extractSections(markdown: string, options: ExtractOptions): ExtractedSection[] {
	const sourceBody = stripFrontmatter(markdown);
	const frontmatterLength = markdown.length - sourceBody.length;
	const lines = sourceBody.replace(/\r\n?/g, '\n').split('\n');
	const lineStarts: number[] = [];
	let sourceCursor = 0;
	for (const line of lines) {
		lineStarts.push(frontmatterLength + sourceCursor);
		sourceCursor += line.length;
		if (sourceBody[sourceCursor] === '\r' && sourceBody[sourceCursor + 1] === '\n') sourceCursor += 2;
		else if (sourceBody[sourceCursor] === '\r' || sourceBody[sourceCursor] === '\n') sourceCursor++;
	}
	const inline = { math: options.math && !options.typeBlock };

	const sections: ExtractedSection[] = [];
	let current: ExtractedSection = { headingPath: [], heading: null, paragraphs: [], pieces: [] };
	sections.push(current);
	const headingStack: { level: number; text: string }[] = [];

	let buffer: string[] = [];
	let bufferSourceStart: number | null = null;
	let bufferSourceEnd = 0;
	let quoteBlockStart: number | null = null;
	let bufferKind: ParagraphKind = 'text';
	let quoteKind: ParagraphKind | null = null;
	let lastWasList = false;
	let fence: Fence | null = null;
	let typeBlockMarker: string | null = null;
	let savedHeadingStack: { level: number; text: string }[] | null = null;
	const inTypeBlock = (): boolean => options.typeBlock === true && typeBlockMarker !== null;
	let mathOpen = false;
	const comments: CommentState = { closer: null };
	let lineIndex = -1;
	let occurrence = 0;
	let nextOrder = 0;

	const emit = (
		text: string,
		sourceStart = lineStarts[lineIndex] ?? 0,
		sourceEnd = sourceStart,
		kind: Exclude<SourceBlockKind, 'heading'> = 'paragraph',
		codeMeta?: { language?: string; codeMode?: CodeBlockMode; isQuery?: boolean },
	): void => {
		if (text !== '') {
			const occ = occurrence++;
			const order = nextOrder++;
			const spanKind: SourceBlockIdentity['kind'] = kind === 'callout' ? 'quote' : kind;
			const provenance: ProvenanceMap = kind === 'code'
				? failedProvenance(
					codeMeta?.codeMode === 'exact'
						? 'Exact code uses literal layout without inline provenance'
						: 'Code comment extraction uses coarse block ownership',
				)
				: mapInlineProvenance(markdown.slice(sourceStart, sourceEnd), text, sourceStart, { occurrence: occ, kind: spanKind }, options.math && !inTypeBlock());
			const sourceBlock: CoarseSourceBlock = {
				occurrence: occ,
				kind,
				sourceStart,
				sourceEnd,
				...(inTypeBlock() ? { language: 'ad-type' } : {}),
				...(codeMeta ?? {}),
			};
			const piece: ExtractedPiece = {
				pieceId: makePieceId(order, kind, sourceStart, sourceEnd),
				extractionOrder: order,
				text,
				sourceBlock,
				provenance,
			};
			current.paragraphs.push(text);
			current.provenance ??= [];
			current.provenance.push(provenance);
			current.pieces.push(piece);
		}
	};
	const flush = (): void => {
		if (buffer.length > 0) {
			const kind: Exclude<SourceBlockKind, 'heading'> =
				bufferKind === 'callout' ? 'callout' : bufferKind === 'quote' ? 'quote' : 'paragraph';
			const start = kind === 'callout' && quoteBlockStart !== null ? quoteBlockStart : (bufferSourceStart ?? lineStarts[lineIndex] ?? 0);
			emit(simplifyInline(buffer.join(' '), inline), start, bufferSourceEnd, kind);
		}
		buffer = [];
		bufferSourceStart = null;
		bufferSourceEnd = 0;
		quoteBlockStart = null;
	};

	const closeFence = (): void => {
		if (!fence) return;
		const { language, lines: body, start: fenceStart, end: fenceEnd } = fence;
		fence = null;
		const isQuery = QUERY_LANGUAGES.has(language.toLowerCase());
		if (options.typeBlock || language.toLowerCase() === 'ad-type' || isQuery || options.codeBlocks === 'skip') {
			const occ = occurrence++;
			current.skippedBlocks ??= [];
			current.skippedBlocks.push({
				occurrence: occ,
				kind: 'code',
				sourceStart: fenceStart,
				sourceEnd: fenceEnd,
				language,
				codeMode: 'skip',
				isQuery,
			});
			return;
		}
		if (options.codeBlocks === 'exact') {
			const rawCode = body.join('\n').replace(/\s+$/, '');
			const text = rawCode.replace(/\t/g, '    ');
			if (text.trim() !== '') {
				emit(text, fenceStart, fenceEnd, 'code', { language, codeMode: 'exact', isQuery: false });
			} else {
				const occ = occurrence++;
				current.skippedBlocks ??= [];
				current.skippedBlocks.push({
					occurrence: occ,
					kind: 'code',
					sourceStart: fenceStart,
					sourceEnd: fenceEnd,
					language,
					codeMode: 'exact',
					isQuery: false,
				});
			}
			return;
		}
		const comment: string[] = [];
		for (const row of body) {
			const hit = CODE_COMMENT.exec(row);
			if (hit?.[1]) comment.push(hit[1]);
		}
		const commentText = simplifyInline(comment.join(' '), inline);
		if (commentText !== '') {
			emit(commentText, fenceStart, fenceEnd, 'code', { language, codeMode: 'comments', isQuery: false });
		} else {
			const occ = occurrence++;
			current.skippedBlocks ??= [];
			current.skippedBlocks.push({
				occurrence: occ,
				kind: 'code',
				sourceStart: fenceStart,
				sourceEnd: fenceEnd,
				language,
				codeMode: 'comments',
				isQuery: false,
			});
		}
	};

	for (const raw of lines) {
		lineIndex++;
		const lineStart = lineStarts[lineIndex] ?? 0;
		const lineEnd = lineStart + raw.length;
		if (options.typeBlock && !fence && typeBlockMarker !== null) {
			const close = new RegExp(`^\\s*${typeBlockMarker[0] === '`' ? '`' : '~'}{${typeBlockMarker.length},}\\s*$`);
			if (close.test(raw)) {
				flush();
				typeBlockMarker = null;
				headingStack.splice(0, headingStack.length, ...(savedHeadingStack ?? []));
				savedHeadingStack = null;
				current = { headingPath: headingStack.map((h) => h.text), heading: null, paragraphs: [], pieces: [] };
				sections.push(current);
				quoteKind = null;
				lastWasList = false;
				mathOpen = false;
				comments.closer = null;
				continue;
			}
		}
		if (options.typeBlock && !fence && typeBlockMarker === null) {
			const candidate = FENCE_OPEN.exec(raw);
			if (candidate?.[1] !== undefined) {
				flush();
				quoteKind = null;
				lastWasList = false;
				if ((candidate[2] ?? '').toLowerCase() === 'ad-type') {
					typeBlockMarker = candidate[1];
					savedHeadingStack = [...headingStack];
				} else {
					fence = { marker: candidate[1], language: candidate[2] ?? '', lines: [], start: lineStart, end: lineEnd };
				}
			}
			continue;
		}
		if (fence) {
			fence.end = lineEnd;
			const close = new RegExp(`^\\s*${fence.marker[0] === '`' ? '`' : '~'}{${fence.marker.length},}\\s*$`);
			if (close.test(raw)) closeFence();
			else fence.lines.push(raw);
			continue;
		}

		const openFence = FENCE_OPEN.exec(raw);
		if (openFence?.[1] !== undefined) {
			flush();
			quoteKind = null;
			lastWasList = false;
			fence = { marker: openFence[1], language: openFence[2] ?? '', lines: [], start: lineStart, end: lineEnd };
			continue;
		}

		if (mathOpen) {
			if (raw.includes('$$')) mathOpen = false;
			continue;
		}

		const line = stripComments(raw, comments);
		const trimmed = line.trim();

		// A line that was only a comment vanishes without breaking the paragraph around it.
		if (trimmed === '' && raw.trim() !== '') continue;

		const displayMath = /^\$\$(.+)\$\$$/.exec(trimmed);
		if (displayMath?.[1] !== undefined) {
			flush();
			if (options.math && !inTypeBlock()) emit(simplifyInline(displayMath[1], inline), lineStart, lineEnd, 'math');
			continue;
		}
		if (trimmed === '$$') {
			flush();
			mathOpen = true;
			continue;
		}

		if (trimmed === '') {
			flush();
			quoteKind = null;
			lastWasList = false;
			continue;
		}

		const heading = HEADING.exec(line);
		if (heading?.[1] !== undefined) {
			flush();
			quoteKind = null;
			lastWasList = false;
			const level = heading[1].length;
			const text = simplifyInline(heading[2] ?? '', inline);
			if (text === '') continue;
			while (headingStack.length > 0 && (headingStack[headingStack.length - 1]?.level ?? 0) >= level) {
				headingStack.pop();
			}
			headingStack.push({ level, text });
			const headingStart = lineStart + line.indexOf(heading[2] ?? '');
			let headingProvenance: ProvenanceMap | undefined;
			let headingPiece: ExtractedPiece | undefined;
			if (options.headings || inTypeBlock()) {
				const occ = occurrence++;
				const order = nextOrder++;
				headingProvenance = mapInlineProvenance(heading[2] ?? '', text, headingStart, { occurrence: occ, kind: 'heading' }, options.math && !inTypeBlock());
				headingPiece = {
					pieceId: makePieceId(order, 'heading', lineStart, lineEnd),
					extractionOrder: order,
					text,
					sourceBlock: {
						occurrence: occ,
						kind: 'heading',
						sourceStart: lineStart,
						sourceEnd: lineEnd,
						...(inTypeBlock() ? { language: 'ad-type' } : {}),
					},
					provenance: headingProvenance,
				};
			}
			current = {
				headingPath: headingStack.map((h) => h.text),
				heading: options.headings || inTypeBlock() ? text : null,
				paragraphs: [],
				pieces: [],
				headingProvenance,
				headingPiece,
			};
			sections.push(current);
			continue;
		}

		if (HORIZONTAL_RULE.test(line) || FOOTNOTE_DEFINITION.test(line)) {
			flush();
			quoteKind = null;
			lastWasList = false;
			continue;
		}

		if (TABLE_ROW.test(line)) {
			flush();
			quoteKind = null;
			lastWasList = false;
			if (!(options.tables || inTypeBlock()) || TABLE_SEPARATOR.test(line)) continue;
			const cells = trimmed
				.slice(1, -1)
				.split('|')
				.map((cell) => simplifyInline(cell, inline))
				.filter((cell) => cell !== '');
			if (cells.length > 0) emit(cells.join(', '), lineStart, lineEnd, 'table');
			continue;
		}

		if (QUOTE_PREFIX.test(line)) {
			const body = line.replace(QUOTE_PREFIX, '');
			const startsGroup = quoteKind === null;
			if (startsGroup) {
				flush();
				quoteKind = CALLOUT_HEAD.test(body.trim()) ? 'callout' : 'quote';
				if (quoteKind === 'callout') quoteBlockStart = lineStart;
			}
			lastWasList = false;
			if (startsGroup && quoteKind === 'callout') continue; // the type line is dropped
			if (quoteKind === 'callout' ? !(options.callouts || inTypeBlock()) : !(options.quotes || inTypeBlock())) continue;
			if (body.trim() === '') {
				flush();
				continue;
			}
			if (buffer.length > 0 && bufferKind !== quoteKind) flush();
			bufferKind = quoteKind ?? 'quote';
			buffer.push(body.trim());
			bufferSourceStart ??= lineStart;
			bufferSourceEnd = lineEnd;
			continue;
		}
		quoteKind = null;

		const item = LIST_ITEM.exec(line);
		if (item) {
			flush();
			lastWasList = true;
			if (!(options.lists || inTypeBlock())) continue;
			const body = (item[3] ?? '').replace(TASK_MARKER, '');
			const text = simplifyInline(body, inline);
			if (text !== '') emit(options.listMarkers ? `${item[2] ?? ''} ${text}` : text, lineStart, lineEnd, 'list-item');
			continue;
		}

		if (lastWasList && CONTINUATION.test(line)) {
			if (!(options.lists || inTypeBlock())) continue;
			const extra = simplifyInline(trimmed, inline);
			const last = current.paragraphs.length - 1;
			if (extra !== '' && last >= 0) {
				const prior = current.paragraphs[last] ?? '';
				const combined = `${prior} ${extra}`;
				current.paragraphs[last] = combined;
				const map = current.provenance?.[last];
				const failed = map?.status === 'mapped'
					? failedProvenance('List continuation mapping is unsupported')
					: map;
				if (failed && current.provenance) {
					current.provenance[last] = failed;
				}
				const lastPiece = current.pieces[last];
				if (lastPiece) {
					lastPiece.text = combined;
					if (lastPiece.sourceBlock) {
						lastPiece.sourceBlock = { ...lastPiece.sourceBlock, sourceEnd: lineEnd };
					}
					if (failed) lastPiece.provenance = failed;
				}
			}
			continue;
		}
		lastWasList = false;

		if (buffer.length > 0 && bufferKind !== 'text') flush();
		bufferKind = 'text';
		buffer.push(trimmed);
		bufferSourceStart ??= lineStart;
		bufferSourceEnd = lineEnd;
	}

	flush();
	closeFence();
	return sections.filter((section) => section.paragraphs.length > 0);
}
