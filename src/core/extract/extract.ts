import type { ExtractOptions, Section } from '../types';
import { failedProvenance, mapInlineProvenance } from '../provenance';
import { stripFrontmatter } from './frontmatter';
import { simplifyInline } from './inline';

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
}

type ParagraphKind = 'text' | 'quote' | 'callout';

/**
 * Markdown to sections of typeable paragraphs. Pure; follows initial-details/06-content-pipeline.md.
 * Known limit: Setext headings (underlined with === or ---) are not recognised.
 */
export function extractSections(markdown: string, options: ExtractOptions): Section[] {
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
	const inline = { math: options.math };

	const sections: Section[] = [];
	let current: Section = { headingPath: [], heading: null, paragraphs: [] };
	sections.push(current);
	const headingStack: { level: number; text: string }[] = [];

	let buffer: string[] = [];
	let bufferSourceStart: number | null = null;
	let bufferSourceEnd = 0;
	let bufferKind: ParagraphKind = 'text';
	let quoteKind: ParagraphKind | null = null;
	let lastWasList = false;
	let fence: Fence | null = null;
	let mathOpen = false;
	const comments: CommentState = { closer: null };
	let lineIndex = -1;
	let occurrence = 0;

	const emit = (text: string, sourceStart = lineStarts[lineIndex] ?? 0, sourceEnd = sourceStart, kind: 'paragraph' | 'list-item' | 'table' | 'code' | 'math' = 'paragraph'): void => {
		if (text !== '') {
			current.paragraphs.push(text);
			current.provenance ??= [];
			current.provenance.push(mapInlineProvenance(markdown.slice(sourceStart, sourceEnd), text, sourceStart, { occurrence: occurrence++, kind }, options.math));
		}
	};
	const flush = (): void => {
		if (buffer.length > 0) emit(simplifyInline(buffer.join(' '), inline), bufferSourceStart ?? lineStarts[lineIndex] ?? 0, bufferSourceEnd);
		buffer = [];
		bufferSourceStart = null;
		bufferSourceEnd = 0;
	};

	const closeFence = (): void => {
		if (!fence) return;
		const { language, lines: body } = fence;
		fence = null;
		if (QUERY_LANGUAGES.has(language.toLowerCase()) || options.codeBlocks === 'skip') return;
		if (options.codeBlocks === 'exact') {
			const text = body.join('\n').replace(/\s+$/, '');
			if (text.trim() !== '') emit(text);
			return;
		}
		const comment: string[] = [];
		for (const row of body) {
			const hit = CODE_COMMENT.exec(row);
			if (hit?.[1]) comment.push(hit[1]);
		}
		emit(simplifyInline(comment.join(' '), inline));
	};

	for (const raw of lines) {
		lineIndex++;
		if (fence) {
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
			fence = { marker: openFence[1], language: openFence[2] ?? '', lines: [] };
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

		if (trimmed.startsWith('$$')) {
			flush();
			if (!(trimmed.length > 2 && trimmed.endsWith('$$'))) mathOpen = true;
			else if (options.math) emit(simplifyInline(trimmed.slice(2, -2), inline));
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
			const headingStart = (lineStarts[lineIndex] ?? 0) + line.indexOf(heading[2] ?? '');
			current = {
				headingPath: headingStack.map((h) => h.text),
				heading: options.headings ? text : null,
				paragraphs: [],
				headingProvenance: options.headings ? mapInlineProvenance(heading[2] ?? '', text, headingStart, { occurrence: occurrence++, kind: 'heading' }, options.math) : undefined,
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
			if (!options.tables || TABLE_SEPARATOR.test(line)) continue;
			const cells = trimmed
				.slice(1, -1)
				.split('|')
				.map((cell) => simplifyInline(cell, inline))
				.filter((cell) => cell !== '');
			if (cells.length > 0) emit(cells.join(', '));
			continue;
		}

		if (QUOTE_PREFIX.test(line)) {
			const body = line.replace(QUOTE_PREFIX, '');
			const startsGroup = quoteKind === null;
			if (startsGroup) {
				flush();
				quoteKind = CALLOUT_HEAD.test(body.trim()) ? 'callout' : 'quote';
			}
			lastWasList = false;
			if (startsGroup && quoteKind === 'callout') continue; // the type line is dropped
			if (quoteKind === 'callout' ? !options.callouts : !options.quotes) continue;
			if (body.trim() === '') {
				flush();
				continue;
			}
			if (buffer.length > 0 && bufferKind !== quoteKind) flush();
			bufferKind = quoteKind ?? 'quote';
			buffer.push(body.trim());
			bufferSourceStart ??= lineStarts[lineIndex] ?? 0;
			bufferSourceEnd = (lineStarts[lineIndex] ?? 0) + raw.length;
			continue;
		}
		quoteKind = null;

		const item = LIST_ITEM.exec(line);
		if (item) {
			flush();
			lastWasList = true;
			if (!options.lists) continue;
			const body = (item[3] ?? '').replace(TASK_MARKER, '');
			const text = simplifyInline(body, inline);
			if (text !== '') emit(options.listMarkers ? `${item[2] ?? ''} ${text}` : text, lineStarts[lineIndex] ?? 0, (lineStarts[lineIndex] ?? 0) + raw.length, 'list-item');
			continue;
		}

		if (lastWasList && CONTINUATION.test(line)) {
			if (!options.lists) continue;
			const extra = simplifyInline(trimmed, inline);
			const last = current.paragraphs.length - 1;
			if (extra !== '' && last >= 0) {
				const prior = current.paragraphs[last] ?? '';
				current.paragraphs[last] = `${prior} ${extra}`;
				const map = current.provenance?.[last];
				if (map?.status === 'mapped') {
					current.provenance![last] = failedProvenance('List continuation mapping is unsupported');
				}
			}
			continue;
		}
		lastWasList = false;

		if (buffer.length > 0 && bufferKind !== 'text') flush();
		bufferKind = 'text';
		buffer.push(trimmed);
		bufferSourceStart ??= lineStarts[lineIndex] ?? 0;
		bufferSourceEnd = (lineStarts[lineIndex] ?? 0) + raw.length;
	}

	flush();
	closeFence();
	return sections.filter((section) => section.paragraphs.length > 0);
}
