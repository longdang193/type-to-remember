# Design: Document-aware Inline practice corrections

## Review basis

The consolidated review describes static findings for commit
`65bd6b45a8a4aacfad471d210a5778ad07c47317`. The revised proposal review finds
remaining specification ambiguity; it does not verify a new implementation.
Keep the reported hover, navigation, mapping, code, and checkpoint behavior as
implementation acceptance targets rather than claims of newly reproduced
defects.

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
Build the visible document from the original ordered chunks and source Markdown,
not the active focused projection. A projection supplies only the active input
position and its live typing state. Keep every eligible sentence marker
available after forward or backward jumps; render prior partial and completed
feedback from the canonical range record and leave skipped ranges pending.

Define the user-visible transitions as follows:

- Activating any typeable sentence moves the active position and focuses the
  input immediately.
- A jump preserves the exact partial typed value and feedback at the previous
  range. It neither completes that range nor marks intervening ranges as typed.
- A previously completed sentence can be selected and typed again from its
  first character. Preserve its unique completion state; new keystrokes may
  contribute to typing activity statistics but cannot earn duplicate
  completion credit. Before moving away, merge the new activity into the same
  original chunk totals.
- Restarting a chunk clears all typed ranges and chunk counters for that
  original chunk and preserves every other chunk's progress and counters.
- Completing the last sentence does not complete or finalize the document
  while any eligible required range remains pending.
- A chunk earns completion credit only after all of its required eligible
  content has actually been practised. No jump or partial range grants credit
  for skipped content.
- Closing or switching away saves completed and partial ranges plus the active
  source anchor. Resume restores those ranges and partial input without replay.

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
the omitted leading practice text in that paragraph as pending text before the
active suffix; it must not drop the prefix.

Sentence markers use a line-aligned hit target in the source block's gutter.
The marker remains visible and pointer/keyboard accessible when its sentence
is active; active-row text clipping must not clip the marker.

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
eligible text, or claim uncertain mappings are exact. A local failure does not
switch the whole note to Under/Below or change the saved Inline preference.
Native rendering failures replace only the failed read-only block with readable
source text. Ignore callbacks from destroyed/replaced stages. Use source-note
context for relative links and clean native renderer resources with the view.

## Exact code input

Keep eligible code in its original code block and use a literal layout that
preserves indentation, repeated spaces, and line breaks. The practice
representation converts each literal tab to four spaces. Pressing Tab types
the same four-space practice sequence and is not interpreted as the existing
restart command. The source Markdown remains unchanged, and the feature does
not claim byte-exact matching when tab conversion occurs. Because the current
UI has no separate restart button, expose one accessible `Restart chunk`
control while exact-code practice is active. Outside exact-code practice,
Tab retains its current chunk-restart behavior. Restarting resets only the
active original chunk's ranges and counters.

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
- Jump to the first sentence in a paragraph after a heading and verify its
  source block, heading structure, and earlier feedback remain unchanged.
- Type an eligible list item in place, confirm its list marker remains visible,
  and confirm unselected list items stay read-only.
- Practise sentences 1 and 2, jump to sentence 6, type part of it, close, and
  reopen. Verify 1 and 2 remain complete, 3–5 remain pending, and 6 restores
  its partial input and active position.
- Verify old-format metrics never produce fabricated scheduling credit and a
  corrupt checkpoint does not block a fresh attempt.
- Verify code spaces, literal tabs, Tab input, Enter, empty lines, line
  advancement, restart control, and source-note immutability.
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
