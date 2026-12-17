import { describe, expect, it } from 'vitest';
import { isTypeableInlineBlock, sentenceButtonLabel } from './inline-controls';
import type { InlineDocumentBlock, InlineInputSegment } from './inline-document';

const segment = { key: 'list-line', slices: [{ text: 'first item' }] } as InlineInputSegment;

describe('inline document controls', () => {
	it('keeps extracted list text in the active typing surface', () => {
		const list = {
			kind: 'list',
			key: 'note:list',
			notePath: 'note.md',
			sourceStart: 0,
			sourceEnd: 12,
			rawMarkdown: '- first item',
			segments: [segment],
		} as InlineDocumentBlock;

		expect(isTypeableInlineBlock(list)).toBe(true);
	});

	it('makes sentence navigation controls explicit and identifiable', () => {
		expect(sentenceButtonLabel('It uses a three-way handshake.')).toBe('Go to sentence: It uses a three-way handshake.');
	});
});
