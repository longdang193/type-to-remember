# Tasks: Exclusive Type Block practice

## P1 — Selection and extraction

- [x] Add the `includeTypeBlocks` Include control to the session bar and plugin
  settings with a default of `false`; preserve existing normal Include
  selections while it is active.
- [x] Select `ad-type` block bodies in source order through the existing fence
  parser and extraction pipeline before chunk construction.
- [x] Gate ordinary paragraph extraction explicitly while Type Block mode is
  active; do not rely on disabling other Include options to exclude prose.
- [x] Treat Type Block contents as prose and preserve their source mapping;
  keep all other note content visible as read-only context.
- [x] Keep nonempty short blocks eligible and show the specified non-blocking
  empty state when no nonempty Type Blocks exist.
- [x] Keep `ad-type` content read-only when Type Block mode is off, including
  when Code inclusion is enabled.

## P1 — Compatibility and verification

- [x] Include effective Type Block eligibility in the existing checkpoint
  compatibility key.
- [x] Add tests for backtick/tilde fences, fence lengths, casing, multiple
  blocks, order, prose matching, read-only context, and settings round-trip.
- [x] Verify checkpoint invalidation and the no-Type-Blocks empty state.
- [ ] Verify supported whole-note Type Block Copy uses the existing paused
  Resume flow and preserves its canonical position.
- [ ] Verify the mode in Obsidian with mixed context and Type Block content.
