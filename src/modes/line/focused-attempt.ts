import type { Chunk, SessionSummary } from '../../core/types';
import type { SentenceAnchor } from '../../core/sentence-anchors';
import type { LineDocumentChunk } from './session';

export interface FocusedAttemptContent {
	chunks: Chunk[];
	firstChunkIndex: number;
	firstChunkIsPartial: boolean;
}

/** Build ephemeral session content from a sentence through the end of the selected chunks. */
export function focusedAttemptContent(
	chunks: readonly Chunk[],
	document: readonly LineDocumentChunk[],
	anchor: SentenceAnchor,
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

	const focused = chunks.slice(range.chunkIndex).map((chunk, offset) => ({
		...chunk,
		text: offset === 0 ? chunk.text.slice(start) : chunk.text,
	}));
	if (focused.length === 0 || focused[0]?.text === '') return null;
	return { chunks: focused, firstChunkIndex: range.chunkIndex, firstChunkIsPartial: start > 0 };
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
