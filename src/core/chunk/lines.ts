import type { LineLayout } from '../types';

/** A token longer than this (a URL, say) gets its own line in word-count layout. */
export const LONG_TOKEN_LENGTH = 24;
const MAX_LINE_WORDS = 8;

/** Four practice spaces mapped from one literal source tab in exact-code practice. */
export const CODE_TAB_SPACES = '    ';

/** One display line and where it starts in the chunk text. */
export interface LayoutLine {
	text: string;
	start: number;
}

/** One logical code line preserving literal spaces, line boundaries, and 4-space tab expansion. */
export interface LiteralLayoutLine extends LayoutLine {
	/** Starting UTF-16 offset in the input text before tab expansion. */
	inputStart: number;
	/** Ending UTF-16 offset (exclusive) in the input text before tab expansion. */
	inputEnd: number;
	/** True when this logical line has zero characters and advances on Enter. */
	isEmpty: boolean;
	/** True when at least one literal tab was expanded to four practice spaces. */
	tabExpanded: boolean;
	/** False when tab conversion occurred (or CRLF normalization shifted offsets); never claims byte-exact tab matching. */
	byteExact: boolean;
}

/** Convert literal tab characters to four practice spaces without altering any other character. */
export function expandCodeTabs(text: string): string {
	return text.replace(/\t/g, CODE_TAB_SPACES);
}

interface Token {
	text: string;
	start: number;
}

/** Width of a character in monospace cells: 2 for East Asian wide characters and emoji, 0 for combining marks. */
export function cellWidth(ch: string): number {
	const code = ch.codePointAt(0) ?? 0;
	if (code >= 0x0300 && code <= 0x036f) return 0;
	if (
		(code >= 0x1100 && code <= 0x115f) ||
		(code >= 0x2e80 && code <= 0x303e) ||
		(code >= 0x3041 && code <= 0x33ff) ||
		(code >= 0x3400 && code <= 0x4dbf) ||
		(code >= 0x4e00 && code <= 0x9fff) ||
		(code >= 0xa000 && code <= 0xa4cf) ||
		(code >= 0xac00 && code <= 0xd7a3) ||
		(code >= 0xf900 && code <= 0xfaff) ||
		(code >= 0xfe30 && code <= 0xfe6f) ||
		(code >= 0xff00 && code <= 0xff60) ||
		(code >= 0xffe0 && code <= 0xffe6) ||
		(code >= 0x1f300 && code <= 0x1faff)
	) {
		return 2;
	}
	return 1;
}

/** Width of a line in cells when each space takes `spaceCells` (more than 1 when words are spaced further apart). */
export function lineCells(text: string, spaceCells = 1): number {
	let cells = 0;
	for (const ch of text) cells += ch === ' ' ? spaceCells : cellWidth(ch);
	return cells;
}

export function textCells(text: string): number {
	let cells = 0;
	for (const ch of text) cells += cellWidth(ch);
	return cells;
}

/** Spread n words over the fewest lines of at most 8 words, sizes differing by at most one. */
function evenSizes(count: number): number[] {
	const lines = Math.ceil(count / MAX_LINE_WORDS);
	const base = Math.floor(count / lines);
	const extra = count % lines;
	return Array.from({ length: lines }, (_, i) => (i < extra ? base + 1 : base));
}

/** The words of each hard-broken segment (a newline, such as after a typed heading, starts a new one). */
function segments(text: string): Token[][] {
	const out: Token[][] = [];
	let offset = 0;
	for (const segment of text.split('\n')) {
		const tokens: Token[] = [];
		for (const match of segment.matchAll(/\S+/g)) tokens.push({ text: match[0], start: offset + (match.index ?? 0) });
		out.push(tokens);
		offset += segment.length + 1;
	}
	return out;
}

const lineOf = (tokens: Token[]): LayoutLine => ({ text: tokens.map((t) => t.text).join(' '), start: tokens[0]?.start ?? 0 });

function wordLines(tokens: Token[]): LayoutLine[] {
	const lines: LayoutLine[] = [];
	let run: Token[] = [];
	const flush = (): void => {
		let at = 0;
		for (const size of evenSizes(run.length)) {
			lines.push(lineOf(run.slice(at, at + size)));
			at += size;
		}
		run = [];
	};
	for (const token of tokens) {
		if (Array.from(token.text).length > LONG_TOKEN_LENGTH) {
			flush();
			lines.push(lineOf([token]));
		} else {
			run.push(token);
		}
	}
	flush();
	return lines;
}

/** Fill each line with whole words while they fit; a word wider than a line sits on its own. */
function widthLines(tokens: Token[], maxCells: number, spaceCells: number): LayoutLine[] {
	const lines: LayoutLine[] = [];
	let current: Token[] = [];
	let cells = 0;
	for (const token of tokens) {
		const w = textCells(token.text);
		if (current.length === 0) {
			current = [token];
			cells = w;
		} else if (cells + spaceCells + w <= maxCells) {
			current.push(token);
			cells += spaceCells + w;
		} else {
			lines.push(lineOf(current));
			current = [token];
			cells = w;
		}
	}
	if (current.length > 0) lines.push(lineOf(current));
	return lines;
}

/**
 * Cut chunk text into display lines. Every line but the last of a paragraph ends with the space that
 * separated it from the next line. In "words" layout a line has 5 to 8 words (a run of fewer than
 * 5 words, or the single case of 9, can be shorter) and never depends on pane width. In "width"
 * layout lines are filled up to `maxCells`. A newline (a typed heading) is always a hard break.
 */
export function layoutLines(text: string, layout: LineLayout = { kind: 'words' }): LayoutLine[] {
	const lines: LayoutLine[] = [];
	for (const tokens of segments(text)) {
		const cut = layout.kind === 'words' ? wordLines(tokens) : widthLines(tokens, Math.max(1, layout.maxCells), Math.max(1, layout.spaceCells ?? 1));
		// The space where a line broke is still a space in the text, so it belongs to the line before it
		// (drawn as a dot, and typed). The last line of a paragraph has none: a newline is not typed.
		cut.forEach((line, i) => lines.push(i < cut.length - 1 ? { text: `${line.text} `, start: line.start } : line));
	}
	return lines;
}

/** Word-count layout as plain strings, without the trailing space each broken line carries. */
export function splitIntoLines(text: string): string[] {
	return layoutLines(text).map((line) => line.text.trimEnd());
}

/**
 * Lay out exact code by logical lines while preserving leading indentation, repeated internal
 * spaces, trailing line spaces, and empty lines. Literal tabs expand to four practice spaces
 * without claiming byte-exact source matching when conversion occurs.
 */
export function layoutLiteralLines(text: string): LiteralLayoutLine[] {
	if (text === '') return [];
	const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
	const out: LiteralLayoutLine[] = [];
	let practiceCursor = 0;
	let inputCursor = 0;

	for (const rawLine of rawLines) {
		const inputStart = inputCursor;
		const inputEnd = inputStart + rawLine.length;
		const tabExpanded = rawLine.includes('\t');
		const lineText = tabExpanded ? expandCodeTabs(rawLine) : rawLine;
		out.push({
			text: lineText,
			start: practiceCursor,
			inputStart,
			inputEnd,
			isEmpty: lineText.length === 0,
			tabExpanded,
			byteExact: !tabExpanded,
		});
		practiceCursor += lineText.length + 1;
		inputCursor += rawLine.length;
		if (text[inputCursor] === '\r' && text[inputCursor + 1] === '\n') inputCursor += 2;
		else if (text[inputCursor] === '\r' || text[inputCursor] === '\n') inputCursor += 1;
	}

	return out;
}
