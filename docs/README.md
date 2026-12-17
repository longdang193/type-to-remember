# Developer documentation

How Type to Remember is built. The design intent lives in `../initial-details/`; this explains what exists.

## Layout
| Folder | What it holds |
|---|---|
| `src/core` | Pure logic, no `obsidian` import: `extract`, `chunk`, `match`, `stats`, shared `types.ts` and `defaults.ts` |
| `src/modes/line` | The line-by-line state machine (pure; clock, id and timezone are injected) |
| `src/storage` | Safe JSON files, the per-device session log, migrations, an in-memory adapter for tests |
| `src/obsidian` | Vault reading (read-only, cached), device id, adapter wrapper |
| `src/core/stats` | Pure statistics: calendar maths, daily totals, streaks, calendar grid, formatting |
| `src/views` | The practice view and the dashboard (render state, forward input) |
| `src/main.ts` | Registers the view and the "Start on current note" command |

## How a practice session flows
1. The command passes the active note's path to a new practice tab.
2. `NoteChunks` reads the note with `cachedRead` and runs `extractSections`, then `chunkSections`. Results are cached per modification time, options and pipeline version. Extraction and chunking also carry source provenance for eligible ranges; canonical practice text, chunk IDs and hashes remain unchanged.
3. The view builds a `LineSession` and renders the active line or the source-aware Inline Copy document. The document keeps Markdown block order and displays excluded or unselected content read-only. Eligible ranges use the existing matching and feedback path. Sentence navigation changes only the viewport; focused sentence practice runs as a separate ephemeral attempt and does not complete skipped ranges.
4. Whole-note Inline Copy can save an unfinished checkpoint separately from completed session history. Checkpoints include source/config compatibility and restore session and key statistics without counting offline time. Other scopes and modes keep their existing lifecycle without durable resume.
5. Explicit Finish or natural completion freezes one summary identity, which `SessionLog` appends to `sessions/YYYY-MM.<deviceId>.json`; successful append then clears the checkpoint. Closing, pausing, or switching away from an unfinished supported attempt saves its checkpoint rather than recording a completed session.

Notes are never written to.

## Testing
- `npm test` runs the unit tests (pure logic and storage).
- Real-app testing uses an isolated Obsidian: `npm run vault:create`, `npm run debug:launch`, then `npm run debug -- status | eval "<js>" | reload | console | viewport 700x800 | viewport-reset | screenshot | stop`. It uses its own profile and a scratch copy of the test vault, never your real vault. `OBSIDIAN_BIN`, `OBSIDIAN_DEBUG_DIR`, and `OBSIDIAN_DEBUG_PORT` override the app executable, scratch folder, and debugging port. Windows installs under `%LOCALAPPDATA%\Programs\Obsidian` and `%LOCALAPPDATA%\Obsidian` are detected automatically; otherwise the launcher resolves `Obsidian.exe` through PATH.

## Decisions that differ from the first draft of the specs
See `../CHANGELOG.md`. In short: chunk ids are content hash plus ordinal; session files are per device; `recallScore` is null at levels 1–2; atomic writes avoid `adapter.rename` because it cannot overwrite.

## Practise tab data flow
`NoteIndex` finds opted-in notes through the metadata cache (only after the Practise tab is first shown) and keeps them current from vault events. Their chunks load in the background in short slices (`runSliced`), visible rows first. `buildRows` turns the folder tree, the expanded set, search, filter, selection and the practised map into the flat list of rows; `VirtualTree` draws only the rows in view. Status (new or updated) compares chunk ids against the ids typed in qualifying sessions, following renames through the `AliasLog`. The practice view resolves a `SelectionSpec` back into chunks with `resolveSelection`.

`node scripts/vault-synthetic.mjs [notes]` builds a large throwaway vault in `dev/synthetic`; `npm run debug:launch -- --synthetic` opens it.

## Dashboard data flow
Sessions are written by `SessionLog` (one file per device per month). `SessionHistory` reads every month lazily and caches it; it is invalidated when this device saves a session and by the refresh button or tab focus. `dailyTotals` turns qualifying sessions into per-day totals, `buildHeatmap` lays them out in weeks, and the streak functions work on the set of practised days. All of this is pure and tested; the dashboard view only renders it.

`node scripts/seed-sessions.mjs <expected.json> [--heavy]` writes a deterministic history into the scratch vault and the values to compare against, computed independently of the plugin code.

## Queue data flow
`QueueService` scans the frontmatter of every note (`parseQueue`), reads the plugin's `QueueLog` events and the session history, and asks `computeQueue` for each note's state (waiting, resting or done) and the order. Notes it has not seen queued get an `entered` event, and notes whose every chunk was typed get a `finished` event (and, if enabled, the status properties). Add, remove, skip and queue-again are explicit actions. Everything that decides state is pure and tested in `src/core/queue`.

## UI checks
`scripts/ui-audit.js` is an in-page audit: run it with `node scripts/debug.mjs eval "$(cat scripts/ui-audit.js)"` in the scratch app (light or dark; `viewport WxH` emulates a responsive viewport). It opens each home tab and reports elements marked `ttr-hidden` that are still displayed, table rows with stray children, controls without an accessible name, elements spilling out of the page column, and text below WCAG AA contrast. Styles are scoped under `.ttr-ui`; a shared base button style applies to every plugin button except calendar cells and icon buttons, and component styles (chips, tabs, links, the primary button) override it by coming later with equal specificity.

## Random practice data flow
`RandomService` lists every note with its tags and opt-in state (`poolNotes`), and `buildPool` applies the filter (exclude wins) and the minimum length. `drawRandom` asks `pickNote` for a note by the chosen mode, loads only that note's chunks, and takes some of them with `takeChunks`, until there are enough. The result is an ordinary `SelectionSpec` with `chunkIds` and `source: "random"`, which the practice view runs like any selection. Weighted and neglected-first read `noteHistory` (last practice and accuracy per note, following renames) until the Phase 6 scheduler replaces it. The shuffle bag's seen notes are kept per device in `RandomBagStore`. Everything that decides what is drawn is pure, takes an injected random source, and is tested in `src/core/random`.

## Schedule data flow
`ScheduleService` replays every session (`replaySessions`, oldest first) through the `Scheduler` (`sm2`) to get each chunk's ease, interval, due day and lapses. Only chunks the notes still have are considered (`currentIds`, loaded for notes that have a schedule). `dueChunks`, `weakChunks`, `dueByNote` and `noteStrength` are pure functions over that state and the day. Nothing is written: sessions are the record, so devices that have synced agree. The practice view records `completed`, the level and (at Hint) the recall score; `suggestLevel` looks at the worst grade of a note's last sessions at the level. Random weighting and the queue's `auto` repeat read the same service.

## Typing styles
`PracticeView` is the frame: it loads the chunks, creates a session with `createTypingSession(style, ...)`, owns the options bar, stats row, pause overlay, results and saving, and hands the prompt and the input to a `Stage` (`LineStage`, `WordStage`). A stage draws the prompt or continuous Inline document, updates presentation feedback, and forwards input; the session (`src/modes/<style>/session.ts`, pure and tested with a fake clock) decides what is right, when a line or word locks, and what the summary says. The completed Inline Copy document can be rendered read-only in the results view from session-local state. Adding a style means a session, a stage and an entry in the two factories (`src/modes/factory.ts`, `src/views/stages/index.ts`).
