# Line practice

## ADDED Requirements

### Requirement: Keep Inline character feedback readable

Inline practice SHALL keep the active prompt readable in every input
interaction state. The real input overlay SHALL remain transparent across
default, hover, focus, focus-visible, active, and disabled states. The native
caret, IME composition, and local focus indication SHALL remain usable. The
full active row SHALL NOT be covered by a focus highlight.

#### Scenario: Hover and focus the active prompt

- **GIVEN** an Inline prompt contains pending, correct, or incorrect text
- **WHEN** the learner hovers, focuses, clicks, pauses, resumes, or transitions
  through the active input
- **THEN** the expected prompt remains visible and readable
- **AND** an opaque input background does not cover the prompt
- **AND** the caret and IME remain operable where applicable
- **AND** local focus feedback does not become a full-width active-row cover

#### Scenario: Read active headings and character states

- **GIVEN** a heading or paragraph is pending, active, completed, or visited
- **WHEN** it is displayed in Inline practice or document review
- **THEN** its semantic heading level and text remain visible without
  duplication
- **AND** pending, correct, and incorrect states remain distinguishable and
  readable

### Requirement: Keep Inline character feedback distinct

Pending, correct, and incorrect characters SHALL remain distinct and readable
in light and dark themes. Incorrect characters SHALL retain a non-color cue
where supported. Shared styling for Under, Below, Fade, and Hint SHALL remain
intact.

#### Scenario: Distinguish pending and completed text

- **GIVEN** pending, correct, and incorrect characters appear together
- **WHEN** the learner views them in light or dark theme
- **THEN** each state remains readable and separately identifiable
- **AND** incorrect text retains a non-color cue where supported

### Requirement: Activate typing from one sentence marker

Inline practice SHALL expose one accessible marker at each typeable sentence
start. Activating it by pointer or keyboard SHALL bring the target into view,
move the active typing position to its semantic practice position, and focus the
real input for immediate typing. Markers SHALL have a clear visual affordance
and a usable hit target without obscuring sentence text.

#### Scenario: Activate a sentence

- **WHEN** the learner activates a sentence marker by click, Enter, or Space
- **THEN** the target sentence becomes the active typing position
- **AND** the real input receives focus for immediate typing
- **AND** the target is brought into view without changing document structure
- **AND** a fallback target uses its practice-piece identity without claiming
  a Markdown source position
- **AND** the marker is distinguishable from the first character and can be
  activated without pixel-precise pointing

#### Scenario: Jump to a paragraph after a heading

- **GIVEN** a selected sentence begins a paragraph after a heading or other
  source content in the same practice chunk
- **WHEN** the learner activates that sentence marker
- **THEN** the selected paragraph text is active in its original source block
- **AND** headings and preceding text retain their structure and pending or
  completed feedback
- **AND** the selected sentence does not replace or inherit the preceding
  source block

#### Scenario: Jump within a paragraph without dropping its prefix

- **GIVEN** a sentence starts after earlier text in the same paragraph
- **WHEN** the learner activates that sentence marker
- **THEN** the earlier paragraph text remains visible as pending practice text
- **AND** the selected sentence stays in the same paragraph after that prefix
- **AND** text before the target is not omitted from the document

#### Scenario: Keep pending markers available after a forward jump

- **GIVEN** the learner activates a later sentence while earlier eligible
  sentences are pending, partial, or complete
- **WHEN** the active typing position moves forward
- **THEN** the full source document remains the presentation source
- **AND** earlier pending or partial sentences remain visible and navigable
- **AND** earlier completed sentences remain visible with disabled markers
- **AND** their structure and retained character feedback remain unchanged
- **AND** skipped ranges remain pending without receiving practice credit

#### Scenario: Return to an earlier sentence with partial input

- **GIVEN** the learner has partially typed one sentence and navigated to a
  later sentence
- **WHEN** the learner activates the earlier sentence marker
- **THEN** the earlier sentence becomes active again
- **AND** its saved partial input and character feedback are restored
- **AND** no completion or chunk credit is duplicated

### Requirement: Place the visible caret at the active practice position

In document-aware Inline, the visible caret SHALL identify the next expected
character in the full source document, including after activating a sentence
whose real input value is empty. The real input remains available for keyboard
capture, mobile keyboards, and IME composition.

#### Scenario: Activate a sentence with an empty input

- **GIVEN** a sentence marker targets a later character in a paragraph
- **WHEN** the learner activates it before typing
- **THEN** the visible caret appears immediately before the target character
- **AND** the real input remains focused and ready to receive input

### Requirement: Update character feedback from current typing state

Document-aware Inline SHALL reflect current typing and correction state on the
corresponding source characters without requiring a full document rerender.

#### Scenario: Type and correct at the active sentence

- **GIVEN** a sentence has just been activated
- **WHEN** the learner types or backspaces through the real input
- **THEN** only corresponding characters update their pending, correct, or
  incorrect feedback immediately
- **AND** backspace restores the affected character's appropriate prior state

### Requirement: Resolve source character positions consistently

Canonical caret positions SHALL use consistent session character semantics
when resolving source characters. Shared line and segment boundaries SHALL
advance to the next eligible character; the actual document endpoint is
handled explicitly. Supplementary Unicode characters SHALL not displace the
caret or feedback.

#### Scenario: Advance across boundaries and supplementary characters

- **GIVEN** the active position reaches a line, segment, or supplementary
  Unicode character boundary
- **WHEN** typing advances or the caret is rendered
- **THEN** the position resolves to the next expected character
- **AND** it does not remain on the preceding segment or shift after Unicode
  characters

### Requirement: Advance across structural document boundaries

Document-aware Inline practice SHALL advance across synthetic separators used
only to join distinct eligible source blocks or list items without requiring
the learner to type invisible structure. It SHALL preserve ordinary spaces
that separate words within practice text and preserve literal whitespace in
exact-code practice. Automatically consumed structural separators SHALL NOT
count as typed characters, mistakes, or additional accuracy credit.

#### Scenario: Continue between paragraphs and list items

- **GIVEN** eligible practice text continues across a paragraph, heading, or
  list-item boundary
- **WHEN** the learner completes the final visible character before that
  boundary
- **THEN** typing advances to the first eligible character after the boundary
  without an extra separator keystroke
- **AND** ordinary spaces within a sentence remain required typing input
- **AND** list items retain their source order and semantic list structure

#### Scenario: Skip read-only blocks in the typing order

- **GIVEN** excluded code, math, quote, or other read-only content lies between
  eligible source blocks
- **WHEN** the learner types continuously through the document
- **THEN** the read-only content remains visible in its source position
- **AND** it is not required input or credited practice
- **AND** exact-code whitespace remains unchanged when code is eligible

### Requirement: Keep keyboard input functional when visual mapping is incomplete

An unavailable or incomplete source-to-render mapping SHALL NOT stop the
active Inline typing session, discard typed progress, skip eligible text, or
switch the whole document to another layout. Input synchronization SHALL use
the active session state independently of whether a precise visual caret
target can be resolved. The renderer MAY omit the caret temporarily or use a
nearby reliable visual position, and SHALL recover when a valid mapping is
available again.

#### Scenario: Continue typing through an unresolved visual mapping

- **GIVEN** the active practice position has no precise source character
  mapping
- **WHEN** the learner types the expected text
- **THEN** the active session continues accepting and matching input
- **AND** typed progress is retained and rendered in the local fallback
- **AND** unresolved mapping does not trigger a whole-document downgrade or
  silently omit eligible text

### Requirement: Identify the active semantic sentence

Document-aware Inline SHALL show a subtle underline under the active semantic
sentence. The exact next character SHALL use a separate caret cue. A row-start
focus indicator SHALL NOT substitute for the active-sentence cue, and wrong-
character feedback SHALL remain distinguishable.

#### Scenario: Follow the active sentence through wrapping

- **GIVEN** an active sentence spans one or more visual lines
- **WHEN** the document wraps or the learner activates another sentence
- **THEN** the underline follows only the active semantic sentence
- **AND** the exact caret remains separate and visible at the next character
- **AND** wrong-character feedback remains distinguishable

### Requirement: Preserve paragraph wrapping and sentence marker usability

Paragraphs SHALL wrap naturally across internal typing segments without
changing layout when a sentence becomes active. Sentence markers SHALL keep
one accessible action, tooltip, keyboard focus cue, and usable hit target per
sentence without covering punctuation or being clipped by the active row.

#### Scenario: Navigate within a wrapped paragraph

- **GIVEN** a paragraph wraps across visual lines and has sentence markers
- **WHEN** the learner activates or types a sentence
- **THEN** the paragraph keeps its natural wrapping
- **AND** markers stay aligned, readable, and operable without obscuring text

### Requirement: Keep eligible list items in the Inline typing surface

When list extraction is enabled and a list item's text is selected for
practice, Inline practice SHALL render and type that text in the source list
structure. Skipped or unselected list items SHALL remain read-only. Activating
a sentence marker in an eligible item SHALL type the selected item text without
dropping its list position.

#### Scenario: Type selected list items

- **GIVEN** list extraction is enabled and one or more list items are selected
  for the active chunk
- **WHEN** Inline practice renders the document
- **THEN** eligible list-item text appears in the active typing surface in
  list order
- **AND** each item retains a visible list marker
- **AND** list items outside the active selection remain read-only

#### Scenario: Keep one bullet across multiple typing segments

- **GIVEN** a selected source list item is split across multiple typing
  segments or visual lines
- **WHEN** Inline practice renders the item
- **THEN** all of its segments remain inside one semantic list item
- **AND** continuation text wraps beneath that same bullet
- **AND** neighboring source items retain their own single list markers

### Requirement: Keep sentence markers stable without source mapping

Sentence marker identity SHALL use a stable source anchor where available. In
a plain fallback piece it SHALL use the practice-piece identity and local
range offset, without claiming a Markdown source position. Identical sentences
SHALL remain independently addressable in either representation.

#### Scenario: Activate a fallback sentence marker

- **GIVEN** a typeable sentence has no reliable source-block identity
- **WHEN** the learner activates its marker
- **THEN** the marker resolves by practice-piece identity and local offset
- **AND** it does not assert an unknown Markdown source position

### Requirement: Preserve progress during sentence navigation

Sentence navigation SHALL support repeated jumps without changing the saved
Inline preference or adding a separate visible practice action. Skipped text
SHALL remain pending and receive no completion, statistics, or scheduling
credit. Genuine prior progress SHALL remain available. Pending and partial
sentences SHALL remain selectable; completed sentences SHALL remain visible
but their markers SHALL be disabled and activation SHALL be ignored.

#### Scenario: Jump without awarding skipped progress

- **GIVEN** the learner navigates past pending text or attempts to activate a
  completed sentence
- **WHEN** the new target becomes active
- **THEN** skipped text remains pending and receives no completion, statistics,
  or scheduling credit
- **AND** actual prior progress remains available
- **AND** a completed sentence does not become the active target

#### Scenario: Navigate duplicate sentences and reflow

- **GIVEN** identical sentences occur at different source positions
- **WHEN** the learner navigates to either sentence before or after resize
- **THEN** the selected occurrence remains independently addressable by its
  source position
- **AND** visual line reflow does not change semantic progress

### Requirement: Keep one canonical range progress state

The system SHALL keep one authoritative state for completed/partial ranges,
their typed values and chunk counters, and the active sentence/range. A range
identity SHALL use original chunk ID and canonical practice offsets; an
unmapped range SHALL also use its stable practice-piece ID.

#### Scenario: Preserve ranges outside the active session

- **GIVEN** the learner has partially typed one sentence
- **WHEN** the practice view projects another active sentence
- **THEN** the partial value and completion state remain in the canonical
  range state
- **AND** untyped and skipped ranges remain incomplete

### Requirement: Replace the active LineSession on navigation

Only one sequential LineSession SHALL be active at a time. It SHALL cover the
selected sentence through the remaining practice content. Before a jump
replaces it, the system SHALL merge its typed values, completion states, and
counters into canonical range state. The next session SHALL be projected from
that state, preserving prior ranges and leaving skipped ranges untouched.

#### Scenario: Jump from a partial range

- **GIVEN** the learner partially typed one sentence
- **WHEN** another sentence is activated
- **THEN** the partial feedback remains available at the first sentence
- **AND** the selected sentence becomes immediately typeable
- **AND** the new LineSession covers the selected sentence through the
  remaining practice content

### Requirement: Keep completed sentence markers disabled

A sentence with complete retained practice coverage SHALL remain visible in
the source document, but its marker SHALL be disabled and distinguishable from
pending or partial markers. The navigation handler SHALL reject activation of
a completed target, including stale activation events. Completion SHALL be
determined from actual retained range coverage, not one exact range ID.

#### Scenario: Ignore a completed sentence marker

- **GIVEN** a sentence's eligible text is fully complete, possibly across
  multiple or overlapping retained ranges
- **WHEN** the learner views or attempts to activate its marker
- **THEN** the marker remains visible and disabled
- **AND** the active practice position does not change

#### Scenario: Keep a partial sentence selectable

- **GIVEN** a sentence has retained partial input but is not complete
- **WHEN** the learner activates its marker
- **THEN** it becomes the active target
- **AND** its prior partial input is restored

#### Scenario: Restart the active chunk

- **GIVEN** completed and partial ranges exist in more than one chunk
- **WHEN** the learner restarts the active chunk
- **THEN** all ranges and counters in that original chunk reset to pending and
  zero activity
- **AND** progress and counters in every other chunk remain unchanged

#### Scenario: Reach the last sentence with gaps remaining

- **GIVEN** one or more eligible ranges remain pending
- **WHEN** the learner completes the final sentence in the document
- **THEN** pending ranges remain incomplete
- **AND** the document is not reported as fully practised or naturally
  finalized

#### Scenario: Complete a chunk after navigation

- **GIVEN** a chunk contains multiple eligible ranges
- **WHEN** some ranges are skipped or only partially typed
- **THEN** the chunk receives no completion credit
- **AND** it may be completed only after all required eligible content is
  actually practised

#### Scenario: Return to the earliest unfinished sentence

- **GIVEN** completed and pending sentences occur before and after the active
  sentence, including a sentence whose eligible text spans multiple chunks
- **WHEN** the active projection finishes or its timer reaches completion
- **THEN** the next unfinished sentence after the current position becomes
  active when one remains
- **AND** when no later unfinished sentence remains, the earliest unfinished
  sentence becomes active
- **AND** completed sentences are skipped
- **AND** all required content must be complete before whole-document results
  are shown

#### Scenario: Do not finish whole-document practice from a projection

- **GIVEN** a focused projection reports finished while required document text
  remains pending
- **WHEN** typing or a timer tick observes that finished phase
- **THEN** the shared whole-document completion decision selects unfinished
  content
- **AND** the results view is not shown

### Requirement: Keep deferred checkpoints coherent across navigation

Deferred checkpoint construction SHALL use a session and projection whose
range metadata belong to the same navigation state. Before replacing a
projection, its latest progress SHALL be captured against that projection.
Pending deferred work SHALL be replaced or resolved against the current
coherent state while retaining the active writer ownership guard.

#### Scenario: Navigate before a deferred save flushes

- **GIVEN** a checkpoint save is pending for the active sentence projection
- **WHEN** the learner activates another sentence before the flush
- **THEN** the old projection is captured with its own offsets and typed value
- **AND** the deferred save uses one coherent current session/projection
- **AND** checkpoint validation accepts the valid progress

### Requirement: Retry failed checkpoint writes

When a checkpoint write fails, dirty progress SHALL remain available for retry
on the next ordinary save or lifecycle flush using the latest coherent
snapshot. Retry behavior SHALL NOT use an aggressive loop or remove checkpoint
validation.

#### Scenario: Retry a failed checkpoint write

- **GIVEN** a checkpoint write fails while the attempt remains active
- **WHEN** the next ordinary save or close flush occurs
- **THEN** the latest coherent dirty progress is attempted again
- **AND** an older snapshot cannot overwrite newer progress

### Requirement: Preserve Inline spacing across typing segments

Internal typing-segment boundaries in Inline paragraphs and list items SHALL
not add visible horizontal padding, borders, or extra word spacing. Reserve
navigation gutter space once at the semantic block level. Actual source word
separators and exact-code whitespace SHALL remain meaningful.

#### Scenario: Render adjacent paragraph segments

- **GIVEN** one paragraph is represented by multiple typing segments
- **WHEN** the paragraph is displayed or a sentence becomes active
- **THEN** segment boundaries add no visible gap
- **AND** paragraph wrapping and ordinary word spacing remain natural

### Requirement: Keep code markers visible and multiline completion accurate

Sentence or block navigation markers in horizontally scrollable code SHALL
remain fully visible in a reserved code-block gutter. Long code lines SHALL
remain horizontally scrollable. Completion for multiline exact code SHALL
require all eligible code content, not only the first non-empty segment.

#### Scenario: Navigate a short code block

- **GIVEN** a short eligible code block has a navigation marker
- **WHEN** the code block is rendered or horizontally scrolled
- **THEN** the marker remains visible and does not cover code text
- **AND** long code lines retain horizontal scrolling

#### Scenario: Complete multiline exact code

- **GIVEN** an eligible exact-code block contains multiple non-empty lines
- **WHEN** the first line is completed but later lines remain pending
- **THEN** the code block and its containing practice range remain incomplete

### Requirement: Preserve eligible code and exact whitespace in place

Code typing eligibility SHALL NOT change a code block's container or position.
Skipped code SHALL remain visible and read-only. Exact code SHALL be typeable
in place while preserving indentation, repeated whitespace, and line breaks.
Comment-only eligibility SHALL expose only eligible comment text. Query
language blocks SHALL remain static and safe.

#### Scenario: Skip code

- **GIVEN** code practice is disabled for a fenced code block
- **WHEN** the Inline document is displayed
- **THEN** the original code block remains visible at its source position
- **AND** it has no typeable range or practice credit

#### Scenario: Type exact code

- **GIVEN** exact code practice is enabled for a fenced code block
- **WHEN** the learner practises the block in Inline mode
- **THEN** the code remains in its source block and is typeable there
- **AND** indentation, repeated spaces, and line breaks are preserved
- **AND** code eligibility does not trigger a whole-note layout fallback

### Requirement: Define exact-code keyboard input

Exact-code practice SHALL convert each literal tab to four practice spaces.
Pressing Tab SHALL type the same four-space sequence and SHALL NOT trigger
chunk restart. Tab conversion is not byte-exact matching and SHALL NOT modify
the source note.

#### Scenario: Type indentation with Tab

- **GIVEN** the next code input is four practice spaces
- **WHEN** the learner presses Tab
- **THEN** the four spaces are entered as practice input
- **AND** the chunk is not restarted
- **AND** the source Markdown is unchanged

### Requirement: Advance exact code by logical lines

Code line completion SHALL advance to the next logical line without
finalizing the chunk. Non-empty lines SHALL advance automatically only when
all expected characters are typed. Enter on an incomplete non-empty line SHALL
be ignored without advancing or recording a mistake. Empty lines SHALL remain
visible; Enter SHALL advance exactly one empty line, including each line in a
run of consecutive empty lines. Enter SHALL NOT submit or finish the chunk.

#### Scenario: Advance across code lines

- **GIVEN** exact code contains a completed line or an empty line
- **WHEN** the learner completes the non-empty line or presses Enter on an
  empty line
- **THEN** the next logical line is presented with its whitespace intact
- **AND** line advancement alone does not finalize the code chunk
- **AND** Enter on an incomplete non-empty line has no effect

#### Scenario: Restart exact code chunk

- **GIVEN** exact-code practice is active
- **WHEN** the learner activates the accessible Restart chunk control
- **THEN** the active original chunk's progress and counters reset
- **AND** other chunks' progress and counters remain unchanged
- **AND** Tab remains available to type code indentation

### Requirement: Preserve coarse source provenance

Fine-grained provenance SHALL NOT gate whole-document Inline mode. Extraction
SHALL emit stable practice-piece identity and document order, plus coarse
block ownership where known, before simplification, paragraph splitting, or
chunk merging. Preserve those values through the transformations. A typeable
block with known ownership but incomplete fine alignment SHALL use canonical
practice text within its semantic container.

#### Scenario: Split a long paragraph

- **GIVEN** an eligible paragraph is split into multiple practice parts
- **WHEN** the document is rendered
- **THEN** available source ranges are sliced or rebased for each part
- **AND** repeated text is not used to guess source positions
- **AND** splitting alone does not force a whole-note fallback
- **AND** practice-piece document order remains stable across the split

#### Scenario: A typeable block has incomplete fine-grained mapping

- **GIVEN** a typeable block has valid block identity but incomplete character
  provenance
- **WHEN** Inline practice renders the block
- **THEN** canonical practice text remains available within that block's
  semantic container
- **AND** uncertain character positions are not represented as exact
- **AND** eligible characters are not silently skipped or falsely completed

### Requirement: Degrade mapping failures safely

If block mapping is unavailable, render the content once as a plain Inline
fallback piece at its extraction-order position among mapped blocks and
identify reduced fidelity. Do not claim uncertain mappings are exact or
invent source positions. A local failure SHALL NOT change the saved
input-position preference or switch the whole note to Under/Below. The system
SHALL NOT omit eligible characters, fabricate mappings, mark untyped content
complete, or duplicate practice text.

#### Scenario: Mapping is unavailable for a block

- **GIVEN** a source block cannot be mapped precisely
- **WHEN** Inline practice renders the affected content
- **THEN** it remains available once in a continuous Inline surface at its
  extraction-order position
- **AND** reduced fidelity is identified without claiming exact character
  mapping
- **AND** the whole-note input-position preference is preserved

#### Scenario: Block identity cannot be recovered

- **GIVEN** eligible practice text has no reliable source-block identity
- **WHEN** the Inline surface renders that text
- **THEN** the text remains available once in a continuous plain Inline
  representation in extraction order
- **AND** reduced fidelity is identified
- **AND** no source position is invented and no duplicate practice copy appears
- **AND** it is interleaved with mapped blocks by extraction order
- **AND** sentence markers use its practice-piece identity and local offset

### Requirement: Recover from native render failures locally

If native rendering fails for a read-only block, replace only that element
with readable source text. Ignore stale callbacks from destroyed or replaced
stages. Native Markdown rendering SHALL use source-note context for relative
links and clean up with the view lifecycle.

#### Scenario: A read-only native render fails

- **GIVEN** native rendering fails for a read-only source block
- **WHEN** the failure is reported
- **THEN** only that block is replaced by readable source text
- **AND** the rest of the Inline document remains active
- **AND** callbacks from a destroyed or replaced stage do not alter the live
  document

#### Scenario: Render Markdown with source context

- **WHEN** a source block is rendered with the native Markdown renderer
- **THEN** relative links resolve against the source note
- **AND** the renderer is cleaned up with the practice view lifecycle

### Requirement: Preserve accurate per-chunk checkpoint statistics

Checkpoints SHALL persist the per-run counters and state required by existing
per-chunk summaries and restart behavior. Restoring a checkpoint SHALL NOT
infer corrected mistakes or redistribute aggregate counters among chunks when
that history is not present in the saved data. Missing historical metrics
SHALL remain unknown and SHALL NOT be represented as exact.

#### Scenario: Restore corrected mistakes across chunks

- **GIVEN** corrected mistakes occurred in more than one chunk before saving
- **WHEN** the learner resumes the checkpoint
- **THEN** each chunk's saved counters match the uninterrupted attempt
- **AND** subsequent chunk restart behavior remains consistent

### Requirement: Restore reliable progress from older checkpoints

An older checkpoint with compatible source/configuration, reliable typed
progress, and a reliable active position SHALL restore that progress. Missing
historical counters SHALL remain unknown; they SHALL NOT be reconstructed from
aggregate counters or final character states.

#### Scenario: Restore reliable older progress

- **GIVEN** an older checkpoint has reliable typed progress and active
  position but lacks some historical counters
- **WHEN** the checkpoint is opened
- **THEN** reliable progress is restored
- **AND** missing metrics remain unknown

### Requirement: Avoid scheduling from unknown checkpoint metrics

Practice SHALL remain available with restored progress when historical per-chunk
metrics are unknown. That chunk SHALL NOT produce a grading or scheduling
result until the learner restarts and completes it with newly measured
counters. Unreliable progress or active position SHALL start a fresh attempt.
A corrupt checkpoint SHALL permit a fresh attempt with a concise,
nonblocking notice.

#### Scenario: Continue when old counters are unknown

- **GIVEN** reliable old progress is restored but a chunk's counters are
  unknown
- **WHEN** the learner continues practice without restarting that chunk
- **THEN** the chunk produces no grading or scheduling result
- **AND** ordinary practice remains usable

#### Scenario: Start fresh when old state is unsafe

- **GIVEN** an older checkpoint has unreliable progress or active position,
  or a checkpoint is corrupt
- **WHEN** the learner opens practice
- **THEN** a fresh attempt is available
- **AND** a concise notice explains that saved progress could not be fully
  restored
- **AND** ordinary practice remains usable

### Requirement: Defer checkpoint construction until flush

Ordinary input SHALL mark the active attempt dirty without constructing or
cloning a full checkpoint snapshot. The snapshot SHALL be prepared when the
existing debounce or maximum-interval timer flushes. Existing bounded save
intervals and immediate flushes on pause, close, and meaningful boundaries
SHALL remain. Scheduled work SHALL NOT resurrect finalized or replaced
checkpoints.

#### Scenario: Type during a save interval

- **WHEN** the learner types multiple characters before a checkpoint flush
- **THEN** input updates the dirty state without building and cloning a full
  snapshot for every character
- **AND** a bounded timer still persists the latest state

#### Scenario: Finalize while a save is scheduled

- **GIVEN** a checkpoint save is scheduled and the attempt is finalized or
  replaced
- **WHEN** the scheduled work runs
- **THEN** it cannot recreate or overwrite the finalized/replaced checkpoint

### Requirement: Validate checkpoint input with session Unicode semantics

Checkpoint validation SHALL count typed input using the same normalized
Unicode character semantics as the session engine, including synthetic
separators. UTF-16 offsets used for slicing SHALL remain distinct from Unicode
code-point counts. Invalid or incompatible stored input SHALL NOT prevent a
fresh ordinary practice attempt.

#### Scenario: Save and restore Unicode mistakes

- **GIVEN** a partial attempt contains emoji, non-ASCII letters, or combining
  marks
- **WHEN** the checkpoint is validated and restored
- **THEN** validation uses the session engine's character semantics
- **AND** legitimate input is not rejected solely because UTF-16 length
  differs from code-point count
- **AND** backspace and partial-input restoration remain correct

### Requirement: Scope and finalize durable checkpoints safely

Durable checkpoints SHALL remain limited to whole-note Inline Copy with
device-local storage and one active writer. Compatibility SHALL require exact
source and practice configuration; theme and viewport changes alone SHALL NOT
invalidate a checkpoint.

#### Scenario: Resume unchanged source

- **GIVEN** a compatible whole-note Inline Copy checkpoint exists
- **WHEN** the learner reopens the unchanged note
- **THEN** progress, partial input, persisted counters, and active practice
  time are restored without replaying input
- **AND** offline time is excluded
- **AND** layout is recalculated for the current viewport

#### Scenario: Source or practice rules changed

- **GIVEN** raw Markdown or practice configuration differs from the saved
  checkpoint
- **WHEN** the learner opens practice
- **THEN** stale attempt state is not applied and a fresh attempt remains
  available

### Requirement: Restore range progress and active sentence

A checkpoint SHALL persist the same completed and partial ranges used by live
navigation, their stable range identities, and the active range/sentence
identity. Source position SHALL be stored when available.
Restoring SHALL recover non-contiguous progress and partial input without
replaying keystrokes. The checkpoint SHALL NOT use a separate progress model
from navigation and rendering.

#### Scenario: Resume after non-contiguous practice

- **GIVEN** sentences 1 and 2 are complete, sentences 3–5 are pending, and
  sentence 6 has partial input
- **WHEN** the learner closes and reopens the unchanged document
- **THEN** sentences 1 and 2 remain complete
- **AND** sentences 3–5 remain pending
- **AND** sentence 6 restores its partial input and active position

### Requirement: Finalize durable checkpoints safely

Closing, pausing, or switching away from an unfinished supported attempt SHALL
preserve it without recording a completed session. Finalization SHALL use one
stable summary identity and remove checkpoint state only after successful
persistence. Retries SHALL NOT duplicate statistics or scheduling credit.

#### Scenario: Finalize once after interruption

- **GIVEN** summary persistence or checkpoint removal is interrupted
- **WHEN** finalization is retried
- **THEN** the same summary identity is used
- **AND** statistics and scheduling credit are applied at most once
- **AND** checkpoint state is removed only after successful persistence

### Requirement: Keep completed-document review read-only

Completed-document review SHALL retain document structure and final character
feedback without active typing controls. It SHALL NOT mutate progress or
checkpoint state. Sentence markers SHALL be hidden in review.

#### Scenario: Open a completed-document review

- **GIVEN** a completed Inline document is shown for review
- **WHEN** the learner views its source structure and character results
- **THEN** no sentence marker, active input, or caret is shown
- **AND** progress and checkpoint state remain unchanged
