# Tasks: Document-aware Inline practice corrections

## Phase 1 — Immediate usability fixes

- [ ] Keep the Inline input overlay transparent in all interaction states;
  preserve caret, IME, and local focus cues.
- [ ] Verify hover/focus paint and active heading visibility in Obsidian using
  computed styles and visible output, not CSS text assertions alone.
- [x] Remove overlapping permanent action labels and expose one accessible
  sentence marker in live practice.
- [ ] Check pending/correct/incorrect readability in default light/dark and
  one installed theme.
- [x] Correct checkpoint Unicode validation independently where feasible.

## Phase 2 — Reliable document rendering

- [x] Emit coarse source-block ownership before simplification, paragraph
  splitting, and chunk merging, alongside stable practice-piece IDs and
  extraction order; retain them through those transformations.
- [x] Preserve eligible code in its source block for Skip, Exact, and Comments
  settings; implement literal whitespace layout and the four-space Tab rule.
- [x] Define code Enter, empty-line, line-completion, and restart behavior;
  add an accessible Restart chunk control in Exact mode; verify the note
  source remains unchanged.
- [x] Keep local fallback usable when fine mapping or block identity is
  unavailable; identify reduced fidelity without inventing source positions,
  duplicating practice text, or losing eligible text.
- [x] Ignore stale renderer callbacks and keep native-render failures local.
- [x] Verify ordinary long paragraphs, unsupported syntax, read-only blocks,
  and completed-document review structure.

## Phase 3 — Click-and-type navigation

- [x] Make one sentence action activate the target, restore input focus, and
  allow immediate typing by pointer or keyboard.
- [x] Rebase focused chunk-piece and provenance offsets so paragraph sentence
  jumps retain their original source block and earlier feedback.
- [x] Keep text before a focused sentence visible in the source document,
  including the pending prefix in the same paragraph.
- [x] Keep the full eligible source document as the presentation source after
  every jump; retain markers, structure, prior feedback, and partial input for
  earlier sentences while leaving skipped ranges pending.
- [x] Render selected list items in the Inline typing surface with sentence
  markers and list structure; retain read-only rendering for unselected items.
- [x] Keep one semantic list item per source item when typing segments or
  visual lines split its text; verify continuation wrapping stays under the
  original bullet.
- [x] Give sentence markers a clearer label and a larger, distinct hit target.
- [ ] Align sentence marker hit targets with their text lines and ensure active
  row clipping does not hide them.
- [x] Remove the visible `Practise from here` and focused-attempt controls and
  the forced Under-mode branch. Reuse internal focused-attempt machinery only
  if it serves the single active-session projection.
- [x] Keep one sequential LineSession projection at a time; before a jump,
  merge typed values, completion states, and counters into canonical range
  progress, then project the selected sentence through the remaining content.
- [x] Preserve partial/completed feedback across forward and backward jumps;
  keep skipped content pending and prevent duplicate unique/chunk credit.
- [x] Exercise sentence 1 → 5 → 2 navigation, unfinished input restoration,
  completed sentence revisit, and all markers remaining available after jumps.
- [x] Define document completion so the final sentence does not complete a
  document with pending required ranges.
- [x] Define chunk restart to clear only the active original chunk's ranges
  and counters while preserving other chunks.
- [ ] Verify interaction end to end: activate marker, check active position
  and focus, type, inspect feedback, and confirm skipped content remains
  pending.

## Phase 4 — Reliable persistence

- [x] Persist non-contiguous completed/partial ranges, stable source identity,
  and the active sentence in the existing checkpoint store.
- [x] Restore non-contiguous ranges and partial input without replaying input;
  verify the sentence 1/2, jump to 6, partial input, close/reopen scenario.
- [x] Persist accurate per-chunk counters and required per-run mistake data;
  do not infer missing history or scheduling credit.
- [x] Define simple older/corrupt checkpoint fallback: restore only reliable
  state, keep missing metrics unknown, and start fresh when safe grading is
  impossible.
- [x] Defer snapshot construction/cloning until flush; retain bounded saves,
  lifecycle flushes, and stale-write fencing.
- [ ] Compare uninterrupted and resumed sessions with corrected mistakes
  across chunks, restart behavior, Unicode, partial input, and burst typing.

## Phase 5 — Integrated acceptance

- [ ] Hide sentence markers and active typing controls in completed-document
  review; verify review does not mutate progress or checkpoint state.
- [x] Replace obsolete scroll-only navigation and global fallback assertions
  with interaction and local-recovery behavior checks.
- [x] Replace obsolete focused-action and result-review fallback assertions in
  `practice-view.test.ts`, and update unsupported-provenance assertions in
  `inline-document.test.ts` to cover extraction-order fallback and stable
  piece-local sentence markers.
- [ ] Verify unsupported provenance handling in `inline-document` and the
  supplied smoke-test document in Obsidian.
- [x] Run targeted automated checks and a short integrated Obsidian smoke
  check; no new browser-testing infrastructure or comprehensive theme matrix.
- [x] Preserve existing Copy, Fade, Hint, Under, Below, matching, chunk
  identity, scheduling, and session-summary behavior.

Phases indicate delivery order, not runtime stages or approval gates. The hover
correction and Unicode validation can proceed independently of document and
progress-model work.
