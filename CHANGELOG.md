# Changelog

## Unreleased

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
