import type { CodeBlockMode, ProvenanceMap, Section } from '../types';

export type SourceBlockKind =
	| 'paragraph'
	| 'heading'
	| 'list-item'
	| 'quote'
	| 'callout'
	| 'table'
	| 'code'
	| 'math';

/** Coarse ownership of a Markdown block emitted before simplification, splitting, or chunking. */
export interface CoarseSourceBlock {
	/** 0-based occurrence ordinal of encountered Markdown blocks in document order. */
	occurrence: number;
	kind: SourceBlockKind;
	/** Half-open UTF-16 offsets of the owning block in the original Markdown. */
	sourceStart: number;
	sourceEnd: number;
	language?: string;
	codeMode?: CodeBlockMode;
	isQuery?: boolean;
}

/** One eligible piece of practice content emitted during extraction with stable identity and order. */
export interface ExtractedPiece {
	/** Stable practice-piece identity emitted before simplification, splitting, or chunk merging. */
	pieceId: string;
	/** Monotonically increasing document order emitted during extraction. */
	extractionOrder: number;
	/** Canonical practice text for this piece. */
	text: string;
	/** Coarse block ownership when known; omitted when block identity is absent. */
	sourceBlock?: CoarseSourceBlock;
	/** Optional fine-grained character provenance relative to `text`. */
	provenance: ProvenanceMap;
}

/** Extraction section carrying stable piece identities and coarse source block ownership. */
export interface ExtractedSection extends Section {
	headingPiece?: ExtractedPiece;
	pieces: ExtractedPiece[];
	/** Source block identities for skipped or query-language code blocks in this section. */
	skippedBlocks?: CoarseSourceBlock[];
}

export function makePieceId(
	extractionOrder: number,
	kind: SourceBlockKind | 'fallback',
	sourceStart?: number,
	sourceEnd?: number,
): string {
	if (sourceStart !== undefined && sourceEnd !== undefined) {
		return `piece:${extractionOrder}:${kind}:${sourceStart}-${sourceEnd}`;
	}
	return `piece:${extractionOrder}:${kind}`;
}
