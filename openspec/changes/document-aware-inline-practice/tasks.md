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
- [ ] Preserve eligible code in its source block for Skip, Exact, and Comments
  settings; implement literal whitespace layout and sentence-navigation Tab
  behavior while retaining the four-space tab representation.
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

- [x] Make one sentence action activate the target and focus the real input
  by pointer or keyboard. Visible caret placement and live typed feedback have
  separate open acceptance tasks below.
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
- [ ] Preserve partial/completed feedback in the rendered source after live
  typing, corrections, and forward/backward jumps; stale canonical snapshots
  must not delay or omit character feedback.
- [ ] Exercise sentence 1 → 5 → 2 navigation, unfinished input restoration,
  completed marker refusal, and pending markers remaining available after jumps.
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
- [ ] Restore non-contiguous ranges and partial input without replaying input;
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
- [x] Run targeted automated checks and a short Obsidian smoke check for
  document structure and navigation; no new browser-testing infrastructure or
  comprehensive theme matrix.
- [ ] Preserve Copy, Fade, Hint, matching, chunk identity, scheduling, and
  session-summary behavior; normalize Under/Below Line positions to Inline.

Phases indicate delivery order, not runtime stages or approval gates. The hover
correction and Unicode validation can proceed independently of document and
progress-model work.

## Phase 6 — Caret and uninterrupted typing follow-up

The consolidated review of `1d17f8d` and `86ac1cd` reports visible caret,
feedback, and paragraph-to-list interaction problems. The reported causes are
static-analysis findings; verify the user-visible outcomes in Obsidian.

### P0 — Correct caret, feedback, and progression

- [ ] Show the visual caret at the canonical next character immediately after
  activating a sentence, even when the real input value is empty; handle the
  document endpoint and IME without losing keyboard input.
- [x] Keep one focusable input available as the active sentence changes; do
  not depend on reparenting it beside character spans to place the caret.
- [x] Apply current typing and backspace states to existing canonical
  character spans immediately without rebuilding the whole document for each
  keystroke or adding another progress store.
- [x] Automatically advance across only synthetic separators known to join
  distinct eligible source blocks or list items. Preserve ordinary word
  spaces and exact-code whitespace; structural advancement adds no keystrokes,
  mistakes, or accuracy credit.
- [x] Keep input and practice state functional when a source character mapping
  is unavailable; retain eligible text and progress, use or omit the visual
  caret locally, and recover when mapping becomes available.

### P1 — Resolve boundaries and keep the document readable

- [x] Resolve shared line and segment boundaries toward the next eligible
  character, handle the true endpoint, and use consistent Unicode character
  offsets.
- [x] Keep paragraph segments inline for natural wrapping without changing
  wrapping when a sentence becomes active; preserve list-item grouping and
  exact-code logical lines.
- [x] Keep sentence markers aligned and accessible without covering
  punctuation or being clipped; replace the document-aware Inline violet
  row-start indicator with a subtle active-sentence underline and separate
  character caret.
- [ ] Verify wrong-character cues remain visible with the underline and keep
  other practice-mode focus styling unchanged.

### P2 — Reduce navigation churn

- [ ] Keep the document stage and real input mounted during ordinary typing,
  sentence selection, and automatic progression; update caret, underline,
  feedback, and markers in place. Recreate them only when the source document,
  extraction configuration, or practice session changes.

### Regression proof

- [x] Add targeted tests for empty-input caret targets, boundary and Unicode
  positions, immediate typed/backspace feedback, structural auto-advance,
  mapping failure, and paragraph wrapping. Do not add a browser-test framework
  solely for these cases.
- [x] In Obsidian, activate the “See the other protocol for contrast” marker
  and confirm the caret appears before `S`; type `See` and backspace while
  confirming immediate feedback and retained input focus.
- [x] Type continuously from the paragraph through the three list items and
  into the following paragraph without entering invisible separators; confirm
  ordinary word spaces remain required and excluded code/math/quotes remain
  visible but untyped.
- [ ] Verify marker alignment, active-sentence underline across wrapped text,
  natural paragraph wrapping, Unicode caret placement, and no obscured or
  clipped punctuation in the regression note.

## Phase 7 — Coherent checkpoints and whole-document completion

The review of `a56ae734` reports static source hazards; tests and Obsidian
runtime behavior were not verified in that review. Keep these tasks open until
the behavior is reproduced or ruled out and the regression checks pass.

### P0 — Preserve coherent progress and finish only the document

- [x] Ensure a deferred checkpoint never combines a captured LineSession with
  offsets or focused-attempt metadata from a later projection.
- [x] Capture the outgoing projection before navigation and replace pending
  deferred work with the latest coherent current state.
- [x] Retain dirty progress after a failed storage write and retry it on the
  next ordinary save or lifecycle flush without an aggressive retry loop.
- [x] Use one whole-document completion decision for input completion and
  timer transitions; a finished projection cannot finish the full Inline
  document while required ranges remain pending.
- [x] Find unfinished content by actual retained range coverage, including
  fragmented/overlapping ranges and sentences spanning multiple chunks;
  unresolved mapping must not count as completion.
- [x] Advance to later unfinished content, then wrap to the earliest
  unfinished content when no later pending range remains.
- [ ] Keep completed sentence markers visible but disabled and reject stale
  activations; pending and partial markers remain usable and restore partial
  input.

### P1 — Correct Inline spacing and code navigation

- [x] Remove padding, border, and extra word spacing at internal paragraph
  and list typing-segment boundaries; reserve navigation gutter once per
  semantic block.
- [x] Keep code navigation markers visible in short code blocks; reserve the
  marker gutter and retain horizontal scrolling styles for long code lines.
- [x] Determine multiline exact-code completion from every eligible line,
  not only the first non-empty typing segment.
- [x] Retain the mounted document stage and input during navigation where
  practical, without delaying correctness or focus recovery.

### Regression proof

- [x] Reproduce the final-sentence/deferred-save/navigation race; verify there
  is no invalid-checkpoint error and close/reopen restores completed and
  partial progress.
- [x] Force a checkpoint write failure in the writer test, then verify the next
  explicit flush retries the latest coherent progress without a retry loop.
- [ ] Complete out of order within a document; verify input completion
  advances to unfinished content and shows results only after required
  content is complete. A configured time/word limit ends a limited exercise
  with partial progress and no false document-completion credit.
- [ ] Verify a completed marker is disabled and stale activation leaves the
  active sentence unchanged; verify partial markers restore input.
- [x] Verify retained range coverage handles overlap, fragments, and
  cross-chunk sentences without treating unresolved mapping as complete.
- [x] Verify paragraph/list word spacing at segment boundaries and marker
  visibility in the scratch note; verify multiline exact code in automated
  tests.
- [ ] In Obsidian, verify long code lines remain horizontally scrollable and
  cross-chunk completion/resume works through the full workflow.
- [ ] Verify stage and input continuity during sentence navigation in
  Obsidian.

## Phase 8 — Unified completion, matching, and keyboard navigation

The static review of `1264d55` identifies new behavioral requirements and
conflicts with the former Tab-as-indentation/restart and alternate Line
position contracts. The review did not run tests or reproduce the issues in
Obsidian; verify the user-visible outcomes before closing runtime acceptance.

### P0 — Make completion and recovery consistent

- [ ] Use typing-engine accepted progress as the single sentence-completion
  rule for markers, mouse/keyboard activation, and automatic progression,
  including accepted errors when Stop on error is disabled.
- [ ] Skip completed sentences as sequential typing reaches them inside an
  active projection, preserving canonical progress and continuing at the next
  unfinished sentence without replay.
- [ ] Immediately update only affected marker state on completion/reset; give
  completed markers muted disabled styling with no interactive hover paint.
- [x] When required canonical progress remains but an anchor cannot be
  resolved, continue at the first unfinished canonical position; unresolved
  or partially resolved ranges must not count as complete.

### P0 — Use Inline and sentence navigation consistently

- [x] Remove Under/Below Line-position selectors and internal fallback modes;
  normalize legacy saved preferences to Inline without a dialog. Preserve
  Copy, Fade, Hint, and Words/Race behavior.
- [x] Make Tab navigate to the next unfinished sentence and Shift+Tab to the
  previous unfinished sentence, skipping completed sentences and restoring
  partial input/feedback through the existing activation path, based on the
  current canonical caret position.
- [x] Keep manual navigation at the current position when no unfinished
  sentence exists in that direction; retain automatic wrap to earliest
  unfinished content.
- [x] Intercept sentence-navigation keys only while the practice input is
  active and outside IME composition. Restore normal focus traversal while
  paused. Remove Tab restart and code-indentation behavior; expose an explicit
  Restart chunk control in Inline practice.
- [x] Preserve Copy, Fade, and Hint presentation in Inline and block-local
  fallback; Hint fallback must not reveal concealed answer text.
- [x] Keep the stage and real input mounted during ordinary typing, sentence
  selection, and automatic progression; recreate them only for source,
  extraction-configuration, or session changes.

### P1 — Preserve matching semantics and checkpoints

- [x] When Strict punctuation is off, consume prose punctuation as optional
  expected characters while distinguishing source-consumed characters from
  real typed activity in canonical state and checkpoints; use neutral feedback
  and accept optional or extraneous typed punctuation deterministically.
- [x] Ensure punctuation typed after the final required character cannot be
  inserted into the next sentence; handle punctuation-only ranges without
  keystrokes or typing, accuracy, mistake, or scheduling credit.
- [x] Keep word-separating spaces required across internal typing-line splits,
  resizing, and visual wrapping; treat prose line breaks as ordinary word
  separators without requiring Enter.
- [x] Keep punctuation required when Strict punctuation is on and keep exact
  code punctuation/whitespace required regardless of that setting.
- [x] Define checkpoint pipeline compatibility for the changed default
  lenient-punctuation semantics; use the existing version mechanism and start
  a fresh attempt when old state cannot be restored safely.

### Regression proof

- [ ] Test Stop on error on/off completion agreement across marker state,
  mouse/keyboard activation, and automatic progression; test immediate marker
  refresh after completion and reset, plus skipping completed sentences within
  a projection.
- [ ] Test unresolved and partially resolved sentence anchors with unfinished
  canonical practice, including continued typing without a finished-projection
  dead end.
- [x] Test legacy Under/Below preference normalization and verify no Line
  position selector or Under/Below fallback remains.
- [ ] Test Tab/Shift+Tab through pending, partial, and completed sentences,
  boundary behavior, current-caret behavior after automatic progression,
  paused focus traversal, IME composition, partial-input restoration, and
  explicit chunk restart.
- [x] Test punctuation omitted or entered, backspace across optional
  punctuation, punctuation-only sentences, Unicode letters, required word
  spaces across line splits and resizing, prose line breaks, punctuation after
  sentence completion, checkpoint resume, Strict punctuation, and exact-code
  matching.
- [ ] Verify Words and Race continue to follow the shared punctuation setting
  where applicable.
- [x] Verify timed and word-count exercises terminate at their configured
  limits without false document-completion credit.
- [ ] Verify Copy, Fade, and Hint, including masked Hint fallback, in Obsidian.
- [x] Verify the document stage and input remain mounted and focused through
  ordinary typing, navigation, and automatic progression.
- [ ] Run targeted automated checks and verify the full interaction in
  Obsidian; the review itself did not execute either.

## Phase 9 — Close the inline review findings

The reviews of `e0f9263` identify a premature successful return in the
sentence-completion loop and risks in progress reconciliation, automatic
skipping, Resume, Unicode feedback, and read-only content. These are source
findings; the reviewed reports did not verify them in Obsidian. Reopened
completion and restoration tasks above are consolidated into this acceptance
phase.

### P0 — Completion, progress, and Resume

- [ ] Check every required character in every anchor range before reporting
  completion; test one-character/one-word prefixes with Stop on error on and
  off, plus fully typed wrong text with both settings.
- [ ] Reconcile the outgoing projection's actual edited interval as an
  authoritative replacement: delete/trim superseded partial overlap only
  inside that interval, preserve neighboring completed progress, ignore empty
  untouched projections, and keep genuine completion until explicit restart.
- [ ] Restore corrected prefixes from the reconciled coverage; verify an older
  broad `Congestiox` range cannot revive deleted `ox` after restoring the
  latest `Congesti` prefix, navigation, and close/reopen.
- [ ] After each input event in an unfinished sentence, verify a later
  completed sentence cannot trigger a jump; after the current sentence
  completes, verify normal skipping resumes.
- [ ] Keep checkpoint loading paused until Resume; prevent timer, Tab/Shift+Tab,
  and marker activation from advancing a pending choice. Preserve checkpoint
  and active time when the learner waits or closes without choosing.
- [ ] Restore by original chunk identity and canonical offset, not visual line
  index; fall back to the earliest unfinished content for completed,
  excluded, unresolved, or end-of-document positions with gaps, while keeping
  still-valid partial progress when its visual anchor is unavailable.
- [ ] Verify Start over uses the existing explicit confirmation and affects
  only the selected attempt; test effective extraction compatibility without
  invalidating checkpoints for inactive settings.

### P1 — Source feedback and read-only content

- [x] Advance source feedback offsets using expected source-character UTF-16
  widths; test a mistyped supplementary character followed by visible text.
- [x] Keep formulas, link labels, wikilinks, autolinks, decorative emoji/icons,
  images, and embeds visible but read-only at leading, internal, trailing,
  and whole-paragraph positions. Preserve separators, sentence boundaries,
  relative link context, and local fallback without duplicate source text.
- [x] Verify Include Maths cannot make formulas typeable in Inline/Type Block;
  it is not shown as active in those modes, exact-code content remains literal,
  and symbol exclusion is limited to recognized decorative elements.
- [x] Restore neutral feedback for auto-consumed punctuation after navigation
  and checkpoint Resume without typing credit.
- [x] Run focused automated regressions for typing, corrections, navigation,
  rendering, focus, and paused Resume.
- [ ] Verify typing, corrections, navigation, rendering, focus, and paused
  Resume in Obsidian.

The independent P1 Type Block setting and its extraction tasks are specified in
`openspec/changes/exclusive-type-block-practice`; those tasks remain separate
from the P0 inline corrections.

## Phase 10 — Reconcile inline completion and retained progress

The static review of `fc904f1` finds the earlier premature-success control flow
still present and identifies source-level risks in marker synchronization,
sequential capture, live-vs-retained precedence, automatic skipping,
whole-document required coverage, and Resume position selection. The review did
not reproduce the combined Congestion navigation sequence in Obsidian. Treat
runtime symptoms as unconfirmed until the interaction checks below are run.

### P0 — Use one complete and current progress decision

- [x] Remove successful early returns from per-character sentence validation;
  return complete only after every required character in every anchor range
  has accepted coverage. Missing input remains incomplete with Stop on error
  both on and off.
- [x] Synchronize reused sentence marker disabled state after render,
  navigation, input, restore, and restart independently from character-span
  change detection. Avoid rebuilding the document solely to refresh markers.
- [x] Capture actual edited intervals throughout the outgoing projection,
  including sentences reached sequentially after initial marker selection;
  leave untouched pending/restored suffixes unchanged and preserve completed
  neighboring ranges.
- [x] Prefer current edits over old partials inside the edited interval,
  including shorter/backspaced values and deletion to empty. Retain old partial
  coverage only outside that interval and keep completed progress until restart.
- [x] Base automatic skipping on the sentence at the actual canonical caret;
  a later completed sentence cannot skip an unfinished current sentence.
- [x] Use the shared required-character policy for whole-document completion:
  require word spaces and exact-code whitespace, ignore consumed structural
  separators and excluded content, and keep unresolved required text typeable.
- [x] Restore Resume from original chunk identity and canonical offset, using
  sentence ID only as a hint; if unavailable or complete, choose the earliest
  unfinished eligible position and retain valid partial progress.

### Regression proof

- [x] Add targeted tests for one-character and one-word prefixes, Stop on error
  both on/off, missing and incorrect characters, and full sentence completion.
- [x] Test that a reused disabled marker becomes enabled when its current
  completion predicate becomes false without changing character spans; verify
  completion/reset refreshes it immediately.
- [x] Test sequential completion and partial `Congestion` capture followed by
  navigation, Backspace/delete corrections, navigation, and checkpoint resume.
- [x] Test that a later completed sentence cannot trigger automatic skipping
  while the sentence at the current canonical caret is unfinished.
- [x] Test whole-document completion with required interword spaces,
  auto-consumed structural separators, excluded content, unresolved anchors,
  and configured timed/word-count limits.
- [ ] Test Resume after sequential progress beyond the originally selected
  sentence, plus unavailable, excluded, and already-complete saved positions.
- [ ] In Obsidian, reproduce the fresh-note Congestion scenario with Stop on
  error on/off: type `Congestion`, navigate away and back, confirm marker,
  prefix feedback, caret, and partial input; then complete it and verify marker
  state. Also reach the sentence sequentially and verify checkpoint Resume.

The review is static evidence: it did not run tests or reproduce the combined
runtime sequence. Keep these tasks open until automated and Obsidian checks
establish the outcomes.

## Phase 11 — Unify progress ownership and active position

The static review of `333135a` confirms that the earlier character-loop and
stale-marker defects were fixed, but identifies new source-level hazards in
active chunk indexing, feedback precedence, unresolved range handling, and
document completion. CodeGraph inspection confirms those code paths. The
review did not execute automated tests or reproduce the complete Congestion
list-item sequence in Obsidian; the exact combined runtime trigger remains
unconfirmed.

Follow-up regression coverage also found that sequential typing from a sentence
selected mid-line reused a stale caret offset when continuing onto the next
visual line. The transition now starts at the first untyped character on that
line while retaining earlier gaps as pending.

### P0 — Correct the session's active position and progress authority

- [ ] Report the active run's original `chunkIndex` independently from
  `chunksDone`; audit every consumer so counts are not used as document
  positions.
- [ ] When a run completes, select the next unfinished run by its actual run
  state, including restored sessions with later completed chunks; do not use
  the number of completed runs as an array index.
- [ ] Move sentence navigation within the existing `LineSession` while
  retaining the mounted document, focus-managed input, per-chunk counters, and
  session identity. Keep checkpoint serialization for durable Resume rather
  than in-memory caret movement.
- [ ] Resolve current edits, retained partial/completed state, auto-consumed
  characters, and pending characters once. Make rendering, sentence
  completion, document completion, summary credit, and Resume consume
  compatible resolved state; untouched projection-pending state must not
  overwrite retained feedback.
- [ ] Preserve the rule that a real edit, including Backspace to empty,
  supersedes prior input only inside the edited interval. Untouched completed
  and partial intervals remain intact, and auto-consumed characters do not
  count as keystrokes or accuracy credit.
- [ ] Treat missing or partially resolved anchor ranges as unknown required
  coverage. Do not omit them from completion; preserve local fallback typing
  without blocking the rest of the session.
- [ ] Derive whole-document completion and chunk summary credit from the same
  required canonical coverage. Missing markers and empty marker sets must not
  make eligible content complete; preserve timed and word-count exercise
  limits.

### Regression proof

- [x] Test sequential typing from a mid-line sentence selection across a visual
  line wrap, preserve the skipped prefix as pending, and skip an already
  completed next sentence without moving the caret into the following one.
- [ ] Reuse the existing Markdown list fixture to test `Congestion` as an
  actual list item: type the prefix, navigate away, inspect marker and per-
  character feedback, return, and verify input and caret restoration. Cover
  direct selection and sequential arrival, with Stop on error on and off.
- [ ] Test restored progress with chunk 0 active, chunk 1 unfinished, and a
  later chunk already completed. Assert snapshot position, displayed caret,
  next-run selection, counters, and summary all refer to the correct runs.
- [ ] Test one resolved and one unresolved range within a sentence, plus an
  eligible chunk with no resolved sentence markers. Confirm neither sentence
  nor whole-document completion succeeds until required canonical content is
  covered, and confirm summary credit agrees.
- [ ] Test progress precedence for correct and incorrect partial text,
  Backspace to a shorter prefix and to empty, untouched completed neighbors,
  untouched partial ranges, and automatically consumed punctuation.
- [ ] Measure ordinary typing on a representative long note before adding
  performance optimizations. Treat source-level operation counts as a risk to
  investigate, not as proof of user-visible lag.
- [ ] In Obsidian, verify the full list-item navigation scenario and the
  out-of-order restored-chunk scenario. Automated tests alone do not establish
  native caret placement, marker paint, or retained feedback visibility.

The scratch Obsidian probe verified direct selection of the existing
`Congestion` list item, partial-word feedback and caret, preservation after
navigating away and back, and sentence completion/marker disabling. Stop-on-error
variants, sequential arrival, and the restored-chunk scenario remain open.

Do not add another progress database, renderer-owned progress cache, revision
history, transaction framework, or broad navigation engine. Fix the active
session's ownership and control flow; keep the single-session navigation move
incremental and retain local rendering fallback.

### Scheduled verification against `b8c180e`

- [x] Add an exact `Order` / `Ordered delivery through sequence numbers`
  regression: Tab away, inspect markers and character feedback, return, then
  close and reopen. The reported false completion did not reproduce on the
  baseline in the focused list scenario; do not infer a historical cause
  from that passing test.
- [x] Fix exact-code marker jumps that trimmed required indentation, and
  fallback keyboard navigation that chose an earlier chunk irrespective of
  direction.
- [x] Benchmark 100 stable-line edits in a 200-marker note in Vitest
  (three paired runs): marker-completion checks fell from 20,000 to 200;
  median harness time fell from 322.52 ms to 189.83 ms. These are test-harness
  timings, not desktop input lag.
- [x] Reuse source layout until the lines are recut, and remove obsolete
  projection offsets and duplicate checkpoint construction from the
  canonical-session path.
- [ ] Repeat the partial-list-item, exact-code, close/reopen, and long-note
  caret and marker checks in Windows Obsidian using a scratch vault.
