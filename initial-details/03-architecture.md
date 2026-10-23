# 03 Architecture

## Layers (data flows left to right)
1. **Content pipeline** (shared, pure): note text in, list of chunks out.
2. **Typing mode** (one module per mode, different logic): chunk in, session summary out.
3. **Session summary** (shared contract): one normalised record per session.
4. **Storage, stats, scheduling** (shared): append summaries, compute streaks, heatmap data, due dates.
5. **Dashboard and pickers** (shared UI): reads layer 4, launches layer 2.

Only layer 2 varies per mode. Everything else works from chunks in and summaries out.

## Module map
| Folder | Responsibility | Obsidian imports allowed |
|---|---|---|
| src/core/extract | Markdown to typeable text, rules and toggles | No |
| src/core/chunk | Split into chunks, content hashing | No |
| src/core/match | Matching primitives (char, word, line), normalisation | No |
| src/core/stats | WPM, accuracy, streaks, aggregation | No |
| src/core/schedule | Spaced repetition, weighted random | No |
| src/modes/* | Mode state machines (line-by-line first) | No (DOM in views only) |
| src/obsidian | Vault reading, metadata cache, events, settings tab, commands, menu hook | Yes |
| src/storage | Settings, monthly session logs, note index, migrations | Yes (adapter) |
| src/views/stages | A stage per typing style (line, word box): draws the prompt and reads input behind one `Stage` contract | Yes |
| src/views | Practice view (the shared frame), home page (Overview, Practise, Queue), right-sidebar note panel, components (incl. a virtualised tree) | Yes |
| src/core/queue | Parsing `queue`/`queue_repeat`, repeat dates, queue state and ordering (activity-agnostic) | No |
| src/core/picker | Tree, headings, selection, status, search, rename remapping and time slicing for the picker | No |

## Obsidian integration points
- `ItemView` subclasses registered with `registerView` for Practice and Dashboard; note panel as a right-sidebar view; Practise and Queue are tabs of the home page.
- Ribbon icon and commands for: start on current note, open dashboard, random practice.
- Three-dot menu: `workspace.on('file-menu')`, add item when `source === 'more-options'`.
- Opt-in detection via `metadataCache` (frontmatter, tags). Listen to `metadataCache.on('changed')`, `vault.on('rename'|'delete')`.
- Notes read with `vault.cachedRead`. Index built once and updated incrementally.
- Theme: CSS variables only. Prompt text uses `--text-faint`/`--text-muted`; correct uses `--text-normal`; errors `--text-error`.

## Key technical decisions
- **Mode state machines are pure** (inputs: events plus clock; outputs: state). Views render state. This makes modes testable without the DOM.
- **Clock and RNG are injected** for deterministic tests.
- **Input capture**: a real focused input element per active line (line-by-line); hidden input for inline mode later. Stop event propagation only while focused so Obsidian hotkeys still work elsewhere.
- **Identity of chunks**: content hash of normalised chunk text plus note path. Progress follows hash, so edits mark only changed chunks as "updated".
- **Sync safety**: append-only monthly session files with unique session ids, merged on load; never rewrite history in place.
- **Performance**: cache extraction results per file mtime; lazy-load dashboard data; no full-vault scans on click.
