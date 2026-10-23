# 06 Content pipeline

Purpose: turn a note into clean, chunked, typeable text. Pure functions, heavily tested.

## Extraction (markdown to typeable text)
Always excluded: YAML frontmatter, HTML comments, `%%` Obsidian comments, embeds (`![[...]]`), horizontal rules, footnote definitions (MVP), dataview/query blocks, empty lines.
Default simplifications:
- `**bold**`, `*italic*`, `~~strike~~`, `==highlight==` become plain text.
- `[[Note|Alias]]` becomes "Alias"; `[[Note]]` becomes "Note"; `[text](url)` becomes "text".
- Task markers `- [ ]` become plain item text; list markers kept as optional prefix setting (default stripped).
- Inline code keeps its text without backticks.
- Callouts: type line removed, body kept (toggle).
- Tables: off by default; if on, each row becomes "cell, cell, cell".
- Math (`$...$`): off by default.
- Headings: typed headings do not count towards chunk size or the minimum note length. A toggle "type headings" (default on in the chunk as a short first line) or "show only as section titles".
- Code blocks: **off by default**. Options: skip, type exactly (preserve indentation, no auto-indent), or type comments only.

Toggles exposed in the pre-session bar: headings, lists, quotes, tables, callouts, code blocks. "All bodies enabled by default" means all prose body text on; code blocks and tables are the exceptions, chosen deliberately.

## Chunking
1. Split by headings first (a chunk never crosses a heading unless merging tiny sections).
2. Within a section, split by paragraph, then by sentence boundary if a paragraph exceeds 80 words.
3. Merge consecutive tiny pieces until at least 30 words (without crossing headings if avoidable).
4. Target 30–80 words, hard cap 120.
5. Each chunk gets `headingPath`, `index`, `contentHash`, `id` (see 05).
6. A note with fewer than the minimum typeable words (default 20) is **not practisable**; show a clear message and skip in pools.

## Display lines (line-by-line mode)
- Break chunk text into lines by word count (5–8), never by pane width, so lines are stable across pane resizes.
- A word longer than ~24 characters (URLs) is its own line, with horizontal scroll if needed.
- Preserve punctuation attached to words.

## Caching and incremental update
- Cache extraction per file keyed by mtime and settings hash.
- Invalidate on `metadataCache.on('changed')`. Keep a lightweight index (path, tags, opt-in flag, chunk ids, typeable word count) for pools and the picker.

## Edits and identity
- Chunk identity is its content hash plus a duplicate ordinal within the note (path is not part of it). Extraction and chunking are versioned (`PIPELINE_VERSION`); bumping it invalidates caches and ids on purpose.
- Chunk identity is its content hash. If a chunk text changes, it appears as a new chunk; old state is kept for a grace period (default 30 days), then pruned.
- Show a small "updated" badge on changed notes in the picker (a note whose typed chunks have since changed; see 07, Phase 4).

## Test list (minimum)
Frontmatter stripping; wikilink alias; nested lists; callouts; tables off and on; code block modes; very long paragraph; single-word paragraph; unicode (accents, CJK, emoji); empty note; note with only code; heading-only note; hash stability on whitespace-only edits.

## Known limits (Phase 1)
- Setext headings (underlined with `===` or `---`) are not recognised.
- Code blocks typed "exactly" keep their indentation in the extracted text, but the line-by-line display collapses whitespace; this is revisited if a code mode is built.
- Comments (`<!-- -->`, `%% %%`) are removed outside code fences; escaped characters lose their backslash inside inline code.
