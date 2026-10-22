# CLAUDE.md — Type to Remember (Obsidian plugin)

## What this project is
An Obsidian plugin that turns a user's notes into typing practice (Monkeytype / TypingTest.com style) so they
retain knowledge through active recall, with spaced repetition, a progress dashboard (heatmap) and random
practice across chosen folders. Plugin id: `type-to-remember`. Display name: "Type to Remember".

## Read this first
Everything about intent, scope and design lives in `initial-details/`. Read in order:
00-README → 01-vision-and-goals → 02-features-and-scope → 03-architecture → 04-typing-modes →
05-data-contracts → 06-content-pipeline → 07-dashboard-and-ui → 08-spaced-repetition →
09-risks-and-loopholes → 10-build-plan → 11-open-questions.
Treat `initial-details/` as the source of truth. If you find a conflict or gap, stop and ask; do not guess.
Also read the .claude/obsdian-cdp-debugging for right current obsidian instruction and requirement, so every code follow the right version.

## Working agreement (important)
1. **Start in plan mode.** Produce a plan for the current phase only (see 10-build-plan). Do not write code until I approve it.
2. **Ask before writing code.** Each phase: propose the plan, list files you will create or change, wait for my go-ahead.
3. **One phase at a time.** Finish, test, summarise, then stop. Never start the next phase unprompted.
4. **Raise open questions** from 11-open-questions.md before the phase that depends on them.
5. If a spec decision looks wrong, say so with reasoning and propose an alternative. Do not silently deviate.
6. Update the docs in `initial-details/` when a decision changes, and note it in `CHANGELOG.md`.

## Tech stack
- TypeScript (strict), Obsidian plugin API, esbuild (standard sample-plugin setup).
- Plain DOM with Obsidian helpers (`createEl`, `setIcon`). No UI framework unless approved.
- Vitest for unit tests of pure logic. No test needed for thin view code in early phases.
- Cross Platform.

## Architecture rules
- Folder layout: `src/core` (pure logic, **no `obsidian` imports**), `src/obsidian` (vault, metadata, settings, commands),
  `src/views` (ItemViews, components), `src/modes` (typing modes), `src/storage`, `styles.css`.
- Layers: content pipeline → typing mode → session summary → storage/stats/scheduling → dashboard. See 03-architecture.
- The **chunk** (in) and **session summary** (out) contracts in 05-data-contracts are fixed. Modes differ internally but must honour them.
- Typing modes have **different core logic** (see 04-typing-modes). Do not force them into one shared matcher.
- Practice views are **read-only**. Never write to a user's note except the explicit opt-in property action.

## Code quality
- Small, named, tested pure functions in `src/core`. Deterministic where possible (inject clock and RNG).
- No `any`. No default exports. Prefer explicit return types on exported functions.
- Handle empty vaults, missing files, renamed or deleted notes, and notes that extract to too little text.
- Commit style: `phase-N: short imperative summary`.

## Commands (fill in once scaffolded)
- `npm run dev` — watch build. `npm run build` — production build. `npm test` — Vitest. `npm run lint`.
- Test in a throwaway vault with the plugin folder symlinked into `.obsidian/plugins/type-to-remember`.

## Definition of done (per phase)
Acceptance criteria in 10-build-plan met, tests pass, no console errors on load/unload, works in light and dark themes,
docs updated, short summary written for me.

## Debug or testing
When doing testing ask for the best model to switch which reduce the token consumption for testing.

## Doc
Make a folder docs/ about the proper documetation for the user to understand how its developed.

## track
Add track/ folder which hold the current progress of the project.

## Github
- author of this project "Anthirayas".
- use git init and first.
- once the plugin is ready to publish its first version, createn a repo and make it as public.

## Do not
- Do not add network calls, telemetry or AI/API dependencies (AI features are optional and later, behind a setting).
- Do not store per-keystroke data. Store one summary per session.
- Do not mix WPM values across typing modes in any trend or score.
- Do not build features outside the current phase.
