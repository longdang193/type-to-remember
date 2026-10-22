import { collapseWhitespace } from '../text';

const ESCAPABLE = '\\`*_{}[]()#+-.!|~=<>$%^';
const ESCAPE_BASE = 0xe000;
const STASH_OPEN = '';
const STASH_CLOSE = '';

export interface InlineOptions {
	math: boolean;
}

/**
 * Turn one line or paragraph of Markdown into plain typeable text: emphasis, links,
 * wikilinks, inline code, embeds and HTML tags are simplified or dropped.
 */
export function simplifyInline(input: string, options: InlineOptions): string {
	const stash: string[] = [];
	const hold = (content: string): string => {
		stash.push(content);
		return `${STASH_OPEN}${stash.length - 1}${STASH_CLOSE}`;
	};

	let text = input;

	// Protect escaped characters so they are not read as markup.
	text = text.replace(/\\([\\`*_{}[\]()#+\-.!|~=<>$%^])/g, (_m, ch: string) =>
		String.fromCharCode(ESCAPE_BASE + ESCAPABLE.indexOf(ch)),
	);

	// Embeds and images carry nothing typeable.
	text = text.replace(/!\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');

	// Inline code keeps its text, untouched by later rules.
	text = text.replace(/`([^`]+)`/g, (_m, code: string) => hold(code));

	// Inline math: dropped unless enabled. Needs non-space just inside the dollars so "$5 and $10" survives.
	text = text.replace(/\${1,2}(?=\S)([^$\n]*?\S)\${1,2}(?!\d)/g, (_m, math: string) => (options.math ? hold(math) : ''));

	// Wikilinks: alias wins, else the target; "Note#Heading" reads as "Note > Heading".
	text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias: string | undefined) => {
		if (alias !== undefined && alias.trim() !== '') return alias;
		return target.replace(/#\^[\w-]+$/, '').replace(/#/g, ' > ');
	});

	// Markdown links and autolinks.
	text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<(https?:\/\/[^>\s]+)>/g, '$1');

	// Emphasis. Underscore forms must sit on word boundaries so snake_case survives.
	text = text
		.replace(/\*\*\*([^*]+?)\*\*\*/g, '$1')
		.replace(/\*\*([^*]+?)\*\*/g, '$1')
		.replace(/\*([^*\s](?:[^*]*?[^*\s])?)\*/g, '$1')
		.replace(/~~([^~]+?)~~/g, '$1')
		.replace(/==([^=]+?)==/g, '$1')
		.replace(/(^|[^\w])__([^_\s](?:[^_]*?[^_\s])?)__(?![\w])/g, '$1$2')
		.replace(/(^|[^\w])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w])/g, '$1$2');

	// Stray HTML tags and trailing block ids.
	text = text.replace(/<\/?[a-zA-Z][^>]*>/g, '').replace(/\s\^[\w-]+$/, '');

	text = text
		.replace(new RegExp(`${STASH_OPEN}(\\d+)${STASH_CLOSE}`, 'g'), (_m, i: string) => stash[Number(i)] ?? '')
		.replace(/[-]/g, (ch) => ESCAPABLE.charAt(ch.charCodeAt(0) - ESCAPE_BASE));

	return collapseWhitespace(text).normalize('NFC');
}
