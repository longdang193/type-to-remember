import { describe, expect, it } from 'vitest';
import { DEFAULT_EXTRACT_OPTIONS } from '../defaults';
import type { ExtractOptions } from '../types';
import { extractSections } from './extract';
import { stripFrontmatter } from './frontmatter';
import { simplifyInline } from './inline';

const opts = (over: Partial<ExtractOptions> = {}): ExtractOptions => ({ ...DEFAULT_EXTRACT_OPTIONS, ...over });
const paragraphs = (md: string, over: Partial<ExtractOptions> = {}): string[] =>
	extractSections(md, opts(over)).flatMap((s) => s.paragraphs);

describe('stripFrontmatter', () => {
	it('removes a leading YAML block', () => {
		expect(stripFrontmatter('---\ntitle: x\ntags: [a]\n---\nBody')).toBe('Body');
	});
	it('leaves a horizontal rule that is not at the start', () => {
		expect(stripFrontmatter('Intro\n---\nmore\n---\nend')).toBe('Intro\n---\nmore\n---\nend');
	});
	it('handles CRLF and a BOM', () => {
		expect(stripFrontmatter('﻿---\r\na: 1\r\n---\r\nBody')).toBe('Body');
	});
});

describe('simplifyInline', () => {
	const s = (t: string): string => simplifyInline(t, { math: false });
	it('flattens emphasis, strike and highlight', () => {
		expect(s('**bold** and *italic* and ~~gone~~ and ==marked==')).toBe('bold and italic and gone and marked');
	});
	it('keeps snake_case intact but unwraps _italic_', () => {
		expect(s('use snake_case_name and _this_ one')).toBe('use snake_case_name and this one');
	});
	it('excludes wikilinks, markdown links, and autolinks from the typing target while preserving separators', () => {
		expect(s('see [[Note|the alias]] and [[Other Note]]')).toBe('see and');
		expect(s('[[Note#Part]]')).toBe('');
		expect(s('[docs](https://example.com/x)')).toBe('');
		expect(s('First *prose* paragraph with [link](https://example.test).')).toBe('First prose paragraph with.');
		expect(s('See [[UDP|the other protocol]] for contrast.')).toBe('See for contrast.');
		expect(s('Visit <https://example.org> or https://example.com/docs_(v1).')).toBe('Visit or.');
		expect(s('Check ([**bold** link](https://example.test) inside) parens.')).toBe('Check (inside) parens.');
	});
	it('keeps inline code text without backticks, untouched by emphasis or read-only rules', () => {
		expect(s('run `a*b*c` and `[link](url)` and `$x$` and `![alt](x.png)` and `🎉` now')).toBe(
			'run a*b*c and [link](url) and $x$ and ![alt](x.png) and 🎉 now',
		);
	});
	it('drops embeds and images', () => {
		expect(s('before ![[pic.png]] after ![alt](x.png)')).toBe('before after');
		expect(s('![[pic.png]] Caption here.')).toBe('Caption here.');
		expect(s('Look ![[pic.png]]')).toBe('Look');
	});
	it('honours escapes', () => {
		expect(s('2 \\* 3 \\* 4 and \\*not italic\\*')).toBe('2 * 3 * 4 and *not italic*');
	});
	it('excludes inline math even when math option is true, without eating prices or symbols', () => {
		expect(s('area is $a^2$ here')).toBe('area is here');
		expect(simplifyInline('area is $a^2$ here', { math: true })).toBe('area is here');
		expect(simplifyInline('formula $$E = mc^2$$ end', { math: true })).toBe('formula end');
		expect(s('costs $5 and $10 total')).toBe('costs $5 and $10 total');
		expect(s('© 2026 a + b = c -> d €50 100%')).toBe('© 2026 a + b = c -> d €50 100%');
	});
	it('excludes standalone decorative emoji/icons without stripping embedded emoji or prose symbols', () => {
		expect(s('🎉 Welcome home.')).toBe('Welcome home.');
		expect(s('Café 🌍.')).toBe('Café.');
		expect(s('Hello 🎉🔥 world!')).toBe('Hello world!');
		expect(s('✓ Checked and ✅ Done!')).toBe('Checked and Done!');
		expect(s('1️⃣ First and a1️⃣b')).toBe('First and a1️⃣b');
		expect(s('A🌍B.')).toBe('A🌍B.');
		expect(s('🎉 🔥')).toBe('');
	});
	it('strips html tags and block ids but not comparison signs', () => {
		expect(s('a <b>bold</b> line ^abc123')).toBe('a bold line');
		expect(s('1 < 2 and 3 > 2')).toBe('1 < 2 and 3 > 2');
	});
});

describe('extractSections', () => {
	it('returns nothing for an empty note', () => {
		expect(extractSections('', opts())).toEqual([]);
		expect(extractSections('\n\n  \n', opts())).toEqual([]);
	});

	it('drops frontmatter, comments, rules, footnotes, embeds and query blocks', () => {
		const md = [
			'---',
			'type-to-remember: true',
			'---',
			'Visible <!-- hidden --> text.',
			'%% obsidian comment %%',
			'---',
			'[^1]: footnote body',
			'![[embedded note]]',
			'```dataview',
			'TABLE file.name',
			'```',
			'Last line.',
		].join('\n');
		expect(paragraphs(md, { codeBlocks: 'exact' })).toEqual(['Visible text.', 'Last line.']);
	});

	it('strips multi-line comments', () => {
		expect(paragraphs('one\n<!--\nhidden\nlines\n-->\ntwo')).toEqual(['one two']);
		expect(paragraphs('a\n\n%%\nsecret\n%%\n\nb')).toEqual(['a', 'b']);
	});

	it('builds heading paths and types headings as section titles', () => {
		const sections = extractSections('# A\n\nintro\n\n## B\n\nbody\n\n# C\n\nend', opts());
		expect(sections.map((s) => s.headingPath)).toEqual([['A'], ['A', 'B'], ['C']]);
		expect(sections.map((s) => s.heading)).toEqual(['A', 'B', 'C']);
	});

	it('keeps the path but omits the typed heading when headings are off', () => {
		const [section] = extractSections('# A\n\ntext', opts({ headings: false }));
		expect(section?.headingPath).toEqual(['A']);
		expect(section?.heading).toBeNull();
	});

	it('gives text before the first heading an empty path', () => {
		const [section] = extractSections('lead\n\n# A\n\nbody', opts());
		expect(section?.headingPath).toEqual([]);
	});

	it('joins wrapped lines into one paragraph and splits on blank lines', () => {
		expect(paragraphs('line one\nline two\n\nnext para')).toEqual(['line one line two', 'next para']);
	});

	it('handles nested lists and task markers, stripping markers by default', () => {
		const md = '- top\n  - nested\n    - deeper\n- [ ] todo\n- [x] done\n1. first\n2) second';
		expect(paragraphs(md)).toEqual(['top', 'nested', 'deeper', 'todo', 'done', 'first', 'second']);
	});

	it('can keep list markers, and can skip lists', () => {
		expect(paragraphs('- a\n- b', { listMarkers: true })).toEqual(['- a', '- b']);
		expect(paragraphs('intro\n\n- a\n- b', { lists: false })).toEqual(['intro']);
	});

	it('joins an indented list continuation to its item', () => {
		expect(paragraphs('- item one\n  continues here\n- item two')).toEqual(['item one continues here', 'item two']);
	});

	it('removes the callout type line and keeps the body; toggles work', () => {
		const md = '> [!note] A title\n> Body line one\n> body line two\n\nafter';
		expect(paragraphs(md)).toEqual(['Body line one body line two', 'after']);
		expect(paragraphs(md, { callouts: false })).toEqual(['after']);
	});

	it('keeps plain quotes unless switched off', () => {
		expect(paragraphs('> quoted words\n\nplain')).toEqual(['quoted words', 'plain']);
		expect(paragraphs('> quoted words\n\nplain', { quotes: false })).toEqual(['plain']);
	});

	it('skips tables by default and flattens rows when on', () => {
		const md = '| Name | Role |\n| --- | --- |\n| Ada | Maths |\n\nafter';
		expect(paragraphs(md)).toEqual(['after']);
		expect(paragraphs(md, { tables: true })).toEqual(['Name, Role', 'Ada, Maths', 'after']);
	});

	it('skips code blocks by default', () => {
		expect(paragraphs('before\n\n```ts\nconst x = 1;\n```\n\nafter')).toEqual(['before', 'after']);
	});

	it('types code exactly, keeping indentation, when asked', () => {
		const md = '```py\ndef f():\n    return 1\n```';
		expect(paragraphs(md, { codeBlocks: 'exact' })).toEqual(['def f():\n    return 1']);
	});

	it('types only code comments in comments mode', () => {
		const md = '```js\n// adds one\nconst a = 1;\n# ignore? no, a comment\n```';
		expect(paragraphs(md, { codeBlocks: 'comments' })).toEqual(['adds one ignore? no, a comment']);
	});

	it('copes with an unterminated code fence and a note of only code', () => {
		expect(paragraphs('```\nnever closed')).toEqual([]);
		expect(paragraphs('```\nnever closed', { codeBlocks: 'exact' })).toEqual(['never closed']);
	});

	it('treats a heading-only note as having no paragraphs', () => {
		expect(extractSections('# Title\n\n## Another', opts())).toEqual([]);
	});

	it('excludes inline math even when math is enabled; block math stays skipped by default', () => {
		expect(paragraphs('a\n\n$$\nx^2\n$$\n\nb')).toEqual(['a', 'b']);
		expect(paragraphs('one $$x$$ line\n\n$$y$$\n\nend', { math: true })).toEqual(['one line', 'y', 'end']);
	});

	it('does not treat a hashtag line as a heading', () => {
		expect(paragraphs('#tag at start')).toEqual(['#tag at start']);
	});

	it('keeps unicode: accents, CJK and embedded emoji while dropping standalone decorative emoji', () => {
		expect(paragraphs('Café déjà vu 日本語のテキスト 🎉 done')).toEqual(['Café déjà vu 日本語のテキスト done']);
		expect(paragraphs('A🌍B')).toEqual(['A🌍B']);
	});

	it('normalises to NFC', () => {
		const decomposed = 'café';
		expect(paragraphs(decomposed)).toEqual(['café']);
	});

	it('maps repeated plain paragraphs by occurrence and original UTF-16 offsets', () => {
		const markdown = 'repeat\n\nrepeat';
		const sections = extractSections(markdown, opts());
		const maps = sections.flatMap((section) => section.provenance ?? []);
		expect(maps.map((map) => map.status)).toEqual(['mapped', 'mapped']);
		expect(maps.map((map) => map.spans[0]?.sourceStart)).toEqual([0, 8]);
		expect(maps.map((map) => map.spans[0]?.block.occurrence)).toEqual([0, 1]);
	});

	it('keeps UTF-16 slice offsets distinct from code-point feedback offsets', () => {
		const map = extractSections('A🌍B ok', opts())[0]?.provenance?.[0]?.spans[0];
		expect(map?.practiceEnd).toBe(7);
		expect(map?.feedbackEnd).toBe(6);
	});

	it('maps emphasis, collapsed whitespace and excluded math as separate source contributions', () => {
		const source = '**Geld**   sparen $x$ ist sinnvoll.';
		const section = extractSections(source, opts())[0];
		const map = section?.provenance?.[0];
		expect(section?.paragraphs).toEqual(['Geld sparen ist sinnvoll.']);
		expect(map?.status).toBe('mapped');
		expect(map?.spans.map((span) => source.slice(span.sourceStart, span.sourceEnd)).join('')).toContain('Geld');
		expect(map?.spans.some((span) => source.slice(span.sourceStart, span.sourceEnd).includes('$x$'))).toBe(false);
		expect(map?.spans.some((span) => span.practiceStart > 4 && span.sourceStart >= source.indexOf('$x$') + 3)).toBe(true);
	});

	it('excludes links, wikilinks, and autolinks while mapping surrounding prose in source order', () => {
		const source = 'See [docs](https://example.test) and [[Note|Alias]] and <https://example.org> now.';
		const section = extractSections(source, opts())[0];
		const map = section?.provenance?.[0];
		expect(section?.paragraphs).toEqual(['See and and now.']);
		expect(map?.status).toBe('mapped');
		expect(map?.spans.map((span) => span.practiceEnd - span.practiceStart).reduce((a, b) => a + b, 0)).toBe('See and and now.'.length);
		expect(map?.spans.some((span) => source.slice(span.sourceStart, span.sourceEnd).includes('example.test'))).toBe(false);
		expect(map?.spans.some((span) => source.slice(span.sourceStart, span.sourceEnd).includes('Alias'))).toBe(false);
	});

	it('maps typed heading text and soft lines with original CRLF UTF-16 offsets', () => {
		const source = '# **Titel**\r\nErste\r\nzweite';
		const section = extractSections(source, opts())[0];
		expect(section?.headingProvenance?.status).toBe('mapped');
		expect(section?.headingProvenance?.spans[0]?.sourceStart).toBe(4);
		expect(section?.provenance?.[0]?.status).toBe('mapped');
		expect(section?.provenance?.[0]?.spans.map((span) => source.slice(span.sourceStart, span.sourceEnd)).join('')).toContain('\r\n');
	});

	it('exposes a detectable fallback for unsupported inline syntax', () => {
		const map = extractSections('text <span>unsupported</span>', opts())[0]?.provenance?.[0];
		expect(map?.status).toBe('failed');
		expect(map?.failure).toBeTruthy();
	});

	it('maps composed and decomposed Unicode with explicit source offsets', () => {
		const source = 'café A🌍B';
		const map = extractSections(source, opts())[0]?.provenance?.[0];
		expect(map?.status).toBe('mapped');
		expect(map?.spans.some((span) => span.sourceEnd - span.sourceStart === 2)).toBe(true);
		expect(map?.spans.at(-1)?.practiceEnd).toBe('café A🌍B'.length);
	});

	it('drops entirely read-only paragraphs without inventing typeable text', () => {
		const md = '[Only link](https://example.test)\n\n[[Only Wikilink]]\n\n🎉 🔥\n\nReal prose.';
		expect(paragraphs(md)).toEqual(['Real prose.']);
	});

	it('selects only ad-type fenced prose in Type Block mode regardless of Include toggles', () => {
		const md = [
			'# Context heading',
			'',
			'Ordinary prose stays out.',
			'',
			'````AD-TYPE',
			'# Selected heading',
			'',
			'- Selected list item.',
			'$$x^2$$ Selected formula stays read-only.',
			'````',
			'',
			'~~~ad-type',
			'Second selected block.',
			'~~~',
			'',
			'```ts',
			'const outside = true;',
			'```',
		].join('\n');
		const sections = extractSections(md, {
			...DEFAULT_EXTRACT_OPTIONS,
			headings: false,
			lists: false,
			quotes: false,
			callouts: false,
			tables: false,
			math: true,
			codeBlocks: 'exact',
			typeBlock: true,
		});
		const pieces = sections.flatMap((section) => [section.headingPiece, ...section.pieces].filter((piece) => piece !== undefined));
		expect(sections.flatMap((section) => section.paragraphs)).toEqual([
			'Selected list item.',
			'Selected formula stays read-only.',
			'Second selected block.',
		]);
		expect(pieces.map((piece) => piece.sourceBlock?.kind)).toEqual(['heading', 'list-item', 'paragraph', 'paragraph']);
		expect(pieces.every((piece, index) => piece.extractionOrder === index)).toBe(true);
		expect(pieces.map((piece) => piece.sourceBlock?.sourceStart)).toEqual([
			md.indexOf('# Selected heading'),
			md.indexOf('- Selected list item.'),
			md.indexOf('$$x^2$$ Selected formula stays read-only.'),
			md.indexOf('Second selected block.'),
		]);
	});

	it('keeps ad-type blocks read-only when Type Block mode is off, even when code inclusion is exact', () => {
		const md = 'Before.\n\n```ad-type\nSelected later.\n```\n\n```ts\nconst code = true;\n```\n\nAfter.';
		expect(paragraphs(md, { codeBlocks: 'exact' })).toEqual(['Before.', 'const code = true;', 'After.']);
	});

	it('emits stable piece IDs, monotonic extraction order, and coarse block ownership even when fine provenance fails', () => {
		const source = [
			'# Heading',
			'',
			'Plain <span>html</span> paragraph.',
			'',
			'- list item one',
			'  continuation',
			'',
			'> [!note] Title',
			'> Callout body',
			'',
			'> Quote body',
			'',
			'| A | B |',
			'| --- | --- |',
			'| 1 | 2 |',
		].join('\n');

		const sections = extractSections(source, opts({ tables: true }));
		const section = sections[0];
		expect(section?.headingPiece?.pieceId).toBeTruthy();
		expect(section?.headingPiece?.sourceBlock).toMatchObject({ kind: 'heading' });
		expect(section?.pieces.map((p) => p.sourceBlock?.kind)).toEqual([
			'paragraph',
			'list-item',
			'callout',
			'quote',
			'table',
			'table',
		]);

		const allPieces = [
			...(section?.headingPiece ? [section.headingPiece] : []),
			...(section?.pieces ?? []),
		];
		const orders = allPieces.map((p) => p.extractionOrder);
		for (let i = 1; i < orders.length; i++) {
			expect(orders[i]!).toBeGreaterThan(orders[i - 1]!);
		}
		expect(new Set(allPieces.map((p) => p.pieceId)).size).toBe(allPieces.length);

		// Repeated extraction emits identical IDs and order.
		const again = extractSections(source, opts({ tables: true }))[0];
		expect(again?.headingPiece?.pieceId).toBe(section?.headingPiece?.pieceId);
		expect(again?.pieces.map((p) => p.pieceId)).toEqual(section?.pieces.map((p) => p.pieceId));

		// Coarse block ownership survives failed fine provenance (HTML, list continuation, callout, quote, table).
		const htmlPiece = section?.pieces[0];
		expect(htmlPiece?.provenance.status).toBe('failed');
		expect(htmlPiece?.sourceBlock?.sourceStart).toBe(source.indexOf('Plain <span>'));
		expect(htmlPiece?.sourceBlock?.sourceEnd).toBe(source.indexOf('Plain <span>') + 'Plain <span>html</span> paragraph.'.length);
		const listPiece = section?.pieces[1];
		expect(listPiece?.text).toBe('list item one continuation');
		expect(listPiece?.sourceBlock?.sourceEnd).toBe(source.indexOf('  continuation') + '  continuation'.length);
	});

	it('preserves source block identity for skipped, exact, and comments code and expands literal tabs to four spaces in exact mode', () => {
		const md = [
			'Before.',
			'',
			'```ts',
			'const a = 1;',
			'\treturn a;',
			'```',
			'',
			'```dataview',
			'TABLE file.name',
			'```',
			'',
			'```js',
			'// comment one',
			'const ignored = 1;',
			'```',
			'',
			'After.',
		].join('\n');

		const skipped = extractSections(md, opts({ codeBlocks: 'skip' }))[0];
		expect(skipped?.paragraphs).toEqual(['Before.', 'After.']);
		expect(skipped?.skippedBlocks?.map((b) => ({ kind: b.kind, codeMode: b.codeMode, isQuery: b.isQuery, language: b.language }))).toEqual([
			{ kind: 'code', codeMode: 'skip', isQuery: false, language: 'ts' },
			{ kind: 'code', codeMode: 'skip', isQuery: true, language: 'dataview' },
			{ kind: 'code', codeMode: 'skip', isQuery: false, language: 'js' },
		]);
		const skippedOccurrences = [
			skipped?.pieces[0]?.sourceBlock?.occurrence ?? -1,
			...(skipped?.skippedBlocks?.map((b) => b.occurrence) ?? []),
			skipped?.pieces[1]?.sourceBlock?.occurrence ?? -1,
		];
		expect(new Set(skippedOccurrences).size).toBe(5);

		const exact = extractSections(md, opts({ codeBlocks: 'exact' }))[0];
		expect(exact?.paragraphs).toEqual([
			'Before.',
			'const a = 1;\n    return a;',
			'// comment one\nconst ignored = 1;',
			'After.',
		]);
		expect(exact?.pieces[1]?.sourceBlock).toMatchObject({
			kind: 'code',
			codeMode: 'exact',
			language: 'ts',
			isQuery: false,
			sourceStart: md.indexOf('```ts'),
			sourceEnd: md.indexOf('```', md.indexOf('```ts') + 5) + 3,
		});
		expect(exact?.skippedBlocks).toMatchObject([{ kind: 'code', codeMode: 'skip', isQuery: true, language: 'dataview' }]);

		const comments = extractSections(md, opts({ codeBlocks: 'comments' }))[0];
		expect(comments?.paragraphs).toEqual([
			'Before.',
			'comment one',
			'After.',
		]);
		const commentCodePiece = comments?.pieces[1];
		expect(commentCodePiece?.sourceBlock).toMatchObject({
			kind: 'code',
			codeMode: 'comments',
			language: 'js',
			isQuery: false,
			sourceStart: md.indexOf('```js'),
			sourceEnd: md.indexOf('```', md.indexOf('```js') + 5) + 3,
		});
	});
});
