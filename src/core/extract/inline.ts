import { collapseWhitespace } from '../text';

export const ESCAPABLE = '\\`*_{}[]()#+-.!|~=<>$%^';
const ESCAPE_BASE = 0xe000;
const STASH_OPEN = '\uE100';
const STASH_CLOSE = '\uE101';
const EXCLUDED_MARK = '\uE102';

const WIKILINK_EMBED_RE = /^!\[\[[^\]]*\]\]/;
const IMAGE_RE = /^!\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()]|\([^)]*\))*\)/;
const INLINE_MATH_RE = /^\$\$(?=[^$\n]*\S)([^$\n]+?)\$\$|^\$(?=\S)([^$\n]*?\S)\$(?!\d)/;
const WIKILINK_RE = /^\[\[[^\]]*\]\]/;
const MARKDOWN_LINK_RE = /^\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()]|\([^)]*\))*\)/;
const ANGLE_AUTOLINK_RE = /^<(?:https?:\/\/|mailto:)[^>\s]+>/;
const BARE_AUTOLINK_RE = /^https?:\/\/(?:[^\s<>().,;:!?]+|\([^\s<>()]*\)|[.,;:!?](?!\s|$))+/;

const SINGLE_EMOJI_PATTERN = String.raw`(?:(?![©®™])\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\p{Emoji_Modifier})?(?:\u200D(?![©®™])\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|[✓✔✗✘★☆☐☑☒])`;
const STANDALONE_EMOJI_AT_START_RE = new RegExp(`^(?:${SINGLE_EMOJI_PATTERN})+`, 'u');
const STANDALONE_EMOJI_GLOBAL_RE = new RegExp(
	`(?<![\\p{L}\\p{N}\\uE000-\\uE101])(?:${SINGLE_EMOJI_PATTERN})+(?![\\p{L}\\p{N}\\uE100\\uE000-\\uE02F])`,
	'gu',
);
const WORD_OR_NUMBER_CHAR_RE = /[\p{L}\p{N}]/u;

export interface InlineOptions {
	math: boolean;
}

/** Remove HTML and Obsidian comments from inline Markdown slices. */
export function stripInlineComments(text: string): string {
	return text.replace(/<!--[\s\S]*?-->/g, '').replace(/%%[\s\S]*?%%/g, '');
}

function isWordBoundaryChar(ch: string | undefined): boolean {
	if (!ch) return false;
	return WORD_OR_NUMBER_CHAR_RE.test(ch) || ch === '`';
}

function prevCodePointAt(text: string, index: number): string | undefined {
	if (index <= 0) return undefined;
	const code = text.charCodeAt(index - 1);
	if (code >= 0xdc00 && code <= 0xdfff && index >= 2) {
		const hi = text.charCodeAt(index - 2);
		if (hi >= 0xd800 && hi <= 0xdbff) return text.slice(index - 2, index);
	}
	return text[index - 1];
}

function nextCodePointAt(text: string, index: number): string | undefined {
	if (index >= text.length) return undefined;
	const cp = text.codePointAt(index);
	return cp === undefined ? undefined : String.fromCodePoint(cp);
}

/**
 * Match one read-only inline Markdown token (embed, image, formula/math, wikilink,
 * Markdown link, autolink, or standalone decorative emoji/icon) at `index`.
 * Returns its UTF-16 length or 0 when no read-only token starts at `index`.
 */
export function matchReadonlyInlineAt(
	source: string,
	index: number,
	limit: number = source.length,
	fullContext: string = source,
	contextOffset: number = 0,
): number {
	if (index < 0 || index >= limit) return 0;
	const rest = source.slice(index, limit);

	const token =
		WIKILINK_EMBED_RE.exec(rest) ??
		IMAGE_RE.exec(rest) ??
		INLINE_MATH_RE.exec(rest) ??
		WIKILINK_RE.exec(rest) ??
		MARKDOWN_LINK_RE.exec(rest) ??
		ANGLE_AUTOLINK_RE.exec(rest) ??
		BARE_AUTOLINK_RE.exec(rest);
	if (token) return token[0].length;

	const emoji = STANDALONE_EMOJI_AT_START_RE.exec(rest);
	if (emoji) {
		const absStart = contextOffset + index;
		const absEnd = absStart + emoji[0].length;
		const before = prevCodePointAt(fullContext, absStart);
		const after = nextCodePointAt(fullContext, absEnd);
		if (!isWordBoundaryChar(before) && !isWordBoundaryChar(after)) {
			return emoji[0].length;
		}
	}
	return 0;
}

/**
 * Extract visible read-only Markdown tokens from a source gap in source order,
 * skipping formatting delimiters, comments, block IDs, and typeable inline code.
 */
export function extractReadonlyInlineGap(
	rawSlice: string,
	fullContext?: string,
	sliceOffset = 0,
): string | null {
	const cleaned = stripInlineComments(rawSlice);
	const tokens: string[] = [];
	const useFullContext = fullContext !== undefined && cleaned === rawSlice;
	const ctx = useFullContext ? fullContext : cleaned;
	const offset = useFullContext ? sliceOffset : 0;

	let cursor = 0;
	while (cursor < cleaned.length) {
		if (cleaned[cursor] === '\\' && cursor + 1 < cleaned.length && ESCAPABLE.includes(cleaned[cursor + 1] ?? '')) {
			cursor += 2;
			continue;
		}
		if (cleaned[cursor] === '`') {
			const closeAt = cleaned.indexOf('`', cursor + 1);
			if (closeAt > cursor + 1) {
				cursor = closeAt + 1;
				continue;
			}
		}
		const len = matchReadonlyInlineAt(cleaned, cursor, cleaned.length, ctx, offset);
		if (len > 0) {
			tokens.push(cleaned.slice(cursor, cursor + len));
			cursor += len;
			continue;
		}
		const cp = cleaned.codePointAt(cursor) ?? 0;
		cursor += String.fromCodePoint(cp).length;
	}
	return tokens.length > 0 ? tokens.join(' ') : null;
}

/**
 * Turn one line or paragraph of Markdown into plain typeable text: emphasis, inline code
 * backticks, escapes and HTML tags are unwrapped/dropped, while read-only content (links,
 * wikilinks, autolinks, formulas/math, standalone decorative emoji/icons, images and embeds)
 * is excluded from the typing target without broad symbol stripping.
 */
export function simplifyInline(input: string, _options: InlineOptions = { math: false }): string {
	const stash: string[] = [];
	const hold = (content: string): string => {
		stash.push(content);
		return `${STASH_OPEN}${stash.length - 1}${STASH_CLOSE}`;
	};

	let text = stripInlineComments(input);

	// Protect escaped characters so they are not read as markup.
	text = text.replace(/\\([\\`*_{}[\]()#+\-.!|~=<>$%^])/g, (_m, ch: string) =>
		String.fromCharCode(ESCAPE_BASE + ESCAPABLE.indexOf(ch)),
	);

	// Inline code keeps its literal text, untouched by read-only and emphasis rules.
	text = text.replace(/`([^`]+)`/g, (_m, code: string) => hold(code));

	// Exclude read-only inline tokens before emphasis so underscores/asterisks inside URLs or math stay inert.
	text = text
		.replace(/!\[\[[^\]]*\]\]/g, EXCLUDED_MARK)
		.replace(/!\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()]|\([^)]*\))*\)/g, EXCLUDED_MARK)
		.replace(/\$\$(?=[^$\n]*\S)([^$\n]+?)\$\$|\$(?=\S)([^$\n]*?\S)\$(?!\d)/g, EXCLUDED_MARK)
		.replace(/\[\[[^\]]*\]\]/g, EXCLUDED_MARK)
		.replace(/\[(?:[^[\]]|\[[^\]]*\])*\]\((?:[^()]|\([^)]*\))*\)/g, EXCLUDED_MARK)
		.replace(/<(?:https?:\/\/|mailto:)[^>\s]+>/g, EXCLUDED_MARK)
		.replace(/https?:\/\/(?:[^\s<>().,;:!?]+|\([^\s<>()]*\)|[.,;:!?](?!\s|$))+/g, EXCLUDED_MARK);

	// Emphasis. Underscore forms must sit on word boundaries so snake_case survives.
	text = text
		.replace(/\*\*\*([^*]+?)\*\*\*/g, '$1')
		.replace(/\*\*([^*]+?)\*\*/g, '$1')
		.replace(/\*([^*\s](?:[^*]*?[^*\s])?)\*/g, '$1')
		.replace(/\*\*([^*]+?)\*\*/g, '$1')
		.replace(/~~([^~]+?)~~/g, '$1')
		.replace(/==([^=]+?)==/g, '$1')
		.replace(/(^|[^\w])__([^_\s](?:[^_]*?[^_\s])?)__(?![\w])/g, '$1$2')
		.replace(/(^|[^\w])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w])/g, '$1$2');

	// Stray HTML tags and trailing block ids.
	text = text.replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/\s\^[\w-]+$/, '');

	// Standalone decorative emoji/icons (never stripping embedded emoji in words or general symbols).
	text = text.replace(STANDALONE_EMOJI_GLOBAL_RE, EXCLUDED_MARK);

	// Collapse separators adjacent to excluded read-only spans without leaving dangling spaces before punctuation.
	text = text
		.replace(new RegExp(`${EXCLUDED_MARK}(?:\\s+${EXCLUDED_MARK})+`, 'g'), EXCLUDED_MARK)
		.replace(new RegExp(`[ \\t]+${EXCLUDED_MARK}(?=[,.;:!?)}\\]])`, 'g'), '')
		.replace(new RegExp(`([(\\[{])[ \\t]*${EXCLUDED_MARK}[ \\t]+`, 'g'), '$1')
		.replace(new RegExp(EXCLUDED_MARK, 'g'), '');

	text = text
		.replace(new RegExp(`${STASH_OPEN}(\\d+)${STASH_CLOSE}`, 'g'), (_m, i: string) => stash[Number(i)] ?? '')
		.replace(/[\uE000-\uE02F]/g, (ch) => ESCAPABLE.charAt(ch.charCodeAt(0) - ESCAPE_BASE));

	return collapseWhitespace(text).normalize('NFC');
}
