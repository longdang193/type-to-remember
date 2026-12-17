import type { InlineDocumentBlock } from './inline-document';

export function isTypeableInlineBlock(block: InlineDocumentBlock): boolean {
	if (block.kind === 'fallback') return block.segments.length > 0;
	if (block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'code' || block.kind === 'list') return (block.segments?.length ?? 0) > 0;
	return false;
}

export function sentenceButtonLabel(sentenceText: string): string {
	const compact = sentenceText.replace(/\s+/g, ' ').trim();
	if (compact === '') return 'Go to sentence';
	const chars = Array.from(compact);
	const preview = chars.length > 42 ? `${chars.slice(0, 41).join('')}\u2026` : compact;
	return `Go to sentence: ${preview}`;
}
