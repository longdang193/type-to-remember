# Tasks: Inline line mode

- [x] Add Inline as the default for new installations and preserve explicit
  saved Under and Below preferences during settings normalization.
- [x] Resolve Inline to Under the active line for Fade and Hint sessions while
  retaining the saved Inline preference.
- [x] Specify and implement the session snapshot needed to represent completed,
  active, and upcoming lines across chunk boundaries.
- [x] Retain completed character results for normal line completion and
  resize-triggered reflow.
- [x] Add Inline to setting types, normalization, controls, and settings UI
  while preserving existing saved preferences.
- [x] Render the continuous Inline Copy document with stable line identities,
  character feedback, one caret, and no separate visible typing row.
- [x] Keep document nodes and focused input stable across keystrokes, line
  completion, and chunk transitions; update only affected presentation state.
- [x] Implement cursor-following scroll behavior that permits backward review
  and does not react to statistics-only updates.
- [x] Preserve note and section origins without adding separators at every
  internal chunk boundary.
- [x] Preserve keyboard focus, accessibility labeling, mobile input, Unicode,
  and IME composition visibility near the inline caret.
- [x] Confirm chunk restart and session completion do not change unrelated
  chunks, statistics, scheduling, or persisted history.
- [x] Add show/hide review of the completed Inline Copy document in the results
  view using session-local state.
- [x] Validate the behavioral scenarios in automated checks and Obsidian.
- [x] Update maintained user/developer documentation after the behavior and
  settings are finalized.
- [x] Ensure a new session exposes its first document line as active before
  input so the initial caret is anchored at the document beginning.
- [x] Keep DOM caret offsets correct after astral Unicode characters; detect
  wrapped Inline prompts, including Words layout, on initial layout and reflow;
  provide a visible, non-box keyboard focus cue. Keep oversized active tokens
  aligned with the native caret without document-level horizontal overflow.
  Preserve the saved layout preference, add regression coverage, and verify in
  Obsidian.
