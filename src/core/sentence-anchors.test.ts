import { describe, expect, it } from 'vitest';
import { buildBlockSentenceAnchors, segmentSentences } from './sentence-anchors';

describe('segmentSentences', () => {
	it.each([true, false])('handles German abbreviations z. B., bzw., and Dr. (useIntlSegmenter=%s)', (useIntlSegmenter) => {
		const opts = { useIntlSegmenter };

		expect(segmentSentences('Das ist z. B. ein Beispiel. Und noch ein Satz!', opts).map((s) => s.text)).toEqual([
			'Das ist z. B. ein Beispiel.',
			'Und noch ein Satz!',
		]);

		expect(segmentSentences('Er mag Obst, z. B. Äpfel und Birnen. Das schmeckt.', opts).map((s) => s.text)).toEqual([
			'Er mag Obst, z. B. Äpfel und Birnen.',
			'Das schmeckt.',
		]);

		expect(segmentSentences('Er kaufte Äpfel bzw. Birnen im Markt. Danach ging er heim.', opts).map((s) => s.text)).toEqual([
			'Er kaufte Äpfel bzw. Birnen im Markt.',
			'Danach ging er heim.',
		]);

		expect(segmentSentences('Heute traf ich Dr. Müller in Berlin. Er lächelte.', opts).map((s) => s.text)).toEqual([
			'Heute traf ich Dr. Müller in Berlin.',
			'Er lächelte.',
		]);

		expect(segmentSentences('Z.B. dies gilt für Prof. Dr. Weber bzw. Frau Klein.', opts).map((s) => s.text)).toEqual([
			'Z.B. dies gilt für Prof. Dr. Weber bzw. Frau Klein.',
		]);
	});

	it.each([true, false])('handles Unicode, umlauts, quotes, and surrogate-pair emoji (useIntlSegmenter=%s)', (useIntlSegmenter) => {
		const opts = { useIntlSegmenter };

		const germanQuotes = segmentSentences('Er sagte: „Das ist großartig!“ Danach ging er.', opts);
		expect(germanQuotes.map((s) => s.text)).toEqual([
			'Er sagte: „Das ist großartig!“',
			'Danach ging er.',
		]);

		const emoji = segmentSentences('Hallo 🌍! Wie geht’s in München?', opts);
		expect(emoji.map((s) => s.text)).toEqual([
			'Hallo 🌍!',
			'Wie geht’s in München?',
		]);
		expect(emoji[0]).toMatchObject({ start: 0, end: 9 });
		expect(emoji[1]).toMatchObject({ start: 10, end: 32 });

		const french = segmentSentences('Café crème! «Bonjour!»', opts);
		expect(french.map((s) => s.text)).toEqual([
			'Café crème!',
			'«Bonjour!»',
		]);
	});

	it('returns empty for blank input and keeps headings without terminal punctuation intact', () => {
		expect(segmentSentences('   \n  ')).toEqual([]);
		expect(segmentSentences('Einführung ohne Punkt')).toEqual([
			{ start: 0, end: 21, text: 'Einführung ohne Punkt' },
		]);
	});
});

describe('buildBlockSentenceAnchors', () => {
	it('distinguishes identical repeated sentences by source offset and block occurrence', () => {
		const text = 'Same sentence. Same sentence.';
		const firstBlock = buildBlockSentenceAnchors({
			notePath: 'de/notes.md',
			blockKey: 'de/notes.md:1:paragraph:10',
			blockKind: 'paragraph',
			blockSourceStart: 10,
			blockSourceEnd: 10 + text.length,
			segments: [
				{
					key: '0:0:0',
					lineId: '0:0',
					chunkIndex: 0,
					lineIndex: 0,
					lineCharStart: 0,
					slices: [{ text, sourceStart: 10, sourceEnd: 10 + text.length, blockOccurrence: 1 }],
				},
			],
		});

		const secondBlock = buildBlockSentenceAnchors({
			notePath: 'de/notes.md',
			blockKey: 'de/notes.md:3:paragraph:60',
			blockKind: 'paragraph',
			blockSourceStart: 60,
			blockSourceEnd: 60 + text.length,
			segments: [
				{
					key: '0:2:0',
					lineId: '0:2',
					chunkIndex: 0,
					lineIndex: 2,
					lineCharStart: 0,
					slices: [{ text, sourceStart: 60, sourceEnd: 60 + text.length, blockOccurrence: 3 }],
				},
			],
		});

		expect(firstBlock).toHaveLength(2);
		expect(secondBlock).toHaveLength(2);
		const ids = [firstBlock[0]!.id, firstBlock[1]!.id, secondBlock[0]!.id, secondBlock[1]!.id];
		expect(new Set(ids).size).toBe(4);
		expect(firstBlock[0]).toMatchObject({ sourceStart: 10, sourceEnd: 24, blockOccurrence: 1, sentenceIndex: 0 });
		expect(firstBlock[1]).toMatchObject({ sourceStart: 25, sourceEnd: 39, blockOccurrence: 1, sentenceIndex: 1 });
		expect(secondBlock[0]).toMatchObject({ sourceStart: 60, sourceEnd: 74, blockOccurrence: 3, sentenceIndex: 0 });
	});

	it('spans wrapped multiline segments with accurate code-point ranges and preserves identity across reflow', () => {
		const raw = 'Hallo 🌍 und Welt! Zweiter Satz.';
		// Narrow wrap into 3 segments
		const narrow = buildBlockSentenceAnchors({
			notePath: 'note.md',
			blockKey: 'note.md:0:paragraph:0',
			blockKind: 'paragraph',
			blockSourceStart: 0,
			blockSourceEnd: raw.length,
			segments: [
				{
					key: '0:0:0',
					lineId: '0:0',
					chunkIndex: 0,
					lineIndex: 0,
					lineCharStart: 0,
					slices: [{ text: 'Hallo 🌍 ', sourceStart: 0, sourceEnd: 9, blockOccurrence: 0 }],
				},
				{
					key: '0:1:1',
					lineId: '0:1',
					chunkIndex: 0,
					lineIndex: 1,
					lineCharStart: 0,
					slices: [{ text: 'und Welt! Zweiter ', sourceStart: 9, sourceEnd: 27, blockOccurrence: 0 }],
				},
				{
					key: '0:2:2',
					lineId: '0:2',
					chunkIndex: 0,
					lineIndex: 2,
					lineCharStart: 0,
					slices: [{ text: 'Satz.', sourceStart: 27, sourceEnd: 32, blockOccurrence: 0 }],
				},
			],
		});

		// Wide wrap into 1 segment
		const wide = buildBlockSentenceAnchors({
			notePath: 'note.md',
			blockKey: 'note.md:0:paragraph:0',
			blockKind: 'paragraph',
			blockSourceStart: 0,
			blockSourceEnd: raw.length,
			segments: [
				{
					key: '0:0:0',
					lineId: '0:0',
					chunkIndex: 0,
					lineIndex: 0,
					lineCharStart: 0,
					slices: [{ text: raw, sourceStart: 0, sourceEnd: raw.length, blockOccurrence: 0 }],
				},
			],
		});

		expect(narrow).toHaveLength(2);
		expect(wide).toHaveLength(2);
		// Identity and source offsets stay identical across reflow.
		expect(narrow[0]!.id).toBe(wide[0]!.id);
		expect(narrow[1]!.id).toBe(wide[1]!.id);
		expect(narrow[0]!.sourceStart).toBe(0);
		expect(narrow[0]!.sourceEnd).toBe(18);
		expect(narrow[1]!.sourceStart).toBe(19);
		expect(narrow[1]!.sourceEnd).toBe(32);

		// Narrow sentence 0 spans 2 visual lines; 🌍 is 1 code point (segmentCharEnd = 8, not 9 UTF-16 units).
		expect(narrow[0]!.ranges).toEqual([
			{ lineId: '0:0', chunkIndex: 0, lineIndex: 0, segmentKey: '0:0:0', lineCharStart: 0, lineCharEnd: 8, segmentCharStart: 0, segmentCharEnd: 8 },
			{ lineId: '0:1', chunkIndex: 0, lineIndex: 1, segmentKey: '0:1:1', lineCharStart: 0, lineCharEnd: 9, segmentCharStart: 0, segmentCharEnd: 9 },
		]);
		// Narrow sentence 1 starts mid-line on line 1 and spans to line 2.
		expect(narrow[1]!.ranges).toEqual([
			{ lineId: '0:1', chunkIndex: 0, lineIndex: 1, segmentKey: '0:1:1', lineCharStart: 10, lineCharEnd: 18, segmentCharStart: 10, segmentCharEnd: 18 },
			{ lineId: '0:2', chunkIndex: 0, lineIndex: 2, segmentKey: '0:2:2', lineCharStart: 0, lineCharEnd: 5, segmentCharStart: 0, segmentCharEnd: 5 },
		]);
	});

	it('excludes synthetic paragraph join spaces from sentence source ranges', () => {
		const anchors = buildBlockSentenceAnchors({
			notePath: 'note.md',
			blockKey: 'note.md:0:paragraph:0',
			blockKind: 'paragraph',
			blockSourceStart: 0,
			blockSourceEnd: 16,
			segments: [
				{
					key: '0:0:0',
					lineId: '0:0',
					chunkIndex: 0,
					lineIndex: 0,
					lineCharStart: 0,
					slices: [
						{ text: 'First paragraph.', sourceStart: 0, sourceEnd: 16, blockOccurrence: 0 },
						{ text: ' ', sourceStart: 16, sourceEnd: 16, blockOccurrence: 0, synthetic: true },
					],
				},
			],
		});

		expect(anchors).toHaveLength(1);
		expect(anchors[0]).toMatchObject({
			text: 'First paragraph.',
			sourceStart: 0,
			sourceEnd: 16,
		});
		expect(anchors[0]!.ranges[0]).toMatchObject({ segmentCharStart: 0, segmentCharEnd: 16 });
	});
});
