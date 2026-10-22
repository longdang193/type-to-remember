import { DEFAULT_CHUNK_LIMITS, MIN_NOTE_WORDS } from '../defaults';
import { countWords } from '../text';
import type { Chunk, ChunkLimits, Section } from '../types';
import { contentHashOf } from './hash';

/** One paragraph (or part of one) waiting to be packed into a chunk. */
interface Piece {
	headingPath: string[];
	/** Heading typed before this piece; set only on the first piece of a section. */
	heading: string | null;
	startsSection: boolean;
	text: string;
	words: number;
}

interface Draft {
	headingPath: string[];
	text: string;
	words: number;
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
		for (const paragraph of section.paragraphs) {
			for (const part of splitLongParagraph(paragraph, limits)) {
				pieces.push({
					headingPath: section.headingPath,
					heading: first ? section.heading : null,
					startsSection: first,
					text: part,
					words: countWords(part),
				});
				first = false;
			}
		}
	}
	return pieces;
}

function appendPiece(draft: Draft | null, piece: Piece): Draft {
	const heading = piece.heading !== null && piece.heading !== '' ? `${piece.heading}\n` : '';
	if (!draft) return { headingPath: piece.headingPath, text: `${heading}${piece.text}`, words: piece.words };
	const joiner = heading !== '' ? '\n' : ' ';
	return { ...draft, text: `${draft.text}${joiner}${heading}${piece.text}`, words: draft.words + piece.words };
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
