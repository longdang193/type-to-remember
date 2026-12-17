# Line practice

## ADDED Requirements

### Requirement: Inline character-state contrast

The Inline document SHALL make pending, correct, and incorrect characters
visibly distinguishable in light and dark themes. Completed lines SHALL retain
readable contrast. Shared character styling for Under, Below, Fade, and Hint
SHALL remain intact. Wrong characters SHALL retain a non-color cue where
supported.

#### Scenario: Distinguish pending and completed text

- **WHEN** a learner views pending and completed characters in an Inline Copy
  document
- **THEN** pending characters appear muted but readable
- **AND** correct and incorrect characters remain separately identifiable
- **AND** completed-line styling does not erase those differences
- **AND** wrong characters retain a non-color cue where supported

### Requirement: Keep Inline focus local

Inline focus indication SHALL remain local to the caret or active text and
SHALL NOT use a full-width active-row highlight.

#### Scenario: Focus an Inline practice range

- **WHEN** an Inline practice range receives keyboard focus
- **THEN** the caret or local focus cue identifies the active position
- **AND** the whole document row is not highlighted as a selected editor row

#### Scenario: Retain incorrect feedback after completion

- **GIVEN** a completed line contains an incorrect character
- **WHEN** it is shown in Inline document review
- **THEN** the character remains identifiable as incorrect by color and a
  non-color cue where supported

### Requirement: Separate document visibility from typing eligibility

Inline Copy SHALL keep the original document's ordered content visible
independently from typing eligibility. Existing extraction settings SHALL
determine which text is typeable. Excluded content SHALL remain visible in
place and SHALL NOT contribute to practice feedback, progress, statistics, or
scheduling. Frontmatter and comments SHALL remain hidden as in reading view.

#### Scenario: Display excluded content

- **GIVEN** a source document contains code, math, or another block excluded
  from typing by current settings
- **WHEN** the learner practises in Inline Copy
- **THEN** the excluded block remains visible at its original document position
- **AND** it has no typeable range or typing feedback
- **AND** it contributes no typing or scheduling credit

### Requirement: Preserve source document structure

The Inline document SHALL retain semantic structure and source position for
supported headings, paragraphs, lists, quotes, callouts, tables, code, math,
images, and other blocks. Typeable source ranges SHALL map to existing practice
content without duplicate rendered text.

#### Scenario: Preserve heading hierarchy and location

- **GIVEN** a source document contains nested headings and eligible heading
  practice is enabled
- **WHEN** it is displayed for Inline Copy practice
- **THEN** heading levels and source order are retained
- **AND** each eligible heading is represented once in its original location

#### Scenario: Review completed source document

- **GIVEN** an Inline Copy session has completed
- **WHEN** the learner opens document review
- **THEN** the source-aware structure and final character feedback are shown
- **AND** read-only blocks remain distinct from typeable ranges

#### Scenario: Preserve line and paragraph boundaries

- **GIVEN** source Markdown contains explicit hard breaks, soft breaks, and
  paragraph boundaries
- **WHEN** the document is presented for Inline practice
- **THEN** hard breaks and paragraph boundaries retain their source meaning
- **AND** soft breaks follow reading-view behavior

### Requirement: Map practice text to source positions

The system SHALL emit provenance alongside extraction and chunking so
normalized practice ranges map to source ranges or are explicitly marked
synthetic. Raw-source and practice-string slicing offsets SHALL use UTF-16 code
units; character-feedback indices SHALL use Unicode code points. Existing
practice text, chunk IDs, hashes, and separator accounting SHALL remain
unchanged. Mapping SHALL NOT depend on global text search or visual line layout.

#### Scenario: Map normalized and synthetic text

- **GIVEN** source formatting, repeated spaces, excluded inline math, or
  paragraph joiners are normalized during extraction
- **WHEN** practice ranges are mapped to document blocks
- **THEN** source spans and synthetic separators are distinguished explicitly
- **AND** every eligible practice character is represented exactly once
- **AND** synthetic separators do not appear as duplicate document text

#### Scenario: Preserve mappings across layout changes

- **WHEN** the Inline document is resized and visual lines are recalculated
- **THEN** source mappings and semantic practice progress remain unchanged

### Requirement: Map common Markdown transformations

Provenance SHALL map eligible headings and common paragraph transformations,
including emphasis, Markdown link labels, collapsed whitespace, excluded inline
math gaps, and LF/CRLF soft-line normalization. Removed markup and excluded
content SHALL NOT become typeable ranges. Unsupported transformations SHALL
return a detectable failure for the document-level fallback.

#### Scenario: Map formatted text around excluded math

- **GIVEN** a paragraph contains emphasized text, repeated whitespace, and
  excluded inline math
- **WHEN** the existing extraction pipeline produces practice text
- **THEN** eligible normalized text maps to its contributing source spans
- **AND** excluded math remains a visible gap without practice feedback
- **AND** canonical practice text and chunk identity remain unchanged

### Requirement: Support initial Inline target types

Inline SHALL support headings and ordinary prose as initial typeable targets.
List and quote text MAY be inline targets where caret geometry is compatible.
Eligible complex code or math SHALL remain typeable through one readable
in-place literal target or the existing Under/Below layout for that note.

#### Scenario: Type eligible styled content in place

- **GIVEN** a heading or prose block is eligible under current extraction
  settings and has supported caret geometry
- **WHEN** it is displayed for Inline Copy practice
- **THEN** its eligible text is typed once at its source position
- **AND** existing matching and character feedback are used

### Requirement: Fall back safely for unsupported Inline content

Unsupported rendering, source mapping, or caret placement SHALL NOT block
ordinary practice or silently omit eligible text. A note-level Under/Below
fallback SHALL include a brief explanation. Native Markdown rendering SHALL
use the source note context for relative links and clean up with the view.

#### Scenario: Fall back when an inline target is unsupported

- **GIVEN** a block cannot be rendered or mapped with reliable caret placement
- **WHEN** Inline practice starts for the note
- **THEN** the note remains practicable with the existing Under/Below layout
- **AND** a brief explanation is shown without blocking practice
- **AND** the typeable content is not duplicated or silently dropped
- **AND** Fade, Hint, and saved input-position preferences remain unchanged

### Requirement: Semantic sentence navigation

Inline practice SHALL identify eligible sentences by stable source position,
independent of visual line wrapping. An accessible button or gutter marker with
a label and tooltip SHALL appear at each sentence start and distinguish
viewport-only navigation from practice initiation. Navigating to a sentence
SHALL change the viewport without changing attempt progress.

#### Scenario: Navigate to a sentence

- **WHEN** the learner activates a sentence navigation button
- **THEN** the selected sentence is brought into view without changing typing
  progress
- **AND** keyboard users can reach and activate the control
- **AND** the sentence control is anchored at the semantic sentence start

#### Scenario: Distinguish navigation from practice initiation

- **WHEN** a learner activates a sentence marker
- **THEN** “Go to sentence” only changes the viewport
- **AND** “Practise from here” is a separate action that starts a focused attempt

#### Scenario: Practise from a later sentence

- **GIVEN** the learner starts a focused attempt at a sentence after pending
  content
- **WHEN** the learner completes the focused attempt
- **THEN** only actually typed content is recorded as practised
- **AND** skipped sentences remain pending
- **AND** no partially practised chunk receives full completion credit
- **AND** the attempt ends at the end of the selected practice content
- **AND** partial original chunks are explicitly marked incomplete
- **AND** fully covered original chunks may use normal completion rules
- **AND** the main attempt and its checkpoint remain unchanged
- **AND** focused-attempt time is not added to the main attempt
- **AND** the focused attempt starts with clean feedback independent of the
  saved main-attempt feedback

#### Scenario: Segment German and repeated sentences

- **GIVEN** a document contains German abbreviations, Unicode text, or repeated
  identical sentences
- **WHEN** sentence anchors are created
- **THEN** boundaries follow sentence segmentation rather than visual lines
- **AND** repeated sentences retain distinct source-position identities

### Requirement: Scope durable Inline checkpoints

The first release SHALL provide durable checkpoints for whole-note Inline Copy
only, with one device-local checkpoint per note and compatible configuration.
Other scopes and modes SHALL remain usable and clearly indicate that durable
resume is unavailable. At most one active writer SHALL own a checkpoint.

#### Scenario: Open a note with an existing active view

- **GIVEN** the same note already has an active practice view
- **WHEN** the learner opens the note for Inline practice again
- **THEN** the existing view is focused where possible
- **AND** a second active checkpoint writer is not created

#### Scenario: Use a mode without durable checkpoint support

- **GIVEN** the learner selects a session scope or mode outside whole-note
  Inline Copy
- **WHEN** the learner starts practice
- **THEN** practice remains available with the existing session lifecycle
- **AND** the interface indicates that durable resume is unavailable

### Requirement: Validate checkpoint compatibility

The system SHALL store unfinished attempt checkpoints separately from completed
session history and restore only when exact raw Markdown, extraction/matching
rules, level, preset, and compatible schema/pipeline versions match. Theme and
viewport width SHALL NOT affect compatibility.

#### Scenario: Validate source and cosmetic changes

- **GIVEN** a checkpoint exists for a note
- **WHEN** only its theme or viewport width changes
- **THEN** the checkpoint remains compatible
- **WHEN** its raw Markdown or practice rules change
- **THEN** stale attempt state is not restored

### Requirement: Restore sufficient attempt state

A checkpoint SHALL retain canonical practice position, partial input or
equivalent character state, progress counters, key and weak-word tallies,
restart baseline, fixed attempt ID/start time, and active practice time. Restore
SHALL NOT replay keystrokes or increment counters. Checkpoint writes SHALL have
a maximum interval and SHALL NOT occur on every keystroke.

#### Scenario: Resume unchanged source

- **GIVEN** a compatible checkpoint exists for a document whose Markdown
  content is unchanged
- **WHEN** the learner reopens Inline practice
- **THEN** active position, partial input, character feedback, and active
  practice time, counters, tallies, and restart baseline are restored
- **AND** layout is recalculated for the current viewport
- **AND** restoration does not replay input or increment statistics
- **AND** the attempt remains paused until the learner resumes
- **AND** offline time does not affect active time or key-speed metrics

#### Scenario: Offer resume or start over

- **GIVEN** a valid compatible checkpoint exists for the whole note
- **WHEN** the learner opens Inline Copy practice
- **THEN** Resume and Start over are offered
- **AND** Start over requires an explicit replace or discard choice

#### Scenario: Source or practice rules changed

- **GIVEN** a checkpoint exists but source Markdown or typing eligibility/
  matching configuration has changed
- **WHEN** the learner opens practice
- **THEN** stale character state is not applied
- **AND** the learner can start a fresh attempt
- **AND** cosmetic theme or viewport changes alone do not invalidate it

#### Scenario: Checkpoint is missing or corrupt

- **WHEN** checkpoint data is absent or cannot be restored
- **THEN** normal new practice remains available
- **AND** the failure does not block the document

#### Scenario: Save during sustained typing

- **WHEN** typing continues without a sentence or chunk boundary
- **THEN** a maximum checkpoint save interval still bounds the unsaved work
- **AND** boundary saves are coalesced without writing on every keystroke

### Requirement: Finalize and remove checkpoints safely

Closing, pausing, or switching away from an unfinished supported attempt SHALL
save its checkpoint without recording a completed session. Explicit Finish and
natural completion SHALL freeze and persist one stable summary before removing
the checkpoint. Retries SHALL use the same attempt identity and summary so
statistics and scheduling are credited at most once. Stale writes SHALL NOT
resurrect a finalized checkpoint.

#### Scenario: Finalize a resumed attempt once

- **GIVEN** a resumed attempt is completed while a checkpoint exists
- **WHEN** summary persistence or checkpoint removal is interrupted and retried
- **THEN** the attempt contributes to statistics and scheduling at most once
- **AND** the checkpoint is removed only after successful finalization
- **AND** retry uses the same summary ID, end time, and destination month
- **AND** temporary/backup state cannot restore a finalized attempt

#### Scenario: Preserve an unfinished attempt

- **WHEN** the learner pauses, closes the view, switches to another note, or
  switches to an incompatible practice mode
- **THEN** the supported attempt is saved as unfinished
- **AND** it is not also recorded as a completed session

#### Scenario: Start over from a checkpoint

- **GIVEN** a valid checkpoint exists
- **WHEN** the learner chooses Start over
- **THEN** replacement or discard is explicitly confirmed
- **AND** a fresh attempt remains available if checkpoint saving fails

#### Scenario: Handle checkpoint storage failure

- **WHEN** checkpoint or final-summary storage fails
- **THEN** ordinary practice remains usable
- **AND** recoverable state is retained where possible with a nonblocking warning
