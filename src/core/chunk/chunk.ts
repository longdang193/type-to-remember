import { DEFAULT_CHUNK_LIMITS, MIN_NOTE_WORDS } from '../defaults';
import { makePieceId } from '../extract/pieces';
import type { CoarseSourceBlock, ExtractedPiece, ExtractedSection } from '../extract/pieces';
import { failedProvenance, isValidProvenance } from '../provenance';
import { countWords } from '../text';
import type { Chunk, ChunkLimits, ProvenanceMap, ProvenanceSpan, Section } from '../types';
import { contentHashOf } from './hash';

/** One piece belonging to a final chunk, preserving extraction order and coarse ownership. */
export interface ChunkPiece {
	pieceId: string;
	partId: string;
	extractionOrder: number;
	splitIndex: number;
	splitCount: number;
	isHeading?: boolean;
	text: string;
	/** Half-open UTF-16 offsets inside the owning `Chunk.text`. */
	chunkStart: number;
	chunkEnd: number;
	/** Canonical practice-text prefix before a focused sentence when exact source mapping is unavailable. */
	focusedPrefixText?: string;
	sourceBlock?: CoarseSourceBlock;
	provenance: ProvenanceMap;
}

/** Chunk extended with ordered practice pieces emitted before splitting and chunk merging. */
export interface ExtractedChunk extends Chunk {
	pieces: ChunkPiece[];
}

export type { CoarseSourceBlock, ExtractedPiece, ExtractedSection };

/** One paragraph (or part of one) waiting to be packed into a chunk. */
interface Piece {
	headingPath: string[];
	/** Heading typed before this piece; set only on the first piece of a section. */
	heading: string | null;
	headingProvenance?: ProvenanceMap;
	headingPiece?: ExtractedPiece;
	startsSection: boolean;
	pieceId: string;
	partId: string;
	extractionOrder: number;
	splitIndex: number;
	splitCount: number;
	text: string;
	words: number;
	sourceBlock?: CoarseSourceBlock;
	provenance: ProvenanceMap;
}

interface Draft {
	headingPath: string[];
	text: string;
	words: number;
	provenance: ProvenanceMap;
	pieces: ChunkPiece[];
}

interface TextRange {
	origStart: number;
	origEnd: number;
}

interface SplitPart {
	text: string;
	ranges: TextRange[];
}

function appendProvenance(
	left: ProvenanceMap,
	right: ProvenanceMap,
	leftLength: number,
	leftFeedbackLength: number,
	joiner: string,
): ProvenanceMap {
	if (left.status !== 'mapped' || right.status !== 'mapped') {
		return failedProvenance(left.failure ?? right.failure ?? 'A source span is unavailable');
	}
	const spans: ProvenanceSpan[] = [...left.spans];
	const anchor = spans.at(-1);
	if (joiner !== '' && anchor) {
		spans.push({
			practiceStart: leftLength,
			practiceEnd: leftLength + joiner.length,
			feedbackStart: leftFeedbackLength,
			feedbackEnd: leftFeedbackLength + Array.from(joiner).length,
			sourceStart: anchor.sourceEnd,
			sourceEnd: anchor.sourceEnd,
			block: anchor.block,
			synthetic: true,
		});
	}
	spans.push(...right.spans.map((span) => ({
		...span,
		practiceStart: span.practiceStart + leftLength + joiner.length,
		practiceEnd: span.practiceEnd + leftLength + joiner.length,
		feedbackStart: span.feedbackStart + leftFeedbackLength + Array.from(joiner).length,
		feedbackEnd: span.feedbackEnd + leftFeedbackLength + Array.from(joiner).length,
	})));
	return { status: 'mapped', spans };
}

/** Split text into sentences with exact UTF-16 ranges, keeping closing punctuation and quotes attached. */
function splitSentencesWithRanges(text: string): Array<{ text: string; origStart: number; origEnd: number }> {
	const matches = [...text.matchAll(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g)];
	const out: Array<{ text: string; origStart: number; origEnd: number }> = [];
	for (const match of matches) {
		const rawStart = match.index ?? 0;
		const rawEnd = rawStart + match[0].length;
		let s = rawStart;
		let e = rawEnd;
		while (s < e && /\s/.test(text[s] ?? '')) s++;
		while (e > s && /\s/.test(text[e - 1] ?? '')) e--;
		if (s < e) out.push({ text: text.slice(s, e), origStart: s, origEnd: e });
	}
	return out.length > 0 ? out : [{ text, origStart: 0, origEnd: text.length }];
}

function sliceWordsWithRanges(text: string, origOffset: number, size: number): SplitPart[] {
	const tokens = [...text.matchAll(/\S+/g)].map((m) => {
		const start = origOffset + (m.index ?? 0);
		return { text: m[0], origStart: start, origEnd: start + m[0].length };
	});
	const out: SplitPart[] = [];
	for (let i = 0; i < tokens.length; i += size) {
		const group = tokens.slice(i, i + size);
		out.push({
			text: group.map((g) => g.text).join(' '),
			ranges: group.map((g) => ({ origStart: g.origStart, origEnd: g.origEnd })),
		});
	}
	return out;
}

function coalesceRanges(paragraph: string, ranges: readonly TextRange[]): TextRange[] {
	const out: TextRange[] = [];
	for (const range of ranges) {
		const prev = out.at(-1);
		if (prev && prev.origEnd + 1 === range.origStart && paragraph[prev.origEnd] === ' ') {
			prev.origEnd = range.origEnd;
		} else {
			out.push({ origStart: range.origStart, origEnd: range.origEnd });
		}
	}
	return out;
}

function splitLongParagraphWithRanges(text: string, limits: ChunkLimits): SplitPart[] {
	if (countWords(text) <= limits.targetMaxWords) {
		return [{ text, ranges: [{ origStart: 0, origEnd: text.length }] }];
	}
	const parts: SplitPart[] = [];
	let group: Array<{ text: string; origStart: number; origEnd: number }> = [];
	let groupWords = 0;
	const flush = (): void => {
		if (group.length > 0) {
			parts.push({
				text: group.map((g) => g.text).join(' '),
				ranges: coalesceRanges(text, group.map((g) => ({ origStart: g.origStart, origEnd: g.origEnd }))),
			});
		}
		group = [];
		groupWords = 0;
	};
	for (const sentence of splitSentencesWithRanges(text)) {
		const words = countWords(sentence.text);
		if (words > limits.hardCapWords) {
			flush();
			parts.push(...sliceWordsWithRanges(sentence.text, sentence.origStart, limits.targetMaxWords));
			continue;
		}
		if (groupWords + words > limits.targetMaxWords) flush();
		group.push(sentence);
		groupWords += words;
	}
	flush();
	return parts.map((part) => ({ ...part, ranges: coalesceRanges(text, part.ranges) }));
}

function splitExactCode(text: string, limits: ChunkLimits): string[] {
	if (countWords(text) <= limits.targetMaxWords) return [text];
	const lines = text.split('\n');
	const parts: string[] = [];
	let group: string[] = [];
	let groupWords = 0;
	const flush = (): void => {
		if (group.length > 0) parts.push(group.join('\n'));
		group = [];
		groupWords = 0;
	};
	for (const line of lines) {
		const words = countWords(line);
		if (group.length > 0 && groupWords + words > limits.targetMaxWords) {
			flush();
		}
		group.push(line);
		groupWords += words;
	}
	flush();
	return parts.length > 0 ? parts : [text];
}

/** Break a paragraph longer than the target into sentence groups; a single over-long sentence is cut by words. */
export function splitLongParagraph(text: string, limits: ChunkLimits): string[] {
	return splitLongParagraphWithRanges(text, limits).map((part) => part.text);
}

function isMidSurrogate(text: string, pos: number): boolean {
	if (pos <= 0 || pos >= text.length) return false;
	const prev = text.charCodeAt(pos - 1);
	const curr = text.charCodeAt(pos);
	return prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff;
}

function rebaseProvenance(
	sourceMap: ProvenanceMap,
	paragraph: string,
	ranges: readonly TextRange[],
	partText: string,
): ProvenanceMap {
	if (sourceMap.status !== 'mapped' || !isValidProvenance(sourceMap, paragraph.length)) {
		return failedProvenance(sourceMap.failure ?? 'Source provenance is unavailable');
	}
	const spans: ProvenanceSpan[] = [];
	let partUtf16 = 0;
	let partCp = 0;

	for (let rIndex = 0; rIndex < ranges.length; rIndex++) {
		const range = ranges[rIndex];
		if (!range) continue;
		if (rIndex > 0) {
			const anchor = spans.at(-1) ?? sourceMap.spans.find((s) => s.practiceEnd <= range.origStart) ?? sourceMap.spans[0];
			if (!anchor) return failedProvenance('Split joiner could not be anchored');
			spans.push({
				practiceStart: partUtf16,
				practiceEnd: partUtf16 + 1,
				feedbackStart: partCp,
				feedbackEnd: partCp + 1,
				sourceStart: anchor.sourceEnd,
				sourceEnd: anchor.sourceEnd,
				block: anchor.block,
				synthetic: true,
			});
			partUtf16 += 1;
			partCp += 1;
		}
		if (isMidSurrogate(paragraph, range.origStart) || isMidSurrogate(paragraph, range.origEnd)) {
			return failedProvenance('Split boundary intersects a surrogate pair');
		}
		const sliceExpected = paragraph.slice(range.origStart, range.origEnd);
		if (!partText.startsWith(sliceExpected, partUtf16)) {
			return failedProvenance('Split slice mismatch during provenance rebasing');
		}

		let covered = range.origStart;
		for (const span of sourceMap.spans) {
			if (span.practiceEnd <= range.origStart || span.practiceStart >= range.origEnd) continue;
			const clipStart = Math.max(span.practiceStart, range.origStart);
			const clipEnd = Math.min(span.practiceEnd, range.origEnd);
			if (clipEnd <= clipStart || clipStart !== covered) {
				return failedProvenance('Source mapping has a coverage gap across split boundary');
			}
			covered = clipEnd;

			let sourceStart = span.sourceStart;
			let sourceEnd = span.sourceEnd;
			const isPartial = clipStart > span.practiceStart || clipEnd < span.practiceEnd;
			if (isPartial) {
				if (span.synthetic) {
					sourceStart = span.sourceStart;
					sourceEnd = span.sourceEnd;
				} else if (span.sourceEnd - span.sourceStart === span.practiceEnd - span.practiceStart) {
					sourceStart = span.sourceStart + (clipStart - span.practiceStart);
					sourceEnd = span.sourceStart + (clipEnd - span.practiceStart);
				} else {
					return failedProvenance('Split boundary intersects a non-1:1 source span');
				}
			}

			const sub = paragraph.slice(clipStart, clipEnd);
			const subCp = Array.from(sub).length;
			const prefixCp = Array.from(paragraph.slice(range.origStart, clipStart)).length;
			const newPracticeStart = partUtf16 + (clipStart - range.origStart);
			const newPracticeEnd = partUtf16 + (clipEnd - range.origStart);
			const newFeedbackStart = partCp + prefixCp;
			const newFeedbackEnd = newFeedbackStart + subCp;

			spans.push({
				practiceStart: newPracticeStart,
				practiceEnd: newPracticeEnd,
				feedbackStart: newFeedbackStart,
				feedbackEnd: newFeedbackEnd,
				sourceStart,
				sourceEnd,
				block: span.block,
				...(span.synthetic ? { synthetic: true } : {}),
			});
		}
		if (covered !== range.origEnd) {
			return failedProvenance('Split slice was not fully covered by source provenance');
		}
		partUtf16 += sliceExpected.length;
		partCp += Array.from(sliceExpected).length;
	}

	const rebased: ProvenanceMap = { status: 'mapped', spans };
	if (!isValidProvenance(rebased, partText.length)) {
		return failedProvenance('Rebased provenance failed validation');
	}
	return rebased;
}

function inferSourceBlock(provenance: ProvenanceMap | undefined): CoarseSourceBlock | undefined {
	if (!provenance || provenance.status !== 'mapped') return undefined;
	const nonSynthetic = provenance.spans.filter((s) => !s.synthetic);
	const first = nonSynthetic[0];
	if (!first) return undefined;
	let sourceStart = first.sourceStart;
	let sourceEnd = first.sourceEnd;
	for (const span of nonSynthetic) {
		if (span.sourceStart < sourceStart) sourceStart = span.sourceStart;
		if (span.sourceEnd > sourceEnd) sourceEnd = span.sourceEnd;
	}
	return {
		occurrence: first.block.occurrence,
		kind: first.block.kind,
		sourceStart,
		sourceEnd,
	};
}

function hasExtractedPieces(section: Section): section is ExtractedSection {
	return Array.isArray((section as Partial<ExtractedSection>).pieces);
}

function toPieces(sections: readonly Section[], limits: ChunkLimits): Piece[] {
	const pieces: Piece[] = [];
	let nextFallbackOrder = 0;

	const allocFallbackOrder = (): number => nextFallbackOrder++;

	for (const section of sections) {
		const extracted = hasExtractedPieces(section) ? section : null;
		if (extracted) {
			if (extracted.headingPiece && extracted.headingPiece.extractionOrder >= nextFallbackOrder) {
				nextFallbackOrder = extracted.headingPiece.extractionOrder + 1;
			}
			for (const ep of extracted.pieces) {
				if (ep.extractionOrder >= nextFallbackOrder) nextFallbackOrder = ep.extractionOrder + 1;
			}
		}

		let first = true;
		let synthHeadingPiece: ExtractedPiece | undefined;
		if (section.heading !== null && section.heading !== '') {
			if (extracted?.headingPiece) {
				synthHeadingPiece = extracted.headingPiece;
			} else {
				const hOrder = allocFallbackOrder();
				const hProv = section.headingProvenance ?? failedProvenance('Typed heading source is not mapped');
				const hBlock = inferSourceBlock(hProv);
				synthHeadingPiece = {
					pieceId: makePieceId(hOrder, hBlock ? 'heading' : 'fallback', hBlock?.sourceStart, hBlock?.sourceEnd),
					extractionOrder: hOrder,
					text: section.heading,
					sourceBlock: hBlock,
					provenance: hProv,
				};
			}
		}

		for (let paragraphIndex = 0; paragraphIndex < section.paragraphs.length; paragraphIndex++) {
			const paragraph = section.paragraphs[paragraphIndex] ?? '';
			const extractedPiece = extracted?.pieces[paragraphIndex];
			const sourceMap = extractedPiece?.provenance ?? section.provenance?.[paragraphIndex];
			const sourceBlock = extracted
				? extractedPiece?.sourceBlock
				: inferSourceBlock(sourceMap);
			const baseOrder = extractedPiece?.extractionOrder ?? allocFallbackOrder();
			const basePieceId = extractedPiece?.pieceId
				?? makePieceId(baseOrder, sourceBlock ? sourceBlock.kind : 'fallback', sourceBlock?.sourceStart, sourceBlock?.sourceEnd);

			const isExactCode = sourceBlock?.kind === 'code' && sourceBlock.codeMode === 'exact';
			if (isExactCode) {
				const parts = splitExactCode(paragraph, limits);
				for (let splitIndex = 0; splitIndex < parts.length; splitIndex++) {
					const part = parts[splitIndex] ?? '';
					const partId = parts.length === 1 ? basePieceId : `${basePieceId}:part:${splitIndex}`;
					const provenance = sourceMap ?? failedProvenance('Exact code uses literal layout without inline provenance');
					pieces.push({
						headingPath: section.headingPath,
						heading: first ? section.heading : null,
						headingProvenance: first ? section.headingProvenance : undefined,
						headingPiece: first ? synthHeadingPiece : undefined,
						startsSection: first,
						pieceId: basePieceId,
						partId,
						extractionOrder: baseOrder,
						splitIndex,
						splitCount: parts.length,
						text: part,
						words: countWords(part),
						sourceBlock,
						provenance,
					});
					first = false;
				}
				continue;
			}

			const parts = splitLongParagraphWithRanges(paragraph, limits);
			for (let splitIndex = 0; splitIndex < parts.length; splitIndex++) {
				const part = parts[splitIndex];
				if (!part) continue;
				const provenance = parts.length === 1 && part.text === paragraph
					? (sourceMap?.status === 'mapped' && isValidProvenance(sourceMap, part.text.length)
						? sourceMap
						: failedProvenance(sourceMap?.failure ?? 'Paragraph extraction did not retain precise source spans'))
					: (sourceMap
						? rebaseProvenance(sourceMap, paragraph, part.ranges, part.text)
						: failedProvenance('Paragraph splitting did not have source spans to rebase'));

				const partId = parts.length === 1 ? basePieceId : `${basePieceId}:part:${splitIndex}`;
				pieces.push({
					headingPath: section.headingPath,
					heading: first ? section.heading : null,
					headingProvenance: first ? section.headingProvenance : undefined,
					headingPiece: first ? synthHeadingPiece : undefined,
					startsSection: first,
					pieceId: basePieceId,
					partId,
					extractionOrder: baseOrder,
					splitIndex,
					splitCount: parts.length,
					text: part.text,
					words: countWords(part.text),
					sourceBlock,
					provenance,
				});
				first = false;
			}
		}
	}
	return pieces;
}

function appendPiece(draft: Draft | null, piece: Piece): Draft {
	const heading = piece.heading !== null && piece.heading !== '' ? piece.heading : '';
	const withHeading = heading === ''
		? piece.provenance
		: piece.headingProvenance
		? appendProvenance(piece.headingProvenance, piece.provenance, heading.length, Array.from(heading).length, '\n')
		: failedProvenance('Typed heading source is not mapped');

	const buildPieceEntries = (baseOffset: number): ChunkPiece[] => {
		const out: ChunkPiece[] = [];
		let bodyOffset = baseOffset;
		if (heading !== '') {
			const hp = piece.headingPiece;
			out.push({
				pieceId: hp?.pieceId ?? `${piece.pieceId}:heading`,
				partId: hp?.pieceId ?? `${piece.pieceId}:heading`,
				extractionOrder: hp?.extractionOrder ?? piece.extractionOrder,
				splitIndex: 0,
				splitCount: 1,
				isHeading: true,
				text: heading,
				chunkStart: baseOffset,
				chunkEnd: baseOffset + heading.length,
				sourceBlock: hp?.sourceBlock,
				provenance: hp?.provenance ?? piece.headingProvenance ?? failedProvenance('Typed heading source is not mapped'),
			});
			bodyOffset += heading.length + 1;
		}
		out.push({
			pieceId: piece.pieceId,
			partId: piece.partId,
			extractionOrder: piece.extractionOrder,
			splitIndex: piece.splitIndex,
			splitCount: piece.splitCount,
			text: piece.text,
			chunkStart: bodyOffset,
			chunkEnd: bodyOffset + piece.text.length,
			sourceBlock: piece.sourceBlock,
			provenance: piece.provenance,
		});
		return out;
	};

	if (!draft) {
		return {
			headingPath: piece.headingPath,
			text: heading === '' ? piece.text : `${heading}\n${piece.text}`,
			words: piece.words,
			provenance: withHeading,
			pieces: buildPieceEntries(0),
		};
	}

	const draftEndsExactCode = draft.pieces.at(-1)?.sourceBlock?.codeMode === 'exact';
	const pieceIsExactCode = piece.sourceBlock?.codeMode === 'exact';
	const joiner = heading !== '' || draftEndsExactCode || pieceIsExactCode ? '\n' : ' ';
	const provenance = appendProvenance(draft.provenance, withHeading, draft.text.length, Array.from(draft.text).length, joiner);
	const baseOffset = draft.text.length + joiner.length;
	return {
		...draft,
		text: `${draft.text}${joiner}${heading}${heading === '' ? '' : '\n'}${piece.text}`,
		words: draft.words + piece.words,
		provenance,
		pieces: [...draft.pieces, ...buildPieceEntries(baseOffset)],
	};
}

/**
 * Pack sections into chunks of about 30 to 80 words (hard cap 120). A chunk does not cross a
 * heading unless it is still under the minimum. Ids are content hash plus a duplicate ordinal.
 */
export function chunkSections(
	sections: readonly Section[],
	notePath: string,
	limits: ChunkLimits = DEFAULT_CHUNK_LIMITS,
): ExtractedChunk[] {
	const drafts: Draft[] = [];
	let current: Draft | null = null;

	for (const piece of toPieces(sections, limits)) {
		if (current) {
			const combined = current.words + piece.words;
			const crossesHeading = piece.startsSection;
			const flushNow =
				(crossesHeading && current.words >= limits.minWords) ||
				(combined > limits.targetMaxWords && (current.words >= limits.minWords || combined > limits.hardCapWords));
			if (flushNow) {
				drafts.push(current);
				current = null;
			}
		}
		current = appendPiece(current, piece);
	}
	if (current) drafts.push(current);

	// A short tail joins the previous chunk when the hard cap allows.
	const last = drafts[drafts.length - 1];
	const before = drafts[drafts.length - 2];
	if (last && before && last.words < limits.minWords && before.words + last.words <= limits.hardCapWords) {
		const shift = before.text.length + 1;
		const shiftedPieces = last.pieces.map((p) => ({
			...p,
			chunkStart: p.chunkStart + shift,
			chunkEnd: p.chunkEnd + shift,
		}));
		drafts.splice(drafts.length - 2, 2, {
			headingPath: before.headingPath,
			text: `${before.text}\n${last.text}`,
			words: before.words + last.words,
			provenance: appendProvenance(before.provenance, last.provenance, before.text.length, Array.from(before.text).length, '\n'),
			pieces: [...before.pieces, ...shiftedPieces],
		});
	}

	const seen = new Map<string, number>();
	return drafts.map((draft, index) => {
		const contentHash = contentHashOf(draft.text);
		const ordinal = seen.get(contentHash) ?? 0;
		seen.set(contentHash, ordinal + 1);
		return {
			id: `${contentHash}:${ordinal}`,
			notePath,
			headingPath: draft.headingPath,
			text: draft.text,
			wordCount: draft.words,
			keyTerms: [],
			contentHash,
			index,
			provenance: draft.provenance,
			pieces: draft.pieces,
		};
	});
}

/** Total body words across chunks. */
export function totalWords(chunks: Chunk[]): number {
	return chunks.reduce((sum, chunk) => sum + chunk.wordCount, 0);
}

/** A note is practisable when it has enough typeable words. */
export function isPractisable(chunks: Chunk[], minWords: number = MIN_NOTE_WORDS): boolean {
	return totalWords(chunks) >= minWords;
}

function isValidChunkPiece(piece: Partial<ChunkPiece>, chunkText: string, minStart: number): piece is ChunkPiece {
	return (
		typeof piece.pieceId === 'string' &&
		piece.pieceId !== '' &&
		typeof piece.text === 'string' &&
		Number.isInteger(piece.chunkStart) &&
		Number.isInteger(piece.chunkEnd) &&
		(piece.chunkStart as number) >= minStart &&
		(piece.chunkEnd as number) >= (piece.chunkStart as number) &&
		(piece.chunkEnd as number) <= chunkText.length &&
		chunkText.slice(piece.chunkStart, piece.chunkEnd) === piece.text
	);
}

function isSpacesOnly(text: string): boolean {
	if (text === '') return false;
	for (let i = 0; i < text.length; i++) {
		if (text[i] !== ' ') return false;
	}
	return true;
}

/**
 * Return UTF-16 offsets inside `chunk.text` that are synthetic structural join spaces
 * inserted between distinct eligible source blocks or list items. Never marks spaces
 * inside a block, between split parts of the same block, or inside exact code.
 */
export function syntheticStructuralJoinOffsets(chunk: Chunk): ReadonlySet<number> {
	const offsets = new Set<number>();
	const maybeExtracted = chunk as Partial<ExtractedChunk>;
	const rawPieces = Array.isArray(maybeExtracted.pieces) ? maybeExtracted.pieces : null;

	if (rawPieces && rawPieces.length > 0) {
		let prevEnd = 0;
		const validPieces: ChunkPiece[] = [];
		let allValid = true;
		for (const piece of rawPieces) {
			if (!isValidChunkPiece(piece, chunk.text, prevEnd)) {
				allValid = false;
				break;
			}
			validPieces.push(piece);
			prevEnd = piece.chunkEnd;
		}
		if (allValid) {
			for (let i = 0; i + 1 < validPieces.length; i++) {
				const prev = validPieces[i]!;
				const next = validPieces[i + 1]!;
				if (next.chunkStart <= prev.chunkEnd) continue;
				if (prev.sourceBlock?.codeMode === 'exact' || next.sourceBlock?.codeMode === 'exact') continue;
				if (prev.pieceId === next.pieceId) continue;
				if (
					prev.sourceBlock !== undefined &&
					next.sourceBlock !== undefined &&
					prev.sourceBlock.occurrence === next.sourceBlock.occurrence
				) {
					continue;
				}
				const gap = chunk.text.slice(prev.chunkEnd, next.chunkStart);
				if (!isSpacesOnly(gap)) continue;
				for (let pos = prev.chunkEnd; pos < next.chunkStart; pos++) {
					offsets.add(pos);
				}
			}
			return offsets;
		}
	}

	const map = chunk.provenance;
	if (!map || map.status !== 'mapped' || !isValidProvenance(map, chunk.text.length)) {
		return offsets;
	}
	const spans = map.spans;
	for (let i = 0; i < spans.length; i++) {
		const span = spans[i];
		if (!span?.synthetic) continue;
		const gap = chunk.text.slice(span.practiceStart, span.practiceEnd);
		if (!isSpacesOnly(gap)) continue;
		let prev: ProvenanceSpan | undefined;
		for (let j = i - 1; j >= 0; j--) {
			if (!spans[j]?.synthetic) {
				prev = spans[j];
				break;
			}
		}
		let next: ProvenanceSpan | undefined;
		for (let j = i + 1; j < spans.length; j++) {
			if (!spans[j]?.synthetic) {
				next = spans[j];
				break;
			}
		}
		if (!prev || !next) continue;
		if (prev.block.kind === 'code' || next.block.kind === 'code') continue;
		if (prev.block.occurrence === next.block.occurrence) continue;
		for (let pos = span.practiceStart; pos < span.practiceEnd; pos++) {
			offsets.add(pos);
		}
	}
	return offsets;
}
