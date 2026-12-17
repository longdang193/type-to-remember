import type { ProvenanceMap, ProvenanceSpan } from './types';
import { ESCAPABLE, matchReadonlyInlineAt } from './extract/inline';

/** Convert a code-point cursor offset to the UTF-16 offset required by String.slice. */
export function codePointOffsetToUtf16(text: string, offset: number): number {
	if (!Number.isInteger(offset) || offset < 0) throw new RangeError('Code-point offset must be a non-negative integer');
	let points = 0;
	let utf16 = 0;
	for (const point of text) {
		if (points === offset) return utf16;
		points++;
		utf16 += point.length;
	}
	if (points === offset) return utf16;
	throw new RangeError('Code-point offset exceeds the text length');
}

/** Build a map that callers can detect and use to select their existing feedback fallback. */
export function failedProvenance(reason: string): ProvenanceMap {
	return { status: 'failed', spans: [], failure: reason };
}

interface MappedCharacter {
	character: string;
	sourceStart: number;
	sourceEnd: number;
}

type MappedToken =
	| { kind: 'char'; character: string; sourceStart: number; sourceEnd: number }
	| { kind: 'excluded'; sourceStart: number; sourceEnd: number };

const DELIMITER_PAIRS: ReadonlyArray<readonly [string, string]> = [
	['***', '***'],
	['**', '**'],
	['*', '*'],
	['__', '__'],
	['_', '_'],
	['~~', '~~'],
	['==', '=='],
];

/** Find the closing delimiter offset if `open` at `cursor` forms a valid emphasis span. */
export function findClosingEmphasis(source: string, cursor: number, limit: number, open: string): number {
	const innerStart = cursor + open.length;
	if (innerStart >= limit) return -1;
	const firstInner = source[innerStart] ?? '';
	if ((open === '*' || open === '_' || open === '__') && /\s/.test(firstInner)) return -1;
	if (open.startsWith('_')) {
		if (cursor > 0 && /\w/.test(source[cursor - 1] ?? '')) return -1;
		if (firstInner === '_') return -1;
	}

	let pos = innerStart + 1;
	while (pos + open.length <= limit) {
		if (source[pos] === '\\' && pos + 1 < limit && ESCAPABLE.includes(source[pos + 1] ?? '')) {
			pos += 2;
			continue;
		}
		if (source[pos] === '`') {
			const codeEnd = source.indexOf('`', pos + 1);
			if (codeEnd > pos && codeEnd < limit) {
				pos = codeEnd + 1;
				continue;
			}
		}
		const readonlyLen = matchReadonlyInlineAt(source, pos, limit, source, 0);
		if (readonlyLen > 0) {
			pos += readonlyLen;
			continue;
		}
		if (source.startsWith(open, pos)) {
			const prevChar = source[pos - 1] ?? '';
			const afterChar = source[pos + open.length] ?? '';
			const invalidSpace = (open === '*' || open === '_' || open === '__') && /\s/.test(prevChar);
			const invalidUnderscore = open.startsWith('_') && (prevChar === '_' || (afterChar !== '' && /\w/.test(afterChar)));
			const invalidStar = open === '*' && (prevChar === '*' || afterChar === '*');
			if (!invalidSpace && !invalidUnderscore && !invalidStar) {
				return pos;
			}
		}
		pos++;
	}
	return -1;
}

/**
 * Map common inline Markdown transformations by walking source order. Returned practice offsets
 * are UTF-16 for String.slice; feedback offsets count Unicode code points. Unsupported syntax or
 * any disagreement with the canonical extractor result is reported as a failed map.
 */
export function mapInlineProvenance(
	source: string,
	canonical: string,
	sourceOffset: number,
	block: ProvenanceSpan['block'],
	_math: boolean,
): ProvenanceMap {
	const limit = source.replace(/\s\^[\w-]+$/, '').length;
	const tokens: MappedToken[] = [];
	const openDelimiters: string[] = [];
	let cursor = 0;

	const emit = (value: string, start: number, end: number): void => {
		for (const character of value) {
			tokens.push({ kind: 'char', character, sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end });
		}
	};

	while (cursor < limit) {
		const rest = source.slice(cursor, limit);

		if (source[cursor] === '\\' && cursor + 1 < limit && ESCAPABLE.includes(source[cursor + 1] ?? '')) {
			emit(source[cursor + 1] ?? '', cursor, cursor + 2);
			cursor += 2;
			continue;
		}

		if (source[cursor] === '`') {
			const codeMatch = /^`([^`]+)`/.exec(rest);
			if (codeMatch) {
				const code = codeMatch[1] ?? '';
				let i = 0;
				while (i < code.length) {
					if (code[i] === '\\' && i + 1 < code.length && ESCAPABLE.includes(code[i + 1] ?? '')) {
						emit(code[i + 1] ?? '', cursor + 1 + i, cursor + 1 + i + 2);
						i += 2;
					} else {
						const point = String.fromCodePoint(code.codePointAt(i) ?? 0);
						emit(point, cursor + 1 + i, cursor + 1 + i + point.length);
						i += point.length;
					}
				}
				cursor += codeMatch[0].length;
				continue;
			}
		}

		const readonlyLen = matchReadonlyInlineAt(source, cursor, limit, source, 0);
		if (readonlyLen > 0) {
			tokens.push({
				kind: 'excluded',
				sourceStart: sourceOffset + cursor,
				sourceEnd: sourceOffset + cursor + readonlyLen,
			});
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
		for (const [open] of DELIMITER_PAIRS) {
			if (!rest.startsWith(open)) continue;
			if (findClosingEmphasis(source, cursor, limit, open) > cursor + open.length) {
				delimiter = open;
				break;
			}
		}
		if (delimiter) {
			openDelimiters.push(delimiter);
			cursor += delimiter.length;
			continue;
		}

		if (source[cursor] === '<' && /^<\/?[a-zA-Z][^>]*>/.test(rest)) {
			return failedProvenance('HTML inline syntax is unsupported by the source mapper');
		}

		const point = String.fromCodePoint(source.codePointAt(cursor) ?? 0);
		emit(point, cursor, cursor + point.length);
		cursor += point.length;
	}

	// Collapse whitespace and excluded-gap separators to match simplifyInline exactly.
	const collapsed: MappedCharacter[] = [];
	for (let i = 0; i < tokens.length;) {
		const token = tokens[i]!;
		if (token.kind === 'char' && !/\s/u.test(token.character)) {
			collapsed.push({ character: token.character, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd });
			i++;
			continue;
		}
		let end = i + 1;
		while (
			end < tokens.length &&
			(tokens[end]!.kind === 'excluded' || /\s/u.test((tokens[end] as { character?: string }).character ?? ''))
		) {
			end++;
		}
		let firstWs: (MappedToken & { kind: 'char' }) | null = null;
		let lastWs: (MappedToken & { kind: 'char' }) | null = null;
		for (let idx = i; idx < end; idx++) {
			const entry = tokens[idx]!;
			if (entry.kind === 'char') {
				if (!firstWs) {
					firstWs = entry;
					lastWs = entry;
				} else if (lastWs && lastWs.sourceEnd === entry.sourceStart) {
					lastWs = entry;
				}
			}
		}
		if (firstWs && lastWs && collapsed.length > 0 && end < tokens.length) {
			const prevChar = collapsed.at(-1)?.character ?? '';
			const nextToken = tokens[end];
			const nextChar = nextToken?.kind === 'char' ? nextToken.character : '';
			const endsWithExcludedBeforePunct =
				tokens[end - 1]?.kind === 'excluded' && /[,.;:!?)}\]]/.test(nextChar);
			const startsWithExcludedAfterOpen =
				tokens[i]?.kind === 'excluded' && /[([{]/.test(prevChar);
			if (!endsWithExcludedBeforePunct && !startsWithExcludedAfterOpen) {
				collapsed.push({ character: ' ', sourceStart: firstWs.sourceStart, sourceEnd: lastWs.sourceEnd });
			}
		}
		i = end;
	}

	// Normalize each base plus following combining marks as one source contribution.
	const normalized: MappedCharacter[] = [];
	for (let i = 0; i < collapsed.length;) {
		let end = i + 1;
		while (end < collapsed.length && /\p{M}/u.test(collapsed[end]?.character ?? '')) end++;
		const group = collapsed.slice(i, end);
		const value = group.map((entry) => entry.character).join('').normalize('NFC');
		for (const character of value) normalized.push({ character, sourceStart: group[0]?.sourceStart ?? 0, sourceEnd: group[group.length - 1]?.sourceEnd ?? 0 });
		i = end;
	}
	if (normalized.map((entry) => entry.character).join('') !== canonical) return failedProvenance('Inline syntax could not be aligned with canonical practice text');
	const spans: ProvenanceSpan[] = [];
	let practiceOffset = 0;
	let feedbackOffset = 0;
	for (const entry of normalized) {
		const previous = spans[spans.length - 1];
		if (previous && previous.sourceEnd === entry.sourceStart && !previous.synthetic &&
			previous.sourceEnd - previous.sourceStart === previous.practiceEnd - previous.practiceStart &&
			entry.sourceEnd - entry.sourceStart === entry.character.length) {
			previous.practiceEnd += entry.character.length;
			previous.feedbackEnd++;
			previous.sourceEnd = entry.sourceEnd;
		} else spans.push({ practiceStart: practiceOffset, practiceEnd: practiceOffset + entry.character.length, feedbackStart: feedbackOffset, feedbackEnd: feedbackOffset + 1, sourceStart: entry.sourceStart, sourceEnd: entry.sourceEnd, block });
		practiceOffset += entry.character.length;
		feedbackOffset++;
	}
	return { status: 'mapped', spans };
}

/** Validate half-open UTF-16 mapping ranges without trying to infer or search for source text. */
export function isValidProvenance(map: ProvenanceMap, practiceLength: number): boolean {
	if (map.status !== 'mapped' || !Number.isInteger(practiceLength) || practiceLength < 0) return false;
	let previousEnd = 0;
	for (const span of map.spans) {
		if (!validSpan(span, practiceLength) || span.practiceStart < previousEnd) return false;
		previousEnd = span.practiceEnd;
	}
	return true;
}

function validSpan(span: ProvenanceSpan, practiceLength: number): boolean {
	return Number.isInteger(span.practiceStart) && Number.isInteger(span.practiceEnd) &&
		Number.isInteger(span.feedbackStart) && Number.isInteger(span.feedbackEnd) &&
		Number.isInteger(span.sourceStart) && Number.isInteger(span.sourceEnd) &&
		span.practiceStart >= 0 && span.practiceEnd >= span.practiceStart && span.practiceEnd <= practiceLength &&
		span.feedbackStart >= 0 && span.feedbackEnd >= span.feedbackStart &&
		span.sourceStart >= 0 && span.sourceEnd >= span.sourceStart && Number.isInteger(span.block.occurrence) &&
		span.block.occurrence >= 0;
}
