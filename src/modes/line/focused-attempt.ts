import type { Chunk, SessionSummary } from '../../core/types';
import type { ChunkPiece, ExtractedChunk } from '../../core/chunk/chunk';
import type { ProvenanceMap, ProvenanceSpan } from '../../core/types';
import type { SentenceAnchor } from '../../core/sentence-anchors';
import type { LineDocumentChunk } from './session';

export interface FocusedAttemptContent {
	chunks: Chunk[];
	firstChunkIndex: number;
	firstChunkIsPartial: boolean;
	startOffset: number;
}

function sliceProvenance(map: ProvenanceMap, start: number, end: number, text: string): ProvenanceMap {
	if (map.status !== 'mapped') return map;
	const spans: ProvenanceSpan[] = [];
	for (const span of map.spans) {
		const practiceStart = Math.max(start, span.practiceStart);
		const practiceEnd = Math.min(end, span.practiceEnd);
		if (practiceEnd <= practiceStart) continue;
		const clipped = practiceStart !== span.practiceStart || practiceEnd !== span.practiceEnd;
		const practiceWidth = span.practiceEnd - span.practiceStart;
		const sourceWidth = span.sourceEnd - span.sourceStart;
		if (clipped && !span.synthetic && practiceWidth !== sourceWidth) {
			return { status: 'failed', spans: [], failure: 'Focused sentence cuts an unmappable source span' };
		}
		const feedbackStart = span.feedbackStart + Array.from(text.slice(span.practiceStart, practiceStart)).length;
		const feedbackEnd = span.feedbackEnd - Array.from(text.slice(practiceEnd, span.practiceEnd)).length;
		spans.push({
			...span,
			practiceStart: practiceStart - start,
			practiceEnd: practiceEnd - start,
			feedbackStart,
			feedbackEnd,
			sourceStart: span.synthetic ? span.sourceStart : span.sourceStart + (practiceStart - span.practiceStart),
			sourceEnd: span.synthetic ? span.sourceEnd : span.sourceEnd - (span.practiceEnd - practiceEnd),
		});
	}
	return { status: 'mapped', spans };
}

function sliceChunk(chunk: Chunk, start: number): Chunk {
	const text = chunk.text.slice(start);
	const sliced: Chunk = {
		...chunk,
		text,
		...(chunk.provenance ? { provenance: sliceProvenance(chunk.provenance, start, chunk.text.length, chunk.text) } : {}),
	};
	const extracted = chunk as Partial<ExtractedChunk>;
	if (Array.isArray(extracted.pieces)) {
		const pieces: ChunkPiece[] = [];
		for (const piece of extracted.pieces) {
			const chunkStart = Math.max(start, piece.chunkStart);
			const chunkEnd = Math.min(chunk.text.length, piece.chunkEnd);
			if (chunkEnd <= chunkStart) continue;
			const pieceStart = chunkStart - piece.chunkStart;
			const pieceEnd = chunkEnd - piece.chunkStart;
			pieces.push({
				...piece,
				text: piece.text.slice(pieceStart, pieceEnd),
				chunkStart: chunkStart - start,
				chunkEnd: chunkEnd - start,
				provenance: sliceProvenance(piece.provenance, pieceStart, pieceEnd, piece.text),
			});
		}
		(sliced as ExtractedChunk).pieces = pieces;
	}
	return sliced;
}

/** Build ephemeral session content from a sentence through the end of the selected chunks. */
export function focusedAttemptContent(
	chunks: readonly Chunk[],
	document: readonly LineDocumentChunk[],
	anchor: Pick<SentenceAnchor, 'ranges'>,
): FocusedAttemptContent | null {
	const range = anchor.ranges[0];
	if (!range) return null;
	const docChunk = document.find((item) => item.chunkIndex === range.chunkIndex);
	const sourceChunk = chunks[range.chunkIndex];
	const line = docChunk?.lines.find((item) => item.id === range.lineId);
	if (!docChunk || !sourceChunk || !line) return null;

	let cursor = 0;
	let lineStart = -1;
	for (let index = 0; index <= line.lineIndex; index++) {
		const current = docChunk.lines[index];
		if (!current) return null;
		const found = sourceChunk.text.indexOf(current.text, cursor);
		if (found < 0) return null;
		if (current.id === line.id) lineStart = found;
		cursor = found + current.text.length;
	}
	if (lineStart < 0) return null;

	const codePointOffset = range.lineCharStart;
	const utf16Offset = Array.from(line.text).slice(0, codePointOffset).join('').length;
	const start = lineStart + utf16Offset;
	if (start < 0 || start >= sourceChunk.text.length) return null;

	const focused = chunks.slice(range.chunkIndex).map((chunk, offset) => offset === 0 ? sliceChunk(chunk, start) : chunk);
	if (focused.length === 0 || focused[0]?.text === '') return null;
	return { chunks: focused, firstChunkIndex: range.chunkIndex, firstChunkIsPartial: start > 0, startOffset: start };
}

/** Keep in-memory focused results tied to their original chunk occurrences and credit rules. */
export function projectFocusedSummary(summary: SessionSummary, content: FocusedAttemptContent): SessionSummary {
	if (!content.firstChunkIsPartial || summary.chunks.length === 0) return summary;
	const [first, ...rest] = summary.chunks;
	if (!first) return summary;
	return {
		...summary,
		chunks: [
			{ ...first, completed: false, recallScore: null },
			...rest,
		],
	};
}
