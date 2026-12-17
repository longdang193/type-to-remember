import { DEFAULT_CHUNK_LIMITS, MIN_NOTE_WORDS } from '../defaults';
import { countWords } from '../text';
import type { Chunk, ChunkLimits, ProvenanceMap, ProvenanceSpan, Section } from '../types';
import { failedProvenance } from '../provenance';
import { contentHashOf } from './hash';

/** One paragraph (or part of one) waiting to be packed into a chunk. */
interface Piece {
	headingPath: string[];
	/** Heading typed before this piece; set only on the first piece of a section. */
	heading: string | null;
	headingProvenance?: ProvenanceMap;
	startsSection: boolean;
	text: string;
	words: number;
	provenance: ProvenanceMap;
}

interface Draft {
	headingPath: string[];
	text: string;
	words: number;
	provenance: ProvenanceMap;
}

function appendProvenance(left: ProvenanceMap, right: ProvenanceMap, leftLength: number, leftFeedbackLength: number, joiner: string): ProvenanceMap {
	if (left.status !== 'mapped' || right.status !== 'mapped') return failedProvenance(left.failure ?? right.failure ?? 'A source span is unavailable');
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

/** Split text into sentences, keeping closing punctuation and quotes attached. */
function splitSentences(text: string): string[] {
	return text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g)?.map((s) => s.trim()).filter((s) => s !== '') ?? [text];
}

function sliceWords(text: string, size: number): string[] {
	const words = text.trim().split(/\s+/);
	const out: string[] = [];
	for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(' '));
	return out;
}

/** Break a paragraph longer than the target into sentence groups; a single over-long sentence is cut by words. */
export function splitLongParagraph(text: string, limits: ChunkLimits): string[] {
	if (countWords(text) <= limits.targetMaxWords) return [text];
	const parts: string[] = [];
	let group: string[] = [];
	let groupWords = 0;
	const flush = (): void => {
		if (group.length > 0) parts.push(group.join(' '));
		group = [];
		groupWords = 0;
	};
	for (const sentence of splitSentences(text)) {
		const words = countWords(sentence);
		if (words > limits.hardCapWords) {
			flush();
			parts.push(...sliceWords(sentence, limits.targetMaxWords));
			continue;
		}
		if (groupWords + words > limits.targetMaxWords) flush();
		group.push(sentence);
		groupWords += words;
	}
	flush();
	return parts;
}

function toPieces(sections: Section[], limits: ChunkLimits): Piece[] {
	const pieces: Piece[] = [];
	for (const section of sections) {
		let first = true;
		for (let paragraphIndex = 0; paragraphIndex < section.paragraphs.length; paragraphIndex++) {
			const paragraph = section.paragraphs[paragraphIndex] ?? '';
			const parts = splitLongParagraph(paragraph, limits);
			for (const part of parts) {
				const sourceMap = section.provenance?.[paragraphIndex];
				const provenance = parts.length === 1 && sourceMap?.status === 'mapped' && sourceMap.spans.every((span) => span.practiceEnd <= part.length)
					? sourceMap
					: failedProvenance('Paragraph splitting or extraction did not retain precise source spans');
				pieces.push({
					headingPath: section.headingPath,
					heading: first ? section.heading : null,
					headingProvenance: first ? section.headingProvenance : undefined,
					startsSection: first,
					text: part,
					words: countWords(part),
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
	const withHeading = heading === '' ? piece.provenance : piece.headingProvenance
		? appendProvenance(piece.headingProvenance, piece.provenance, heading.length, Array.from(heading).length, '\n')
		: failedProvenance('Typed heading source is not mapped');
	if (!draft) {
		return { headingPath: piece.headingPath, text: heading === '' ? piece.text : `${heading}\n${piece.text}`, words: piece.words, provenance: withHeading };
	}
	const joiner = heading === '' ? ' ' : '\n';
	const provenance = appendProvenance(draft.provenance, withHeading, draft.text.length, Array.from(draft.text).length, joiner);
	return { ...draft, text: `${draft.text}${joiner}${heading}${heading === '' ? '' : '\n'}${piece.text}`, words: draft.words + piece.words, provenance };
}

/**
 * Pack sections into chunks of about 30 to 80 words (hard cap 120). A chunk does not cross a
 * heading unless it is still under the minimum. Ids are content hash plus a duplicate ordinal.
 */
export function chunkSections(
	sections: Section[],
	notePath: string,
	limits: ChunkLimits = DEFAULT_CHUNK_LIMITS,
): Chunk[] {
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
		drafts.splice(drafts.length - 2, 2, {
			headingPath: before.headingPath,
			text: `${before.text}\n${last.text}`,
			words: before.words + last.words,
			provenance: appendProvenance(before.provenance, last.provenance, before.text.length, Array.from(before.text).length, '\n'),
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
