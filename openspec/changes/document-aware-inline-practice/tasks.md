# Tasks: Document-aware Inline practice

- [x] Confirm approved first-release scope: whole-note checkpoint identity,
  single-writer ownership, focused-attempt preservation, and supported inline
  target blocks.
- [x] Ship Inline-scoped contrast and caret styling first; verify light/dark
  themes, completed wrong characters, and non-color feedback.
- [x] Emit source provenance alongside extraction/chunking while preserving
  canonical practice text, soft/hard separator rules, chunk IDs, and hashes.
- [x] Map common Markdown transformations for heading and paragraph text,
  including emphasis, link labels, whitespace collapse, excluded inline math,
  and LF/CRLF soft-line normalization; fail detectably for unsupported syntax.
- [x] Cover source spans, normalized spans, synthetic separators, UTF-16
  slicing offsets, code-point feedback indices, repeated text, decomposed
  Unicode, CRLF, and chunks crossing blocks.
- [x] Render source document structure and eligible ranges in place, including
  completed review; add safe note-level Under/Below fallback for unsupported
  renderer, mapping, or caret geometry.
- [x] Run one native Obsidian smoke check for MarkdownRenderer context and
  cleanup, relative links, read-only/eligible math and code blocks, real caret
  geometry, and responsive behavior when Obsidian is available.
- [x] Add stable semantic sentence anchors and segmentation fallback; test
  German abbreviations, Unicode, duplicate sentences, and anchors spanning
  visual lines or practice ranges.
- [x] Add accessible sentence-start Go to sentence controls that change only
  viewport position and preserve progress.
- [x] Add the distinct Practise from here sentence action.
- [x] Add ephemeral focused attempts through the end of selected practice
  content; preserve the main attempt/checkpoint, leave skipped ranges pending,
  and project original chunk results with partial chunks explicitly incomplete.
- [x] Implement versioned whole-note checkpoint export/restore with exact raw
  Markdown and configuration validation, one local writer, and safe corrupt or
  incompatible checkpoint fallback.
- [x] Restore counters, key/weak-word tallies, partial input, character states,
  restart baseline, fixed attempt identity, and active time without replaying
  input or counting offline time.
- [x] Implement bounded-interval/coalesced checkpoint writer primitives with
  serialized writes and stale-save fencing.
- [x] Integrate checkpoints with the practice-view lifecycle: offer Resume /
  Start over, preserve unfinished attempts on close/pause/note or mode switch,
  show nonblocking storage failures, and enforce one active writer per note.
- [x] Freeze a stable final-summary identity and destination time in checkpoint
  state for retries.
- [x] Append that same summary through the existing session log and remove
  checkpoint/temp/backup state only after successful idempotent finalization.
- [x] Preserve existing Copy, Fade, Hint, Under, Below, session summaries,
  chunk identities, and scheduler behavior with regression coverage.
- [x] Verify document fidelity, navigation, checkpoint recovery/failure,
  accessibility, responsive reflow, and completed-document review in automated
  checks.
