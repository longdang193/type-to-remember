# Proposal: Document-aware Inline practice corrections

## Summary

Resolve the remaining Inline navigation and rendering issues identified by
the consolidated review of commits `1d17f8d` and `86ac1cd`. Keep the source
document and existing practice engine, and define how the active caret, live
feedback, keyboard focus, structural progression, and sentence styling follow
the canonical practice position. The review's reported symptoms need runtime
verification; its suspected causes are not treated as reproduced facts.

## Motivation

The first correction proposal covers the consolidated implementation findings
but does not fully specify how sentence jumps coexist with a sequential
`LineSession`, how practice content is recovered when source block identity is
lost, or how non-contiguous progress is checkpointed. Exact code also needs
keyboard rules that do not conflict with the current Tab restart action.
Older checkpoints and completed-document review need safe, explicit behavior.
The latest implementation review adds unproven but credible hazards around
visual caret placement, stale live feedback, input focus during transitions,
ambiguous source boundaries, Unicode offsets, and synthetic joins between
source blocks. It also requests natural paragraph wrapping and a light
active-sentence underline. The exact runtime cause of the reported paragraph-
to-list stall is still unknown.

A later runtime report shows a sentence marker appearing completed after only
the first word was typed, while the remaining text is still pending. Source
inspection of commit `e0f9263` identifies a successful return inside the
per-character completion loop: after the first uncovered live character is
accepted, the function can report the whole sentence complete without checking
the remaining characters. The inspected checkpoint records the sentence as
partial, but does not establish the exact live event. The completion contract
and regression case below require checking the full sentence range.

## Required behavior

- Keep one authoritative practice state in the existing `LineSession` for
  actual typed ranges, per-chunk counters, and active source position. The
  active chunk position is the active run's original chunk index; the number
  of completed chunks remains a count and SHALL NOT select the active or next
  run. Checkpoints serialize this state for durable Resume.
- Sentence navigation SHALL move the active position in the existing
  `LineSession` while retaining the same session, counters, input, and visible
  document. A caret move SHALL NOT require checkpoint reconstruction or a new
  session. Reuse existing session and progress mechanisms; do not introduce a
  second typing engine or persistent progress store.
- Resolve typed, pending, incorrect, and automatically consumed character
  state once from the current edit and retained canonical progress. Rendering,
  sentence completion, whole-document completion, summary credit, and Resume
  SHALL use compatible results from that resolution. A genuine edit,
  including Backspace to empty, supersedes retained state only in its edited
  interval; untouched retained completion and partial input remain intact.
- Identify each typed range by original chunk ID and canonical practice-text
  offsets inside the existing session state. Sentence navigation moves its
  active position without constructing another session. Restarting a chunk
  clears only that chunk's ranges and counters.
- Jumps preserve partial and completed feedback. The selected sentence becomes
  typeable immediately when it is pending or partial; completed sentences
  remain visible with disabled markers and cannot be selected by marker or
  keyboard navigation.
  Skipped content stays pending. Reaching the end of one active range does not
  complete a document with unfinished required content.
- Sentence completion is derived from canonical accepted character coverage.
  Every required character in an anchor must be checked before it is complete;
  accepting one live character cannot complete the sentence. Range completion
  must agree with typed or explicitly auto-consumed character coverage.
- Missing or partial visual anchor mapping SHALL NOT reduce the required
  canonical text or count unresolved required text as complete. Keep that text
  typeable through the existing local fallback. Whole-document completion and
  summary credit SHALL derive from required canonical practice coverage, not
  from marker enumeration; an empty or incomplete marker set is not proof of
  completion.
- The latest actual input for the active range replaces older partial input,
  including shorter values produced by backspace. Resume restores the session
  from its serialized ranges without replaying input or selecting the first
  matching overlap.
- Automatic progression cannot leave an unfinished active sentence merely
  because a later sentence is already complete.
- Serialize non-contiguous completed and partial session ranges with the
  active sentence so close and Resume restore the same state without replaying
  input.
- Capture coarse source-block ownership before text simplification, splitting,
  and chunk merging, alongside stable practice-piece IDs and extraction
  order. Fine character provenance remains optional. If ownership cannot be
  recovered, keep eligible text in one plain Inline fallback piece interleaved
  by extraction order, identify reduced fidelity, and do not invent its source
  position. Sentence markers in fallback use the piece ID and local offset.
- Keep selected list-item text in the typeable Inline surface while retaining
  its list structure. Keep one semantic list item per source item even when
  Words layout splits its typing text into segments; continuation segments
  wrap beneath that same bullet. A sentence jump SHALL rebase chunk-piece and
  provenance offsets to the selected text while the full original document
  remains the visible presentation surface. Headings, preceding text, all
  eligible sentence markers, and prior feedback remain in their original
  blocks; skipped ranges stay pending. Returning to an unfinished sentence
  restores its partial input.
- Keep inline/display formulas, link labels, autolinks, decorative icons/emoji,
  images, and embeds visible in their source positions without requiring them
  as typing input or crediting them. Preserve meaningful spaces and sentence
  boundaries around read-only content; use the existing extraction,
  provenance, and Markdown-rendering paths. In document-aware Inline and Type
  Block, `includeMath` is not an active Include choice and formulas remain
  read-only. If retained for another typing style, scope it explicitly there;
  exact code remains literal.
- Keep code in its source block. In exact-code practice, a literal tab
  represents four practice spaces; the source note is not rewritten and
  matching is not described as byte-exact for tabs. Enter and blank lines
  follow deterministic code-line behavior without triggering chunk
  completion. Tab and Shift+Tab navigate unfinished sentences in every Line
  practice style. Provide an accessible Restart chunk control instead of
  assigning restart or code indentation to Tab.
- Restore older checkpoints only to the extent their progress and metrics are
  reliable. Missing metrics are never fabricated for scheduling. Start fresh
  when the missing history prevents a safe continuation; corrupted checkpoints
  show a concise notice and do not block practice.
- Load a resumable checkpoint in a paused state until the learner selects
  Resume. Restore the canonical source position first, use sentence identity
  as supporting metadata, and fall back to the earliest unfinished content
  when the saved position is unavailable. Restore the latest corrected input
  and neutral feedback for auto-consumed punctuation.
- Completed-document review remains read-only: preserve structure and results,
  with no active caret, progress mutation, or checkpoint mutation. Hide
  sentence markers in review.
- In completed review, hide active controls. In fallback practice pieces,
  retain sentence markers with stable piece-local identities that do not
  assert a Markdown source position.

## Scope

- Keep the active Inline prompt readable through hover/focus while preserving
  caret, IME, and local focus cues.
- Make sentence navigation markers easy to target and identify while keeping
  them clear of the sentence text, aligned with their source line, and visible
  when the active row scrolls or clips its prompt text.
- Keep one real input focusable for keyboard and IME input while a separate
  visual caret follows the canonical next-character position in the full
  document. Update character feedback immediately from current session state,
  including after typing and backspace; visual mapping failures do not stop
  input or discard progress.
- Advance across only synthetic separators known to join distinct eligible
  source blocks or list items. Preserve ordinary word spaces and exact-code
  whitespace; internal structural advances do not count as typed activity,
  mistakes, or accuracy credit.
- Use consistent Unicode character offsets and forward boundary resolution
  for shared lines and typing segments, including the document endpoint.
- Keep paragraph wrapping natural across internal typing segments. Show a
  subtle underline under the active semantic sentence, with a separate
  character caret; sentence markers remain accessible and do not obscure text
  or get clipped.
- Keep the document stage and real input mounted during ordinary typing,
  sentence selection, and automatic progression. Update caret, underline,
  feedback, and markers in place. Recreate them when the source document,
  extraction configuration, or practice session changes.
- Preserve code, long paragraphs, document structure, and local fallback.
- Support one accessible sentence action, range-aware progress, and natural
  whole-note Inline Copy resume.
- Correct per-chunk counters, defer checkpoint construction to flush, and use
  the session engine's Unicode character semantics.
- Map typed feedback with expected source-character widths in UTF-16 offsets,
  so a mistyped supplementary Unicode character does not shift feedback for
  subsequent source characters.
- Build each deferred checkpoint from one coherent current session.
  Navigation changes its active position; pending saves use the latest session
  state, and failed writes retain dirty progress for a later ordinary flush or
  close.
- Use one whole-document completion decision for input and active-position
  changes. Skip already completed sentences and resolve the next unfinished
  sentence from actual retained range coverage, including legacy overlapping
  ranges and sentences spanning chunks. Explicit time
  or word-count limits end their exercise with partial progress and no false
  document-completion credit. Do not treat unresolved visual mapping as
  completion.
- Keep Inline word spacing consistent across internal typing-segment
  boundaries. Keep code-block navigation markers visible within horizontally
  scrolling code, and determine multiline code completion from all eligible
  code content.
- Match word separators from canonical practice text across internal typing
  line splits, resizing, and visual wrapping. In lenient punctuation mode,
  distinguish automatically consumed source punctuation from actual typed
  activity, render it neutrally, preserve that position in the existing
  checkpoint state, and deterministically ignore optional punctuation typed
  after a sentence has already advanced.
- Replace obsolete tests that assert scroll-only navigation or whole-document
  fallback. Verify behavior with targeted automated checks and a short
  Obsidian smoke check. Include real caret placement, immediate typing and
  backspace feedback, retained focus through structural transitions, and
  automatic paragraph/list progression; fake-DOM tests alone do not prove
  browser caret painting or focus behavior.

## Boundaries

- Retain the existing `LineSession`, matching engine, native Obsidian Markdown
  renderer, local checkpoint store, and chunk scheduling.
- Do not add a general-purpose non-sequential typing engine, second visible
  focused-attempt workflow, custom Markdown/code renderer, database, migration
  framework, or browser-test infrastructure. This correction change adds no
  settings; the sole proposed setting exception, `includeTypeBlocks`, is
  specified separately in `exclusive-type-block-practice`.
- Keep durable resume limited to whole-note Inline Copy.

## Review evidence and limits

The revised proposal review assesses specification artifacts and
recommendations; it does not report implementation or runtime verification.
The hover issue, code input behavior, and checkpoint migration remain
implementation acceptance checks. The review recommends resolving these
contracts without another architectural redesign.

The consolidated review inspects commits `1d17f8d` and `86ac1cd` and describes
reported symptoms plus static source hazards. Its author did not run tests or
reproduce the behavior in Obsidian. In particular, paragraph-to-list stalls
and actual native caret/focus behavior remain runtime acceptance checks, not
confirmed root causes or completed fixes.

The follow-up review of `a56ae734` identifies checkpoint/session projection
mixing, divergent timer and input completion paths, unreliable pending-sentence
resolution, enabled completed markers, segment-boundary spacing, and code
marker/multiline completion hazards. These are source-level findings, not
runtime reproductions: the review did not run tests or Obsidian. The exact
checkpoint exception and code-marker clipping remain runtime checks. Record
the required behavior and verify it before treating the findings as resolved.

The inline-navigation review of `1264d55` adds requirements for a single
accepted-progress completion rule and live marker updates; fallback progress
when sentence/source resolution fails; Inline as the only Line input
position; optional punctuation when Strict punctuation is off while preserving
word spaces and exact code; and Tab/Shift+Tab navigation among unfinished
sentences. These findings are static review observations, not runtime
reproductions. Preserve Fade and Hint learning behavior, existing canonical
progress and checkpoint ownership, and provide explicit restart controls
instead of destructive keyboard shortcuts.

The Phase 8 proposal review approves this direction with targeted
clarifications for completed-sentence skipping within projections, canonical
punctuation-consumption accounting, required spaces across layout boundaries,
paused/IME keyboard behavior, mounted presentation, configured exercise
limits, and Fade/Hint fallback. It reviewed the proposal artifacts only; tests
and Obsidian behavior remain unverified.

The inline review of `e0f9263` identifies the premature successful return in
the sentence-completion character loop as the source-level cause of
one-character false completion. It also reports source-level hazards in
partial-input merging/restoration, automatic skipping, Resume pause/position
handling, auto-consumed punctuation feedback, Unicode source offsets, and
read-only inline content. These findings were not reproduced in Obsidian.
Their required outcomes are captured here; the regression tasks remain open
until automated and runtime checks establish them.

The Phase 10 proposal review approves the correction strategy and requests
targeted clarifications for authoritative edited-interval replacement,
keystroke-level no-skip behavior, effective Resume compatibility, and
read-only extraction/rendering boundaries. Its Type Block requirement is
specified as the separate P1 change `exclusive-type-block-practice`; P0
corrections remain independent of that feature.

The static review of `fc904f1` finds the premature successful return still in
the per-character completion loop and identifies additional source-level
risks in reused marker synchronization, sequential progress capture, live vs.
retained partial precedence, automatic skipping, whole-document whitespace
coverage, and canonical-position Resume. The review did not reproduce the
combined sequence in Obsidian. This follow-up tightens the behavioral contract
and regression targets without adding a new progress or completion subsystem.

The static review of `333135a` confirms that the earlier per-character
premature-success and stale-marker defects are fixed, but identifies additional
source-level defects: active chunk position is inferred from completed count;
the renderer can overwrite retained feedback with pending state; completion,
restoration, and rendering use different progress precedence; unresolved
anchor ranges can be omitted from completion; and whole-document completion
can succeed when eligible content has no resolved markers. The review did not
run automated tests or reproduce the combined list-item scenario in Obsidian.
These are implementation and regression targets, while the exact runtime
trigger and the source-level performance concern remain unverified. The
recommended single-session navigation direction is recorded as the target
design; correctness fixes should not add another progress authority or make a
large-note performance claim without measurement.
