# Changelog

## Unreleased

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
