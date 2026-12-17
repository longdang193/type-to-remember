import type { ProvenanceMap, ProvenanceSpan } from './types';
import { simplifyInline } from './extract/inline';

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
	math: boolean,
): ProvenanceMap {
	const chars: MappedCharacter[] = [];
	let cursor = 0;
	let openDelimiter: string | null = null;
	const emit = (value: string, start: number, end: number): void => {
		for (const character of value) chars.push({ character, sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end });
	};
	const delimiterPairs: Array<[string, string]> = [['***', '***'], ['**', '**'], ['*', '*'], ['__', '__'], ['_', '_'], ['~~', '~~'], ['==', '==']];
	while (cursor < source.length) {
		const rest = source.slice(cursor);
		const link = /^\[([^\]]*)\]\(([^)]*)\)/.exec(rest);
		if (link) {
			const label = link[1] ?? '';
			const start = cursor + 1;
			const labelMap = mapInlineProvenance(label, simplifyInline(label, { math }), sourceOffset + start, block, math);
			if (labelMap.status !== 'mapped') return labelMap;
			for (const span of labelMap.spans) {
				const value = labelMapText(label, math).slice(span.practiceStart, span.practiceEnd);
				emit(value, span.sourceStart - sourceOffset, span.sourceEnd - sourceOffset);
			}
			cursor += link[0].length;
			continue;
		}
		const auto = /^<(https?:\/\/[^>\s]+)>/.exec(rest);
		if (auto) { emit(auto[1] ?? '', cursor + 1, cursor + (auto[1] ?? '').length + 1); cursor += auto[0].length; continue; }
		const mathMatch = /^\${1,2}(?=\S)([^$\n]*?\S)\${1,2}(?!\d)/.exec(rest);
		if (mathMatch) {
			const inside = mathMatch[1] ?? '';
			if (math) emit(inside, cursor + (mathMatch[0].length - inside.length) / 2, cursor + (mathMatch[0].length + inside.length) / 2);
			cursor += mathMatch[0].length;
			continue;
		}
		if (source[cursor] === '\\' && cursor + 1 < source.length) { emit(source[cursor + 1] ?? '', cursor, cursor + 2); cursor += 2; continue; }
		if (openDelimiter && rest.startsWith(openDelimiter)) { cursor += openDelimiter.length; openDelimiter = null; continue; }
		let delimiter: string | null = null;
		for (const [open, close] of delimiterPairs) {
			if (!rest.startsWith(open)) continue;
			const closeAt = source.indexOf(close, cursor + open.length);
			if (closeAt > cursor + open.length) { delimiter = open; break; }
		}
		if (delimiter) { openDelimiter = delimiter; cursor += delimiter.length; continue; }
		if (source[cursor] === '<' && /^<\/?[a-zA-Z][^>]*>/.test(rest)) return failedProvenance('HTML inline syntax is unsupported by the source mapper');
		const point = String.fromCodePoint(source.codePointAt(cursor) ?? 0);
		emit(point, cursor, cursor + point.length);
		cursor += point.length;
	}

	// Collapse source whitespace to the exact single space produced by simplifyInline.
	const collapsed: MappedCharacter[] = [];
	for (let i = 0; i < chars.length;) {
		if (!/\s/u.test(chars[i]?.character ?? '')) { collapsed.push(chars[i] as MappedCharacter); i++; continue; }
		let end = i + 1;
		while (end < chars.length && /\s/u.test(chars[end]?.character ?? '')) end++;
		if (collapsed.length > 0 && end < chars.length) {
			const first = chars[i] as MappedCharacter;
			let last = first;
			for (let sourceIndex = i + 1; sourceIndex < end; sourceIndex++) {
				const next = chars[sourceIndex] as MappedCharacter;
				if (last.sourceEnd !== next.sourceStart) break;
				last = next;
			}
			collapsed.push({ character: ' ', sourceStart: first.sourceStart, sourceEnd: last.sourceEnd });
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

function labelMapText(text: string, math: boolean): string { return simplifyInline(text, { math }); }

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
