# Design: Document-aware Inline practice corrections

## Review basis

The consolidated review of `1d17f8d` and `86ac1cd` identifies source-level
caret, feedback, boundary, and focus hazards. It reports user-visible symptoms
but does not reproduce them in Obsidian; the exact cause of the paragraph-to-
list stall remains unconfirmed. Treat the hazards as implementation targets
and verify the user-visible outcomes in Obsidian. Do not describe the suspected
runtime causes as reproduced facts.

The follow-up review of `a56ae734` did not run tests or Obsidian. Treat its
checkpoint, projection completion, pending-range, marker, spacing, and code
navigation findings as source-level hazards that require regression coverage
and runtime acceptance; the generic checkpoint notification and exact CSS
clipping behavior remain unconfirmed at runtime.

The inline-navigation review of `1264d55` is also static and unverified in
Obsidian. Treat its completion, fallback, matching, layout, and keyboard
findings as behavioral requirements and regression targets, not reproduced
runtime failures.

The Phase 8 proposal review approves the direction with targeted clarifications
for within-projection completion, punctuation accounting, layout boundaries,
keyboard escape/IME behavior, mounted presentation, exercise limits, and
learning-level fallback. It reviewed proposal artifacts only; it did not run
tests or verify these behaviors in Obsidian.

The static review of `fc904f1` reports that the per-character completion loop
still returns success before validating the remaining characters. It also
identifies source-level hazards where a reused marker can retain stale disabled
state, sequentially reached progress is excluded by a stale selected-sentence
filter, persisted partial coverage can hide newer live edits, automatic skip
uses the original selected sentence after the caret advances, raw chunk
coverage can treat non-required structural separators as missing, and Resume
can target a stale sentence ID instead of the canonical position. The review
describes these as source findings and explicitly says the combined runtime
sequence was not reproduced in Obsidian. Treat the requested fixes as required
behavior; retain Obsidian reproduction and smoke checks as open acceptance.

## Canonical ownership

Use one representation for each responsibility:

| Responsibility | Canonical owner |
|---|---|
| Note text | Original Markdown |
| Document structure | Ordered source blocks |
| Typing eligibility | Existing extraction settings |
| Coarse provenance | Block identity and extraction order emitted during extraction |
| Fine provenance | Optional source ranges for styling and anchors |
| Learning progress | Actual typed ranges and one active practice-range identity |
| Character matching | Existing matching engine and `LineSession` |
| Persistence | Serialized practice state |
| Scheduling | Existing chunk results |

Emit a stable practice-piece identity, monotonically increasing extraction
order, and coarse block identity where known, while extracting eligible text
and before simplification, paragraph splitting, or chunk merging. Fine-grained
mapping can fail without losing the piece identity or order. Avoid separately
reconstructing blocks, practice ranges, and progress into competing
authorities.

## Sentence navigation and progress

The existing line engine assumes sequential progress. Do not change it into a
general non-sequential typing engine. Keep one `LineSession` active at a time
for the selected sentence through the remaining practice content. Before a
jump replaces that session, project its state back to the canonical document
practice record. Build the next session from the selected stable range ID and
project existing completed/partial ranges into it; skipped ranges stay
untouched. This permits reuse of focused-attempt machinery internally without
forcing Under mode or exposing another workflow.

Each practice range has a stable identity derived from its original chunk ID
and canonical practice-string offsets. Sentence anchors can span multiple
ranges/chunks, so the active target retains the sentence identity and resolves
to its constituent ranges. When source block identity is missing, use the
stable practice-piece ID and offsets; these identify fallback content without
claiming a Markdown source position.

The canonical document practice record stores, per original range, the typed
value, completion state, and the original chunk's counters needed for summary
and scheduling, plus one active range/sentence identity. Renderer, navigation,
LineSession projection, and checkpoint restore all consume and update this
record. Do not keep a second checkpoint-only or renderer-only progress model.
Sentence completion is computed from accepted per-character coverage in this
canonical record. A range's `completed` summary flag does not establish
coverage for characters missing from its typed value or explicit
auto-consumed offsets. On navigation or save, treat the outgoing projection's
actual edited interval as an authoritative replacement: remove or trim
superseded partial coverage inside that interval, preserve coverage outside
it, and do not let an empty untouched projection overwrite genuine progress.
Genuinely completed content remains complete unless explicitly restarted.
The rendered character feedback and marker completion use the reconciled
coverage decision.
For live completion, inspect every required character in every anchor range;
an accepted live character is not sufficient to return success for the whole
sentence. Return incomplete as soon as a required character lacks accepted
coverage and complete only after the entire range set has passed.
An incomplete range remains incomplete when Stop on error is disabled; that
setting permits incorrect typed characters but never missing required
characters. Live input for the current edited interval takes precedence over
older partial records, including deletion to an empty prefix. Preserve genuine
completed coverage until explicit restart and use retained partial coverage
outside the current edited interval.
Build the visible document from the original ordered chunks and source Markdown,
not the active focused projection. A projection supplies only the active input
position and its live typing state. Keep pending and partial sentence markers
available after forward or backward jumps; completed markers remain visible
but disabled. Render prior partial and completed feedback from the canonical
range record and leave skipped ranges pending.

Define the user-visible transitions as follows:

- Activating an unfinished sentence moves the active position and focuses the
  input immediately. Completed sentences cannot be reactivated.
- Marker disabled state is synchronized from the current shared completion
  decision whenever the source document is reconciled, an input event changes
  progress, or progress is restored/reset. Marker refresh is independent of
  whether character spans need DOM updates; reusing the stage cannot preserve
  stale disabled state.
- A jump preserves the exact partial typed value and feedback at the previous
  range. It neither completes that range nor marks intervening ranges as typed.
- Capture actual edits made throughout the outgoing sequential projection,
  including sentences reached after the original marker selection. Use the
  canonical edited interval and current session state; untouched pending or
  restored suffixes do not overwrite retained progress.
- Live edits are authoritative inside their edited interval, including a
  shorter value or deletion to empty. Retained partials apply outside that
  interval, and genuine completed coverage persists until explicit restart.
- Automatic skipping resolves the sentence containing the actual canonical
  caret. A later completed sentence cannot cause the current unfinished
  sentence to be abandoned.
- A completed sentence cannot be reactivated from its marker. Ignore stale
  activation events for completed ranges. Pending and partial sentences remain
  selectable, and returning to a partial sentence restores its typed value.
- Restarting a chunk clears all typed ranges and chunk counters for that
  original chunk and preserves every other chunk's progress and counters.
- Completing the last sentence does not complete or finalize the document
  while any eligible required range remains pending.
- A chunk earns completion credit only after all of its required eligible
  content has actually been practised. No jump or partial range grants credit
  for skipped content.
- Sentence and document completion use one required-character policy.
  Required word spaces and exact-code whitespace count; consumed structural
  separators and excluded content are not independent required targets.
  Required canonical content remains typeable if a visual anchor is missing.
- Closing or switching away saves completed and partial ranges plus the active
  original chunk identity and canonical offset. Resume restores those ranges
  and partial input without replay; sentence ID is supporting metadata. If the
  saved position is invalid, excluded, or complete, resume at the earliest
  unfinished eligible position.

## Whole-document completion and navigation

A focused LineSession reports only whether its current projection is finished.
The practice view owns document completion: capture the current projection,
resolve sentence completion from retained range coverage, skip completed
sentences in the active projection, and activate the next unfinished sentence
through the existing activation path. When no later unfinished sentence
remains, wrap to the earliest unfinished one. Show document results only when
every required range is complete. Sentence coverage can combine overlapping
or fragmented saved ranges and span chunks. Unresolved visual mapping never
proves completion; keep eligible text typeable through its practice
representation. A configured time or word-count limit ends that limited
exercise with partial progress and without document-completion credit; it
does not launch another projection.
Sequential progression first verifies that the active sentence is complete.
A completed sentence later in the document cannot cause the active unfinished
sentence to be abandoned. Once the active sentence completes, progression may
skip completed ranges and select the next unfinished range.

Checkpoint snapshots are deferred but coherent. Before replacing a projection,
capture its state against that projection's own range metadata. A scheduled
snapshot must either read the current session and its matching projection at
flush time or be replaced after navigation; it must not combine an old session
with new offsets. Preserve the active writer ownership check. On storage failure,
retain dirty progress and retry on the next ordinary save or lifecycle flush
using the latest coherent snapshot. Do not add a transaction layer or retry
loop.

## Inline spacing and code markers

Paragraph and list typing segments inherit their natural text flow. Internal
segment boundaries add no horizontal padding or border, and Inline document
word spacing is consistent with ordinary prose. Put any navigation gutter on
the semantic paragraph/list container once, not on each typing segment. Keep
code markers inside the visible content area of horizontally scrollable code.
For multiline exact code, determine completion from every eligible code line;
a marker may remain one per block. Preserve literal spaces, tabs, line breaks,
and long-line scrolling.

One canonical range record avoids separate state machines for navigation,
rendering, and checkpoint persistence. Preserve existing per-chunk counters
and schedule only from real activity.

Focused sentence projections slice the original chunk text. They must slice
and rebase the corresponding piece ranges and practice offsets in both piece
and chunk provenance maps while preserving original source offsets and block
ownership. Without this rebasing, the selected sentence can map onto a heading
or earlier text in the source renderer. List blocks use the same source-aware
input segments and sentence markers as paragraphs, rendered inside list items;
unselected list blocks continue through the read-only Markdown renderer. Group
segments by their original list-item piece identity and source-block occurrence
so line layout never creates additional bullets. Typing-line boundaries may
split an item's prompt, but its segments flow inside the same semantic `<li>`
and wrap under that bullet.
When a projection begins inside a paragraph, the source renderer also displays
the omitted leading practice text before the active suffix; it must not drop
the prefix or replace its canonical pending, partial, or completed feedback.

Sentence markers use a line-aligned hit target in the source block's gutter.
The marker remains visible and pointer/keyboard accessible when its sentence
is active; active-row text clipping must not clip the marker.

Use the typing engine's accepted-progress semantics as the single sentence
completion authority. With Stop on error disabled, a fully consumed sentence
may be complete despite incorrect characters; with it enabled, errors still
block progress. The same completion result drives marker disabled state,
mouse and keyboard activation, and automatic progression. Refresh the affected
marker when its sentence completes or is reset. Completed markers are visibly
muted and have no interactive hover treatment; do not rebuild all markers on
each keystroke. If source sentence resolution fails while required canonical
practice remains, continue from the first unfinished canonical practice
position. Unresolved or partially resolved mapping must never imply sentence
completion.

Line practice has one input position: Inline. Normalize legacy Under/Below
preferences to Inline without prompting. Keep Copy, Fade, and Hint learning
semantics; remove Line-position selectors and internal fallback branches while
keeping rendering recovery local to the Inline block or piece. This does not
remove Words or Race typing styles.

## Active input, caret, and feedback

Keep one real, focusable input available for keyboard capture, mobile keyboards,
and IME composition. Its focus and input synchronization do not depend on
finding a precise source span. Do not move the input between character spans to
place the visible caret. Derive a lightweight visual caret from the active
canonical position and existing source-character spans. Keep keyboard focus
on the real input while the visible caret moves, including across sentence
navigation and structural transitions.

Use the active LineSession as the source of current typing state. Apply each
typing or backspace update to the corresponding existing canonical character
spans immediately; do not rebuild the full source document or keep a second
renderer progress cache per keystroke. Retained prior ranges continue to come
from the canonical document progress record. Resolve shared line and segment
boundaries with forward, half-open ranges, handle the true document endpoint
explicitly, and convert session character counts to source offsets using
consistent Unicode semantics.

If a visual mapping is unresolved, keep keyboard input and matching active.
Retain all practice text and progress, omit the precise caret or place it at a
nearby reliable character, and recover the caret when mapping becomes
available. A local mapping failure does not restart practice or change the
whole-document layout.

## Structural progression and document presentation

Automatically consume only synthetic join separators whose provenance shows
they connect distinct eligible semantic blocks or list items. Do not consume
ordinary spaces inside practice text, and do not alter exact-code whitespace.
Structural advancement is internal progress: it creates no typed keystroke,
mistake, or accuracy credit. Excluded content remains visible and read-only
while typing advances to the next eligible range.
Inline/display formulas, Markdown link labels, wikilinks, autolinks, decorative
icons/emoji, images, and embeds are presentation content: retain their
source-position rendering as local read-only gaps, do not add them to required
typing or completion, and preserve meaningful separators and sentence
boundaries around the gaps. Reuse existing extraction/provenance and native
Markdown rendering; do not add a separate rich-content renderer.
Apply the same exclusion decision to extraction and provenance, including
leading, internal, trailing, and entirely read-only paragraphs. `includeMath`
is not an active Include choice for document-aware Inline or Type Block; any
retained use in another typing style must be scoped to that style. Exact-code
content remains literal; do not strip markup-like strings or symbols from
code, and do not remove arbitrary symbols from prose when identifying
decorative emoji or icons. Recognize only standalone decorative Unicode emoji
sequences and supported Markdown/HTML/plugin-renderable elements. A local
fallback may reduce styling but cannot reintroduce excluded text or block
surrounding typing.
Render the source paragraph once; do not duplicate it beside a second
typeable copy. Use the original note path for relative links and embeds.
Determine read-only gaps from source ownership, not only from two adjacent
mapped typing spans, so excluded elements at the beginning, end, or across
typing-line boundaries remain represented.

Render paragraph segments inline so browser wrapping follows the source
paragraph rather than internal typing-line boundaries. Keep list segments
inside their existing semantic item and preserve code's literal logical lines.
Sentence activation must not change document wrapping or source structure.

Use the active semantic sentence as the source of a subtle underline across
wrapped lines; use a separate caret for the exact next character. Remove the
violet row-start inset indicator from document-aware Inline only. Keep the
sentence button accessible, with a tooltip and keyboard focus cue, while
placing its hit area clear of punctuation and outside clipping. Other practice
modes retain their current focus styling.

Keep the document stage and real input mounted during ordinary typing,
sentence selection, and automatic progression. Update caret, underline,
feedback, and marker state in place. Recreate them when the source document,
extraction configuration, or practice session changes. Do not add a lifecycle
validation subsystem, another typing engine, or a position-reconciliation
layer.

## Source mapping and recovery

Use this recovery order while preserving one ordered document stream:

1. With precise source mapping, render source formatting and character
   feedback at exact positions.
2. With known block ownership but incomplete character mapping, render
   canonical practice text inside that block's semantic container; detailed
   character styling is optional.
3. If block ownership cannot be recovered, render the unresolved eligible
   text once as a plain Inline fallback piece at its extraction-order position
   among known blocks. Do not claim a Markdown source position.

Interleave source-aware blocks and unresolved fallback pieces by the
monotonically increasing extraction order emitted before chunk merging. Place
sentence markers in every typeable fallback piece using its stable practice
piece ID and local practice offset/ordinal, not a fabricated source anchor.
Mapped markers use stable source anchors where available. Both marker kinds
activate the corresponding canonical practice range immediately.

Never guess positions from repeated text, duplicate a practice copy, omit
eligible text, or claim uncertain mappings are exact. A local failure keeps
Line practice Inline and uses block-local fallback rather than switching the
whole note to another input position.
Native rendering failures replace only the failed read-only block with readable
source text. Ignore callbacks from destroyed/replaced stages. Use source-note
context for relative links and clean native renderer resources with the view.

## Exact code input

Keep eligible code in its original code block and use a literal layout that
preserves indentation, repeated spaces, and line breaks. The practice
representation converts each literal tab to four spaces. Tab and Shift+Tab
are reserved for previous/next unfinished-sentence navigation and never type
indentation or restart a chunk. Space remains available for code whitespace.
Expose an accessible `Restart chunk` control in Inline practice; restarting
resets only the active original chunk's ranges and counters. The source
Markdown remains unchanged, and the feature does not claim byte-exact matching
when tab conversion occurs.

Each code line is a logical practice line. A non-empty line advances
automatically only after all expected characters are typed. Enter on an
incomplete non-empty line is ignored and neither advances nor records a
mistake. Empty lines remain visible; Enter advances exactly one empty line.
Each consecutive empty line requires one Enter. Enter never submits or
finishes the chunk. Long lines may scroll horizontally. Do not add a code
editor, execution, or language parser.

Skipped code remains visible and read-only. Comment-only mode keeps the code
container and exposes only eligible comment text. Query-language blocks remain
static and safe.

## Matching and sentence navigation

The existing Strict punctuation setting retains its name and default. When
enabled, punctuation remains required. When disabled, punctuation in prose is
optional: consume expected punctuation without a user keystroke while source
position advances over the original text. Track consumed source characters
separately from actual typed activity within the existing canonical progress;
do not give automatic consumption typing, mistake, or accuracy credit. Render
automatically consumed punctuation neutrally. If the learner types optional or
extraneous punctuation, consume or ignore it deterministically without
shifting subsequent matching, including punctuation typed after the final
required character of a sentence. Backspace returns to the preceding actual
typed character. Do not alter visible punctuation or create a normalized
document. Word spaces remain required across internal typing-line splits and
reflow; source prose line breaks between words are separators, not an Enter
requirement. Exact-code punctuation and whitespace remain required. Keep the
same punctuation semantics in Words and Race where those modes use the shared
control.

Tab moves to the next unfinished sentence and Shift+Tab to the previous one,
based on the current canonical caret position. Both skip completed sentences,
preserve partial values and feedback, and use the existing sentence activation
path. Manual navigation does not wrap at a boundary; automatic completion
progression continues to wrap to the earliest unfinished sentence. Intercept
these shortcuts only during active practice input and outside IME composition.
When practice is paused, normal Tab focus traversal resumes. Provide an
explicit Restart chunk control so navigation cannot destroy progress.
For the actively edited range, each captured input value supersedes the prior
partial value even when shorter after backspace. Resolve overlap by using the
outgoing projection's edited interval as the replacement boundary; do not
union stale prefixes or choose the longest value. Pending projection
snapshots cannot erase progress from other ranges. Restoring uses the
reconciled canonical coverage, so unrelated completed content outside the
edited interval remains intact.

## Checkpoint format and migration

Serialize the same range-based practice state used by live navigation:
completed and partial typed ranges, their stable source identities, the active
source anchor, existing counters/tallies, and the current checkpoint version.
Restore non-contiguous progress without replaying keystrokes. Do not keep a
second checkpoint-only model.

For checkpoint compatibility:

- Restore a current compatible format fully.
- Migrate a reliable old typed prefix as completed/partial ranges when its
  source/configuration is compatible. Mark unavailable historical per-chunk
  metrics unknown; do not reconstruct them from aggregate counters or final
  character states.
- Allow practice to continue when metrics are unknown, but do not produce a
  chunk grading/scheduling result from that chunk until the learner restarts
  and completes it with newly measured counters. Start fresh if the old
  checkpoint's progress or active position itself is unreliable.
- Changed source starts fresh. Corrupt state starts fresh with a concise,
  nonblocking notice.
- Keep a loaded resumable session paused until explicit Resume selection. Use
  canonical source position as the primary target and sentence ID as
  supporting metadata; when position resolution fails, select the earliest
  unfinished range. Restore the latest corrected partial input and
  auto-consumed punctuation feedback from existing checkpoint fields.
- Changes to effective extraction eligibility, including read-only inline
  exclusions or Type Block selection, invalidate checkpoints whose practice
  text no longer matches.
- Compare effective extraction settings only: inactive normal Include
  controls while Type Block is enabled do not invalidate an otherwise
  compatible Type Block checkpoint. Waiting at the Resume choice adds no
  active practice time; closing without choosing preserves the existing
  checkpoint unchanged.

Use a simple version change and fallback. Do not add a general migration
framework or mandatory dialog. Keep whole-note Inline Copy scope, one active
writer, exact source/configuration compatibility, bounded flushes, and stable
idempotent finalization. Ordinary typing marks state dirty; construct the full
snapshot only at flush time.

## Completed-document review

Reuse the document renderer with a read-only context flag. Review retains
document structure and final character feedback, but has no interactive
sentence markers, active input, caret, progress mutation, or checkpoint
mutation. Do not create a second renderer.

## Delivery order

1. Independently fix hover transparency, active-heading visibility, action
   overlap, and pending contrast. Unicode validation may also proceed
   independently.
2. Preserve coarse block ownership, implement local recovery, and support
   long paragraphs and code input in place.
3. Implement click-and-type navigation against the canonical range state,
   preserving non-contiguous progress and withholding false credit.
4. Persist that state, per-chunk metrics, and the active position; defer
   snapshot construction and define old/corrupt checkpoint fallback.
5. Replace obsolete assertions and run the integrated Obsidian smoke check.

These are delivery priorities, not runtime stages or approval gates.

## Verification intent

- Verify hover/focus paint, headings, caret, and IME in a short Obsidian smoke
  check with default light/dark and one installed theme; verify actual
  computed/painted output rather than CSS text alone.
- Exercise pointer and keyboard sentence activation by checking active range,
  focus, typed feedback, retained partial progress, and pending skipped text.
- In actual Obsidian, verify the caret appears at the selected sentence, typed
  characters and backspace update feedback immediately, and focus survives
  paragraph/list transitions. Automated fake-DOM assertions alone do not prove
  native caret painting or browser focus retention.
- Verify paragraph-to-paragraph, paragraph-to-list, list-to-list, and
  list-to-paragraph progression without a hidden separator keystroke. Confirm
  word spaces and exact-code whitespace remain required where appropriate.
- Verify the active-sentence underline follows wrapping, markers do not cover
  punctuation or clip, and paragraph wrapping is unchanged by activation.
- Jump to the first sentence in a paragraph after a heading and verify its
  source block, heading structure, and earlier feedback remain unchanged.
- Type an eligible list item in place, confirm its list marker remains visible,
  and confirm unselected list items stay read-only.
- Practise sentences 1 and 2, jump to sentence 6, type part of it, close, and
  reopen. Verify 1 and 2 remain complete, 3–5 remain pending, and 6 restores
  its partial input and active position.
- Verify old-format metrics never produce fabricated scheduling credit and a
  corrupt checkpoint does not block a fresh attempt.
- Verify code spaces, literal tabs, Tab/Shift+Tab sentence navigation, Enter,
  empty lines, line advancement, restart control, and source-note immutability.
- Verify completed sentence skipping within a projection, punctuation source
  consumption versus actual typing activity, punctuation-only ranges, layout
  boundary spaces, IME/paused keyboard behavior, and final punctuation after
  automatic sentence advancement.
- Verify timed and word-count exercises stop at their configured limits,
  retain partial progress, and do not award whole-document completion credit.
- Verify the document stage and input remain mounted during ordinary typing,
  navigation, and automatic progression; verify Copy, Fade, and Hint behavior
  in Inline fallback without revealing masked Hint content.
- Verify live review controls are absent in completed-document review and that
  rendering review does not mutate progress or checkpoint state.
- Remove the visible focused-attempt controls while retaining internal
  machinery only where used by the single active-session projection. Replace
  tests that assert scroll-only navigation, global fallback, a separate
  visible focused action, or interactive controls in review. Add targeted
  behavior checks; no new
  browser-testing framework or comprehensive theme matrix is needed.

## Evidence status

The revised proposal review conditionally approves the direction and recommends
these behavioral clarifications. It does not report implementation changes,
test results, or a reproduced Obsidian hover defect.

The review of `fc904f1` is static source evidence. It did not run tests or
reproduce the full Congestion navigation sequence in Obsidian. Its completion,
marker, capture, precedence, skipping, whole-document coverage, and Resume
findings are recorded as required behavior and acceptance targets, not as
runtime-confirmed symptoms.
