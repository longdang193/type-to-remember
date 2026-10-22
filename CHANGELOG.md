# Changelog

## Unreleased

### Phase 2 — Trigger, pre-session bar, settings, opt-in
- Settings: flat, validated settings (`src/core/settings.ts`) kept in `data.json` behind a shared `SettingsStore`; declarative settings tab (session, content, matching, streaks).
- Pre-session bar in the practice tab: length presets (15, 30, 60, 120 s; 25, 50, 100 words; no limit) and content toggles (headings, lists, quotes, tables, callouts, code), collapsible, with a gear for the matching options. It edits the same settings as the settings tab.
- Time presets show a countdown; word presets show words against the target.
- Opt-in by property `type-to-remember: true`, tag `#remember`, or the menu action; the action (menu or "Opt in current note" command) is the only place the plugin writes to a note.
- Three-dot menu items: "Type to remember" and, for notes not yet opted in, "Add to type to remember".
- Debug script: `type` and `key` commands that send real key events.
- Decisions: bar and settings tab share one set of settings; key rebinding deferred to Phase 9; practising does not require opt-in; "Add to type to remember" is lower case to satisfy the sentence-case lint.
- Open for Phase 6: toggling content options changes chunk boundaries and ids, so decide which sessions feed the scheduler.

### Phase 1 — Content pipeline, line-by-line mode (level 1), session logging
- Content pipeline (pure, in `src/core`): frontmatter, comments, embeds and query blocks removed; inline Markdown simplified; headings, lists, quotes, callouts, tables, maths and code-block modes; chunking to 30–80 words (hard cap 120); content hashing; 5–8 word display lines.
- Matching primitives with forgiving rules (case, smart quotes and dashes, punctuation, NFC).
- Line-by-line state machine (pure, injected clock): timer on first keystroke, pause, restart chunk, time and word presets, partial progress, weak words.
- Practice view (read-only) with live stats, pause overlay and results screen; command "Start on current note".
- Session summaries written to per-device monthly files and merged on load; safe writes with `.bak` and `.corrupt` recovery.
- 147 Vitest tests.
- Known limits: header inside the practice tab stays "Type to remember" (tab title is correct); Setext headings are not recognised; preset and matching settings use defaults until Phase 2.

### Phase 0 — Scaffold
- Plugin scaffold: TypeScript (strict), esbuild, Vitest, ESLint (`obsidianmd`), stylelint.
- `manifest.json` (`isDesktopOnly: true`, `minAppVersion` 1.13.4), MIT licence.
- Folder layout from `initial-details/03-architecture.md`.
- "Say hello" placeholder command (removed in Phase 1).
- Dev scripts: `vault:create`, `debug:launch`, `debug` (isolated Obsidian driven over CDP).

### Decisions recorded
- `src/main.ts` and `eslint.config.mts` are the only allowed default exports (Obsidian requires it for the plugin class).
- Chunk `id` becomes content hash plus duplicate ordinal (not note path), so renames keep progress. Contract in 05 to be updated in Phase 1.
- Session logs are per device: `sessions/YYYY-MM.<deviceId>.json`, merged by `sessionId` on load.
- `recallScore` is `null` at levels 1–2 (not 0).
- `adapter.rename` fails when the destination exists (verified on macOS, Obsidian 1.14.4), so atomic writes use write-temp, copy to `.bak`, then write the target.
