export interface SentenceSegmentOptions {
	locale?: string;
	/** Exposed for deterministic fallback testing; defaults to true when Intl.Segmenter exists. */
	useIntlSegmenter?: boolean;
}

export interface SentenceTextSpan {
	/** Half-open UTF-16 code-unit offsets within the segmented text. */
	start: number;
	end: number;
	text: string;
}

export interface AnchorSliceInput {
	text: string;
	sourceStart: number;
	sourceEnd: number;
	blockOccurrence: number;
	synthetic?: boolean;
}

export interface AnchorSegmentInput {
	key: string;
	lineId: string;
	chunkIndex: number;
	lineIndex: number;
	/** Starting Unicode code-point offset of this segment within its LineDocumentLine. */
	lineCharStart: number;
	slices: readonly AnchorSliceInput[];
}

export interface BlockAnchorInput {
	notePath: string;
	blockKey: string;
	blockKind: 'heading' | 'paragraph';
	blockSourceStart: number;
	blockSourceEnd: number;
	segments: readonly AnchorSegmentInput[];
}

export interface SentenceRenderedRange {
	lineId: string;
	chunkIndex: number;
	lineIndex: number;
	segmentKey: string;
	/** Half-open Unicode code-point offsets within the parent LineDocumentLine. */
	lineCharStart: number;
	lineCharEnd: number;
	/** Half-open Unicode code-point offsets within the rendered InlineInputSegment. */
	segmentCharStart: number;
	segmentCharEnd: number;
}

export interface SentenceAnchor {
	/** Stable identity derived from source provenance and block occurrence, independent of visual wrapping. */
	id: string;
	notePath: string;
	blockKey: string;
	blockKind: 'heading' | 'paragraph';
	blockOccurrence: number;
	sentenceIndex: number;
	text: string;
	/** Half-open UTF-16 offsets in raw source Markdown. */
	sourceStart: number;
	sourceEnd: number;
	/** Ordered rendered segment/line slices covered by this sentence (may span multiple lines). */
	ranges: SentenceRenderedRange[];
}

interface IntlSegmentData {
	segment: string;
	index: number;
}

interface IntlSegmenterLike {
	segment(input: string): Iterable<IntlSegmentData>;
}

type IntlWithSegmenter = typeof Intl & {
	Segmenter?: new (locale?: string, options?: { granularity: 'sentence' | 'word' | 'grapheme' }) => IntlSegmenterLike;
};

const SPLIT_PART_ABBREV_PAIR: Array<[RegExp, RegExp]> = [
	[/(?:^|[^\p{L}\p{N}])z\.$/iu, /^B\.(?:[^\p{L}]|$)/iu],
	[/(?:^|[^\p{L}\p{N}])d\.$/iu, /^h\.(?:[^\p{L}]|$)/iu],
	[/(?:^|[^\p{L}\p{N}])u\.$/iu, /^a\.(?:[^\p{L}]|$)/iu],
];

const COMPLETE_ABBREV = /(?:^|[^\p{L}\p{N}])(?:z\.\s*B|bzw|Dr|Prof|d\.\s*h|u\.\s*a|e\.\s*g|i\.\s*e)\.$/iu;
const FALLBACK_SENTENCE_END = /[.!?]+["'”’»›“)\]]*(?=\s|$)/gu;

function trimSpan(text: string, start: number, end: number): SentenceTextSpan | null {
	let s = start;
	let e = end;
	while (s < e && /\s/.test(text[s] ?? '')) s++;
	while (e > s && /\s/.test(text[e - 1] ?? '')) e--;
	if (s >= e) return null;
	return { start: s, end: e, text: text.slice(s, e) };
}

/** True when a candidate split immediately follows a protected abbreviation (e.g. German z. B., bzw., Dr.). */
export function isProtectedAbbreviationBoundary(text: string, splitIndex: number): boolean {
	const before = text.slice(0, splitIndex).trimEnd();
	const after = text.slice(splitIndex).trimStart();
	if (before.length === 0 || after.length === 0) return false;
	for (const [leftPattern, rightPattern] of SPLIT_PART_ABBREV_PAIR) {
		if (leftPattern.test(before) && rightPattern.test(after)) return true;
	}
	return COMPLETE_ABBREV.test(before);
}

function segmentWithIntl(text: string, locale?: string): SentenceTextSpan[] {
	const SegmenterCtor = (Intl as IntlWithSegmenter).Segmenter;
	if (!SegmenterCtor) return segmentWithFallback(text);
	const segmenter = new SegmenterCtor(locale, { granularity: 'sentence' });
	const raw: Array<{ start: number; end: number }> = [];
	for (const entry of segmenter.segment(text)) {
		const start = entry.index;
		const end = start + entry.segment.length;
		if (raw.length > 0 && isProtectedAbbreviationBoundary(text, start)) {
			const prev = raw[raw.length - 1];
			if (prev) prev.end = end;
		} else {
			raw.push({ start, end });
		}
	}
	const out: SentenceTextSpan[] = [];
	for (const item of raw) {
		const trimmed = trimSpan(text, item.start, item.end);
		if (trimmed) out.push(trimmed);
	}
	return out;
}

function segmentWithFallback(text: string): SentenceTextSpan[] {
	const out: SentenceTextSpan[] = [];
	let currentStart = 0;
	FALLBACK_SENTENCE_END.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = FALLBACK_SENTENCE_END.exec(text)) !== null) {
		const matchEnd = match.index + match[0].length;
		let nextStart = matchEnd;
		while (nextStart < text.length && /\s/.test(text[nextStart] ?? '')) nextStart++;
		if (nextStart >= text.length) break;
		if (isProtectedAbbreviationBoundary(text, nextStart)) continue;
		const span = trimSpan(text, currentStart, matchEnd);
		if (span) out.push(span);
		currentStart = nextStart;
	}
	const tail = trimSpan(text, currentStart, text.length);
	if (tail) out.push(tail);
	return out;
}

/**
 * Segment eligible block text into trimmed sentence spans (UTF-16 offsets).
 * Uses `Intl.Segmenter` when available, merges false splits on German abbreviations (`z. B.`,
 * `bzw.`, `Dr.`, etc.), and falls back cleanly without external linguistic dependencies.
 */
export function segmentSentences(text: string, options: SentenceSegmentOptions = {}): SentenceTextSpan[] {
	if (text.trim() === '') return [];
	const allowIntl = options.useIntlSegmenter !== false;
	if (allowIntl && typeof Intl !== 'undefined' && typeof (Intl as IntlWithSegmenter).Segmenter === 'function') {
		return segmentWithIntl(text, options.locale);
	}
	return segmentWithFallback(text);
}

/** Stable semantic sentence identifier grounded in note path, block occurrence, and raw source offsets. */
export function formatSentenceAnchorId(
	notePath: string,
	blockOccurrence: number,
	blockKind: 'heading' | 'paragraph',
	sourceStart: number,
	sourceEnd: number,
	sentenceIndex: number,
): string {
	return `${notePath}:${blockOccurrence}:${blockKind}:${sourceStart}-${sourceEnd}:${sentenceIndex}`;
}

interface SliceEntry {
	slice: AnchorSliceInput;
	blockUtf16Start: number;
	blockUtf16End: number;
}

interface SegmentMeta {
	seg: AnchorSegmentInput;
	blockUtf16Start: number;
	blockUtf16End: number;
	utf16ToCp: Map<number, number>;
}

function buildUtf16ToCpMap(text: string): Map<number, number> {
	const map = new Map<number, number>();
	let utf16 = 0;
	let cp = 0;
	map.set(0, 0);
	for (const ch of text) {
		utf16 += ch.length;
		cp += 1;
		map.set(utf16, cp);
	}
	return map;
}

/**
 * Build semantic sentence anchors for a single typeable document block (`heading` or `paragraph`),
 * preserving source identity across visual line wraps and inline gaps.
 */
export function buildBlockSentenceAnchors(
	input: BlockAnchorInput,
	options: SentenceSegmentOptions = {},
): SentenceAnchor[] {
	if (input.segments.length === 0) return [];

	let blockText = '';
	const sliceEntries: SliceEntry[] = [];
	const segmentMeta: SegmentMeta[] = [];

	for (const seg of input.segments) {
		const segBlockStart = blockText.length;
		let segText = '';
		for (const slice of seg.slices) {
			const start = blockText.length;
			blockText += slice.text;
			segText += slice.text;
			sliceEntries.push({
				slice,
				blockUtf16Start: start,
				blockUtf16End: blockText.length,
			});
		}
		segmentMeta.push({
			seg,
			blockUtf16Start: segBlockStart,
			blockUtf16End: blockText.length,
			utf16ToCp: buildUtf16ToCpMap(segText),
		});
	}

	const sentences = segmentSentences(blockText, options);
	const anchors: SentenceAnchor[] = [];

	for (let sentenceIndex = 0; sentenceIndex < sentences.length; sentenceIndex++) {
		const sentence = sentences[sentenceIndex];
		if (!sentence) continue;

		const overlappingSlices = sliceEntries.filter(
			(entry) => !entry.slice.synthetic && entry.blockUtf16End > sentence.start && entry.blockUtf16Start < sentence.end,
		);
		const firstSlice = overlappingSlices[0];
		const lastSlice = overlappingSlices[overlappingSlices.length - 1];

		let sourceStart = input.blockSourceStart;
		let sourceEnd = input.blockSourceEnd;
		let blockOccurrence = 0;

		if (firstSlice) {
			blockOccurrence = firstSlice.slice.blockOccurrence;
			const sliceLen = firstSlice.slice.text.length;
			const sourceLen = firstSlice.slice.sourceEnd - firstSlice.slice.sourceStart;
			const offsetInSlice = Math.max(0, sentence.start - firstSlice.blockUtf16Start);
			sourceStart = sourceLen === sliceLen
				? firstSlice.slice.sourceStart + offsetInSlice
				: firstSlice.slice.sourceStart;
		}
		if (lastSlice) {
			const sliceLen = lastSlice.slice.text.length;
			const sourceLen = lastSlice.slice.sourceEnd - lastSlice.slice.sourceStart;
			const endInSlice = Math.min(sliceLen, sentence.end - lastSlice.blockUtf16Start);
			sourceEnd = sourceLen === sliceLen
				? lastSlice.slice.sourceStart + endInSlice
				: lastSlice.slice.sourceEnd;
		}

		const ranges: SentenceRenderedRange[] = [];
		for (const meta of segmentMeta) {
			if (meta.blockUtf16End <= sentence.start || meta.blockUtf16Start >= sentence.end) continue;
			const relStart = Math.max(sentence.start, meta.blockUtf16Start) - meta.blockUtf16Start;
			const relEnd = Math.min(sentence.end, meta.blockUtf16End) - meta.blockUtf16Start;
			const segCpStart = meta.utf16ToCp.get(relStart);
			const segCpEnd = meta.utf16ToCp.get(relEnd);
			if (segCpStart === undefined || segCpEnd === undefined || segCpEnd <= segCpStart) continue;
			ranges.push({
				lineId: meta.seg.lineId,
				chunkIndex: meta.seg.chunkIndex,
				lineIndex: meta.seg.lineIndex,
				segmentKey: meta.seg.key,
				lineCharStart: meta.seg.lineCharStart + segCpStart,
				lineCharEnd: meta.seg.lineCharStart + segCpEnd,
				segmentCharStart: segCpStart,
				segmentCharEnd: segCpEnd,
			});
		}

		if (ranges.length === 0) continue;

		anchors.push({
			id: formatSentenceAnchorId(input.notePath, blockOccurrence, input.blockKind, sourceStart, sourceEnd, sentenceIndex),
			notePath: input.notePath,
			blockKey: input.blockKey,
			blockKind: input.blockKind,
			blockOccurrence,
			sentenceIndex,
			text: sentence.text,
			sourceStart,
			sourceEnd,
			ranges,
		});
	}

	return anchors;
}
