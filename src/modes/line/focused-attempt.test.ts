import { describe, expect, it } from 'vitest';
import type { Chunk, SessionSummary } from '../../core/types';
import type { ChunkPiece, ExtractedChunk } from '../../core/chunk/chunk';
import type { SentenceAnchor } from '../../core/sentence-anchors';
import type { LineDocumentChunk, LineDocumentLine } from './session';
import { focusedAttemptContent, projectFocusedSummary } from './focused-attempt';

function chunk(text: string, index: number): Chunk {
	return { id: `hash${index}:0`, notePath: 'n.md', headingPath: [], text, wordCount: text.split(/\s+/).length, keyTerms: [], contentHash: `hash${index}`, index };
}

function line(text: string, chunkIndex: number): LineDocumentLine {
	return { id: `${chunkIndex}:0`, chunkIndex, lineIndex: 0, text, status: 'active', typed: '', cursor: 0, charStates: [] };
}

function anchor(text: string, chunkIndex: number, lineText: string, sourceStart: number, lineCharStart = lineText.indexOf(text), lineId = `${chunkIndex}:0`): SentenceAnchor {
	const offset = lineCharStart;
	return {
		id: `n.md:${chunkIndex}:paragraph:${sourceStart}-${sourceStart + text.length}:0`,
		notePath: 'n.md', blockKey: `paragraph-${chunkIndex}`, blockKind: 'paragraph', blockOccurrence: chunkIndex,
		sentenceIndex: 0, text, sourceStart, sourceEnd: sourceStart + text.length,
		ranges: [{ lineId, chunkIndex, lineIndex: 0, segmentKey: `${chunkIndex}:0:0`, lineCharStart: offset, lineCharEnd: offset + text.length, segmentCharStart: offset, segmentCharEnd: offset + text.length }],
	};
}

function summary(chunks: SessionSummary['chunks']): SessionSummary {
	return {
		sessionId: 'attempt', startedAt: '2026-10-22T10:00:00+01:00', endedAt: '2026-10-22T10:01:00+01:00', dayKey: '2026-10-22',
		mode: 'line', level: 1, preset: 'none', activeSeconds: 60, chunks, netWpm: 10, rawWpm: 10, wpmKind: 'live', accuracy: 1, qualifies: true, source: 'note',
	};
}

describe('focused sentence attempts', () => {
	it('starts at the selected sentence in the original chunk', () => {
		const original = chunk('First sentence. Second sentence. Third sentence.', 0);
		const doc: LineDocumentChunk[] = [{ chunk: original, chunkIndex: 0, lines: [line(original.text, 0)] }];
		const content = focusedAttemptContent([original], doc, anchor('Second sentence.', 0, original.text, 16));
		expect(content?.chunks[0]?.text).toBe('Second sentence. Third sentence.');
		expect(content).toMatchObject({ firstChunkIndex: 0, firstChunkIsPartial: true });
	});

	it('rebases piece and provenance offsets when the selected sentence starts after a heading', () => {
		const text = 'Heading\n\nFirst sentence. Second sentence.';
		const sourceStart = 20;
		const block = { occurrence: 1, kind: 'paragraph' as const, sourceStart, sourceEnd: sourceStart + text.length };
		const provenance = {
			status: 'mapped' as const,
			spans: [{
				practiceStart: 0,
				practiceEnd: text.length,
				feedbackStart: 0,
				feedbackEnd: Array.from(text).length,
				sourceStart,
				sourceEnd: sourceStart + text.length,
				block,
			}],
		};
		const original = {
			...chunk(text, 0),
			provenance,
			pieces: [{
				pieceId: 'piece:0:paragraph', partId: 'piece:0:paragraph', extractionOrder: 0,
				splitIndex: 0, splitCount: 1, text, chunkStart: 0, chunkEnd: text.length,
				sourceBlock: block, provenance,
			} satisfies ChunkPiece],
		} satisfies ExtractedChunk;
		const paragraph = 'First sentence. Second sentence.';
		const doc: LineDocumentChunk[] = [{
			chunk: original,
			chunkIndex: 0,
			lines: [
				{ ...line('Heading', 0), lineIndex: 0 },
				{ ...line(paragraph, 0), id: '0:1', lineIndex: 1 },
			],
		}];
		const firstSentence = anchor('First sentence.', 0, paragraph, sourceStart + 'Heading\n\n'.length, 0, '0:1');

		const focused = focusedAttemptContent([original], doc, firstSentence);
		const piece = (focused?.chunks[0] as ExtractedChunk | undefined)?.pieces[0];
		expect(focused?.chunks[0]?.text).toBe(paragraph);
		expect(piece).toMatchObject({ text: paragraph, chunkStart: 0, chunkEnd: paragraph.length });
		expect(piece?.provenance.spans).toEqual([expect.objectContaining({
			practiceStart: 0,
			practiceEnd: paragraph.length,
			sourceStart: sourceStart + 'Heading\n\n'.length,
			sourceEnd: sourceStart + text.length,
		})]);
		expect(original.pieces[0]?.text).toBe(text);
	});

	it('keeps following original chunk occurrences in order when crossing a boundary', () => {
		const first = chunk('One. Two.', 0);
		const second = chunk('Three. Four.', 1);
		const doc: LineDocumentChunk[] = [
			{ chunk: first, chunkIndex: 0, lines: [line(first.text, 0)] },
			{ chunk: second, chunkIndex: 1, lines: [line(second.text, 1)] },
		];
		const content = focusedAttemptContent([first, second], doc, anchor('Two.', 0, first.text, 5));
		expect(content?.chunks.map((item) => item.text)).toEqual(['Two.', 'Three. Four.']);
		expect(content?.chunks.map((item) => item.id)).toEqual([first.id, second.id]);
	});

	it('resolves successive projected jumps to canonical chunk occurrences after reflow', () => {
		const originals = [
			chunk('Opening. Repeated sentence.', 0),
			chunk('Repeated sentence. Chapter two.', 1),
			chunk('Repeated sentence. Chapter three.', 2),
			chunk('Target sentence. Final line.', 3),
		];
		const firstDoc: LineDocumentChunk[] = originals.map((item, index) => ({
			chunk: item,
			chunkIndex: index,
			lines: [line(item.text, index)],
		}));
		const firstProjection = focusedAttemptContent(originals, firstDoc, anchor('Repeated sentence.', 0, originals[0]!.text, 9));
		expect(firstProjection?.firstChunkIndex).toBe(0);
		if (!firstProjection) return;

		const firstReflow: LineDocumentChunk[] = firstProjection.chunks.map((item, index) => ({
			chunk: item,
			chunkIndex: index,
			lines: index === 2
				? [
					{ ...line('Repeated sentence.', index), id: `${index}:0`, lineIndex: 0 },
					{ ...line('Chapter three.', index), id: `${index}:1`, lineIndex: 1 },
				]
				: [line(item.text, index)],
		}));
		const secondJump = focusedAttemptContent(
			originals,
			firstReflow,
			anchor('Repeated sentence.', 2, 'Repeated sentence.', 0, 0, '2:0'),
			firstProjection,
		);
		expect(secondJump?.firstChunkIndex).toBe(2);
		expect(secondJump?.chunks[0]?.text).toBe('Repeated sentence. Chapter three.');
		if (!secondJump) return;

		const secondReflow: LineDocumentChunk[] = secondJump.chunks.map((item, index) => ({
			chunk: item,
			chunkIndex: index,
			lines: index === 1
				? [
					{ ...line('Target sentence.', index), id: `${index}:0`, lineIndex: 0 },
					{ ...line('Final line.', index), id: `${index}:1`, lineIndex: 1 },
				]
				: [line(item.text, index)],
		}));
		const thirdJump = focusedAttemptContent(
			originals,
			secondReflow,
			anchor('Target sentence.', 1, 'Target sentence.', 0, 0, '1:0'),
			secondJump,
		);
		expect(thirdJump?.firstChunkIndex).toBe(3);
		expect(thirdJump?.chunks[0]?.text).toBe('Target sentence. Final line.');
	});

	it('omits earlier selected chunks so skipped content stays pending without result credit', () => {
		const earlier = chunk('Skipped prior text.', 0);
		const selected = chunk('Begin. Continue.', 1);
		const later = chunk('Later content.', 2);
		const doc: LineDocumentChunk[] = [
			{ chunk: earlier, chunkIndex: 0, lines: [line(earlier.text, 0)] },
			{ chunk: selected, chunkIndex: 1, lines: [line(selected.text, 1)] },
			{ chunk: later, chunkIndex: 2, lines: [line(later.text, 2)] },
		];
		const content = focusedAttemptContent([earlier, selected, later], doc, anchor('Begin.', 1, selected.text, 0));
		expect(content?.chunks.map((item) => item.id)).toEqual([selected.id, later.id]);
		expect(content?.firstChunkIndex).toBe(1);
	});

	it('distinguishes repeated sentence occurrences by their anchor ranges', () => {
		const original = chunk('Same sentence. Same sentence.', 0);
		const doc: LineDocumentChunk[] = [{ chunk: original, chunkIndex: 0, lines: [line(original.text, 0)] }];
		const first = focusedAttemptContent([original], doc, anchor('Same sentence.', 0, original.text, 0));
		const second = focusedAttemptContent([original], doc, anchor('Same sentence.', 0, original.text, 15, 15));
		expect(first?.chunks[0]?.text).toBe(original.text);
		expect(second?.chunks[0]?.text).toBe('Same sentence.');
	});

	it('marks a partial original chunk incomplete while retaining full later chunk credit and counts', () => {
		const result = summary([
			{ chunkId: 'hash0:0', notePath: 'n.md', contentHash: 'hash0', wordsTyped: 2, accuracy: 1, errors: 0, recallScore: 0.9, completed: true },
			{ chunkId: 'hash1:0', notePath: 'n.md', contentHash: 'hash1', wordsTyped: 4, accuracy: 1, errors: 0, recallScore: 0.95, completed: true },
		]);
		const projected = projectFocusedSummary(result, { chunks: [], firstChunkIndex: 3, firstChunkIsPartial: true, startOffset: 1 });
		expect(projected.chunks.map((item) => item.completed)).toEqual([false, true]);
		expect(projected.chunks.map((item) => item.wordsTyped)).toEqual([2, 4]);
		expect(projected.chunks.reduce((count, item) => count + item.wordsTyped, 0)).toBe(6);
		expect(projected.chunks[0]?.recallScore).toBeNull();
	});

	it('leaves wholly covered original chunk completion rules unchanged', () => {
		const result = summary([{ chunkId: 'hash1:0', notePath: 'n.md', contentHash: 'hash1', wordsTyped: 4, accuracy: 1, errors: 0, recallScore: null, completed: true }]);
		expect(projectFocusedSummary(result, { chunks: [], firstChunkIndex: 1, firstChunkIsPartial: false, startOffset: 0 })).toBe(result);
	});
});
