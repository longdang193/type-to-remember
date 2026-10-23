# 10 Build plan

One phase at a time. Plan first, get approval, build, test, summarise, stop.

## Phase 0 — Scaffold
Standard Obsidian plugin template (TypeScript, esbuild), Vitest, lint, folder layout from 03, `manifest.json` (`isDesktopOnly: true`),
CHANGELOG, throwaway test vault instructions.
**Accept:** plugin loads and unloads cleanly; a "hello" command works; `npm test` runs; layout matches 03.

## Phase 1 — Content pipeline, line-by-line mode (level 1), session logging
Extraction, chunking, hashing, matching primitives, line-by-line state machine, practice view, live stats, results, session summary written to monthly file.
**Accept:** from any note, a user can type a chunk and see stats; summaries are written and re-read correctly; all pipeline and matching tests in 06 and 04 pass; notes are never modified.

## Phase 2 — Trigger, pre-session bar, settings, opt-in
Three-dot menu item and commands, pre-session bar with presets and toggles, settings tab, opt-in via property/tag/menu action.
**Accept:** presets change session behaviour; toggles change extracted text; opt-in works all three ways; theme variables only.

## Phase 3 — Dashboard and heatmap
Dashboard view, header strip, heatmap with metric and range toggles, tooltip, day drill-down, streak logic with day-start and qualifying rules.
**Accept:** heatmap matches logged sessions across month boundaries; qualifying and day-start rules tested; no hard-coded colours.

## Phase 4 — Picker (redesigned: home Practise tab, right note panel, queue)
Tree of opted-in notes and headings, search, multi-select, filters, badges. Redesigned after owner feedback: no left sidebar; Practise tab on the home page, right-sidebar note panel for the current note, one practice tab, auto-pause when hidden, and a note-level queue driven by `queue` and `queue_repeat` properties.
**Accept:** multi-select launches a combined session; renames and deletions handled; handles 5,000-note vault responsively.

## Phase 5 — Random practice
Folder include/exclude, tags, presets, four random modes, live pool size.
**Accept:** exclude wins; empty-pool message; presets survive folder rename; random sessions logged like any other.

## Phase 6 — Spaced repetition and levels 2–3
Scheduler interface plus SM-2 style implementation, due list, note strength, Fade and Hint levels in line-by-line mode, level suggestions.
**Accept:** grading table in 08 covered by tests; due dates survive restart and sync merge; level 1–2 grade cap enforced.

## Phase 7a/7b/7c — Typing styles (owner request, before the chat mode)
7a: frame/stage split and the Word box (built). 7b: Race, merged with the Inline mode of Phase 8. 7c: Key drill and keyboard view. The chat mode and levels 4–5 follow.

## Phase 7 — Chat / bottom input mode, levels 3–5
Mode 3 state machine, word-level diff, cloze via heuristics, compare view, `wpmKind = "estimated"`.
**Accept:** same summary contract; scheduler accepts chat summaries; diff tests including punctuation and case settings.

## Phase 8 — Inline (Monkeytype) mode
Hidden input, character state machine with word boundaries, levels 1–2, IME handling.
**Accept:** no hotkey conflicts; composition events handled; summary contract honoured.

## Phase 9 — Polish and extras
Mistake replay, mix mode, zen mode, topic heatmap, stats export, accessibility pass, performance pass, optional AI helpers (behind setting), mobile investigation.

## Per-phase checklist
Plan approved; tests written for pure logic; no console errors; works in light and dark; data files migrate; docs and CHANGELOG updated; summary delivered.

_Phase 5 built; see CHANGELOG. Random lives on the home page as a Random tab._

_Phase 6 built; see CHANGELOG. The schedule is derived from sessions, so there is no chunk-state file._
