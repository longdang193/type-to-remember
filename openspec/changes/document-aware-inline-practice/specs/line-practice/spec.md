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
where supported. Fade and Hint semantics SHALL remain intact. Line input
position controls for Under and Below are deprecated by this change; this
requirement does not remove Words or Race typing styles.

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

- **GIVEN** the sentence has pending or partial required practice input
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
- **THEN** the earlier paragraph text remains visible with its canonical
  pending, partial, or completed feedback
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

#### Scenario: Keep source feedback aligned after a supplementary mismatch

- **GIVEN** expected source text contains a supplementary Unicode character
- **WHEN** the learner types a different supplementary character before
  continuing with later source characters
- **THEN** feedback for later characters remains aligned to their expected
  source positions
- **AND** source offsets advance by the expected character's UTF-16 width,
  not the typed character's width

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

### Requirement: Keep excluded inline content visible and read-only

Excluded inline content SHALL remain visible in source position without being
required or credited as typing. Preserve meaningful separators and sentence
boundaries; a local render failure SHALL NOT block surrounding eligible
prose.

#### Scenario: Type around inline math and links

- **GIVEN** eligible prose contains an inline or display formula or a
  Markdown link between ordinary words
- **WHEN** Inline practice renders and types the prose
- **THEN** the formula and link remain visible in their source positions
- **AND** only surrounding eligible prose is required input
- **AND** meaningful spaces remain between the surrounding words
- **AND** relative link and embed rendering retains the original note path
- **AND** Include Maths is not active in document-aware Inline or Type Block

#### Scenario: Keep link labels and decorative elements read-only

- **GIVEN** eligible prose contains a Markdown link, wikilink, autolink,
  decorative icon or emoji, image, or embed
- **WHEN** Inline practice renders and types the prose
- **THEN** the element remains visible at its source position
- **AND** its label or decorative content is not required input or typing
  credit
- **AND** decorative symbol handling does not strip arbitrary prose symbols

#### Scenario: Keep read-only content at a paragraph boundary

- **GIVEN** excluded math, an icon, image, or embed occurs at the beginning,
  end, or typing-line boundary of eligible prose
- **WHEN** the Inline document is rendered
- **THEN** the excluded element remains in its source position
- **AND** its presence does not create typing credit, a false sentence
  boundary, or a gap that blocks typing

#### Scenario: Preserve separators around excluded inline content

- **GIVEN** prose contains `A $x$ B`, `$x$ is the solution`, or
  `The solution is $x$`
- **WHEN** formulas are excluded from document-aware Inline practice
- **THEN** the required prose is respectively `A B`, `is the solution`, or
  `The solution is`
- **AND** a meaningful word separator remains where needed, without hidden
  separator keystrokes or synthetic typing credit

#### Scenario: Render an entirely read-only paragraph

- **GIVEN** a paragraph contains only excluded math, links, or embeds
- **WHEN** the Inline document is rendered
- **THEN** the original content remains visible with no typing target or
  sentence marker
- **AND** later eligible prose remains accessible

#### Scenario: Preserve literal exact-code content

- **GIVEN** eligible exact code contains formulas, URLs, emoji, or
  Markdown-looking characters
- **WHEN** exact-code practice is prepared
- **THEN** those characters remain literal required code input
- **AND** prose-only exclusions do not strip or reinterpret them

#### Scenario: Keep a local renderer failure read-only

- **GIVEN** a decorative or plugin-provided inline element cannot be rendered
  by an available native renderer
- **WHEN** the surrounding prose is practised
- **THEN** local fallback does not add the excluded element to required input
- **AND** typing the surrounding eligible prose continues

#### Scenario: Preserve exact-code characters

- **GIVEN** eligible exact code contains math-like text, URLs, emoji, or
  Markdown-looking characters
- **WHEN** exact-code practice is prepared
- **THEN** those characters remain literal required code input
- **AND** prose-only exclusions do not strip or reinterpret them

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

### Requirement: Keep the document stage and input mounted during practice

During ordinary typing, sentence selection, and automatic progression, Inline
practice SHALL keep its document stage and real input mounted and update the
caret, underline, feedback, and marker state in place. It MAY recreate them
when the source document, extraction configuration, or practice session
changes.

#### Scenario: Continue through ordinary sentence navigation

- **GIVEN** an Inline practice session is active
- **WHEN** the learner types, selects another unfinished sentence, or advances
  automatically
- **THEN** the document stage and real input remain mounted
- **AND** caret, underline, feedback, and marker state follow the active
  canonical position
- **AND** the input retains focus for continued typing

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

The existing `LineSession` SHALL own one authoritative state for
completed/partial ranges and their typed values. A range identity SHALL use
original chunk ID and canonical practice offsets; an unmapped range SHALL also
use its stable practice-piece ID. Checkpoints SHALL serialize session state
for durable Resume.

#### Scenario: Preserve ranges outside the active session

- **GIVEN** the learner has partially typed one sentence
- **WHEN** the active sentence moves to another range
- **THEN** the partial value and completion state remain in the canonical
  range state
- **AND** untyped and skipped ranges remain incomplete

### Requirement: Keep active chunk position separate from completed count

The active chunk position SHALL come from the active run's original chunk
index. The completed-chunk count SHALL remain a count and SHALL NOT be used as
an active position or as an index for selecting the next unfinished run.

#### Scenario: Keep active position independent of completion count

- **GIVEN** a restored session has an unfinished active chunk before a later
  chunk that is already complete
- **WHEN** the learner types or advances from the active chunk
- **THEN** the snapshot and caret identify the actual active chunk
- **AND** the completed-chunk count remains an independent statistic
- **AND** completion advances to the next unfinished chunk rather than
  indexing the run list by the number of completed chunks

### Requirement: Reconcile edits in overlapping progress ranges

When resolving legacy overlapping ranges or applying an edit, the actual
edited interval SHALL replace superseded coverage while preserving coverage
outside it. Backspace to empty replaces the edited interval. Untouched
completed and partial ranges remain unchanged.

#### Scenario: Restore partial input from overlapping ranges

- **GIVEN** an older broad range stores `Congestiox`, the latest edited
  interval stores `Congesti`, and unrelated completed content exists outside
  that interval
- **WHEN** the learner navigates away, closes and reopens, then returns
- **THEN** restoration uses the latest edited interval rather than first-match
  order, longest-prefix selection, or a union of stale overlaps
- **AND** `ox` is not reintroduced
- **AND** completed progress outside the edited interval remains unchanged

### Requirement: Navigate by moving the active position in the existing session

Sentence navigation SHALL move the active position in the existing
`LineSession`. A navigation action SHALL NOT reconstruct a session or use
checkpoint serialization to move the caret. The session, per-chunk counters,
focus-managed input, and mounted document SHALL remain in place. Navigation
preserves canonical progress and leaves skipped ranges untouched.

#### Scenario: Jump from a partial range without replacing the session

- **GIVEN** the learner partially typed one sentence
- **WHEN** another sentence is activated
- **THEN** the partial feedback remains available at the first sentence
- **AND** the selected sentence becomes immediately typeable
- **AND** the existing session and its counters remain in place
- **AND** the caret moves to the selected sentence in the same document

### Requirement: Resolve progress identically for feedback and completion

Rendering, sentence completion, whole-document completion, summary credit,
and Resume SHALL use the same resolved session progress. Pending state from an
untouched range SHALL NOT erase retained feedback. Real edits supersede
prior state only inside the edited interval. Automatically consumed characters
remain distinct from typed input and SHALL NOT affect typing statistics.

#### Scenario: Keep partial feedback visible after navigation

- **GIVEN** the learner typed `Congestion` in
  `Congestion control to protect the network`
- **WHEN** the learner navigates to another sentence
- **THEN** the Congestion sentence remains incomplete and its marker remains
  enabled
- **AND** the `Congestion` prefix retains correct feedback while the
  untouched suffix remains pending
- **AND** returning restores the same partial input and caret position

#### Scenario: Apply a real edit without erasing untouched ranges

- **GIVEN** retained progress contains a completed sentence and a partial
  sentence in different canonical intervals
- **WHEN** the learner edits or deletes the partial sentence's current input
- **THEN** only that edited interval reflects the latest input
- **AND** untouched completed and partial intervals retain their prior state
- **AND** backspaced characters do not regain old feedback or input

### Requirement: Treat unresolved mapping as incomplete required coverage

Failure to resolve a visual sentence range SHALL NOT remove canonical
practice characters from completion requirements. Missing or partial mapping
SHALL NOT establish sentence or document completion. Eligible unresolved text
SHALL remain typeable through the existing canonical fallback.

#### Scenario: Keep an unresolved part of a sentence incomplete

- **GIVEN** a sentence contains multiple required canonical ranges and one
  range cannot be resolved to a rendered line
- **WHEN** sentence completion is evaluated
- **THEN** unresolved required characters remain incomplete unless canonical
  input state proves their coverage
- **AND** practice continues through the local fallback without dropping the
  text or disabling its available navigation

### Requirement: Derive whole-document completion and summary from required coverage

Whole-document completion and chunk summary credit SHALL derive from the same
required canonical practice coverage. Sentence markers SHALL be navigation
controls and SHALL NOT define which eligible content is required. An empty or
incomplete resolved marker set SHALL NOT establish document completion.

#### Scenario: Keep eligible content pending when its marker is unavailable

- **GIVEN** an eligible chunk contains required text but no sentence marker
  can be resolved for some or all of it
- **WHEN** document completion and summary credit are evaluated
- **THEN** the missing marker does not make the required text complete
- **AND** the text remains available through the canonical fallback
- **AND** document completion and chunk summary credit agree about required
  coverage

### Requirement: Separate completed coverage from correction availability

Sentence completion SHALL require canonical accepted coverage of every
required character, from typed input or explicit auto-consumption. A range-level
completed flag SHALL NOT cover characters lacking that evidence, and newer
partial or reset progress SHALL invalidate stale completion. Markers, character
feedback, navigation, and automatic progression SHALL use this same decision;
stale activations SHALL be rejected.

With Stop on error off, a fully entered sentence with accepted mistakes SHALL
remain complete for sequential progression and Tab navigation, but its marker
SHALL offer correction until those mistakes are fixed or the session is
finalised. A completed sentence without mistakes SHALL remain disabled.

#### Scenario: Correct a finished sentence without restarting it

- **GIVEN** a finished sentence contains one or more genuine mistyped characters
- **WHEN** the learner activates its marker
- **THEN** the caret moves to the first mistake, leaving all other input intact
- **AND** supplying the correct character updates its feedback and moves to the
  next mistake, or returns to the previous typing position if there are none
- **AND** Escape or Tab can leave correction without losing the previous position
- **AND** the original incorrect keystrokes remain in accuracy statistics

#### Scenario: Review errors before finalising an untimed session

- **GIVEN** an untimed Inline Copy session reaches the end with correctable errors
- **THEN** the learner can correct the errors or select Finish session to save
  the result as-is
- **AND** a supported checkpoint saves the current corrections until finalisation
- **AND** the finalised result is read-only

#### Scenario: Keep a partially typed sentence marker available after a jump

- **GIVEN** a sentence such as “Congestion control to protect the network” is
  pending
- **AND** the learner types only “Congestion”
- **WHEN** the learner activates a different sentence
- **THEN** the first sentence marker remains enabled because required
  characters remain uncovered
- **AND** the typed prefix retains its accepted character feedback while the
  remaining characters stay pending
- **AND** returning to the first sentence restores the partial input

#### Scenario: Resume an unfinished sentence that wraps across typing lines

- **GIVEN** a sentence in a paragraph or list item has a fully typed first
  typing line and partial input on its continuation
- **WHEN** the learner navigates away and then returns using the sentence
  marker or keyboard navigation
- **THEN** the caret resumes after the retained input on the continuation
- **AND** the learner can type the rest without retyping the earlier line

#### Scenario: Ignore stale range completion beyond typed coverage

- **GIVEN** a retained range has a completed flag but its typed and
  automatically consumed progress leaves required sentence characters
  uncovered
- **WHEN** sentence completion and marker state are evaluated
- **THEN** the uncovered characters keep the sentence incomplete
- **AND** the marker remains enabled and the sentence remains eligible for
  navigation

#### Scenario: Check every character before completing a sentence

- **GIVEN** the active sentence contains more than one required character and
  Stop on error is disabled
- **WHEN** the learner types only its first required character
- **THEN** the sentence remains incomplete
- **AND** its marker remains enabled
- **AND** completion is reported only after every required character is
  accepted or explicitly auto-consumed

#### Scenario: Do not complete fully typed incorrect input when Stop on error is on

- **GIVEN** Stop on error is enabled and at least one required character is
  incorrect
- **WHEN** the learner has entered text up to the end of the sentence
- **THEN** typed length alone does not complete the sentence
- **AND** its marker remains enabled until the typing engine accepts the
  incorrect character

#### Scenario: Require coverage for every resolved anchor range

- **GIVEN** a sentence spans multiple source ranges and only some ranges have
  reliable mapping or accepted progress
- **WHEN** completion is evaluated
- **THEN** the unresolved or uncovered range prevents sentence completion
- **AND** partially resolved anchors do not prove whole-sentence completion

#### Scenario: Ignore a completed sentence marker

- **GIVEN** a sentence's eligible text is fully complete, possibly across
  multiple or overlapping retained ranges
- **WHEN** the learner views or attempts to activate its marker
- **THEN** the marker remains visible and disabled
- **AND** its appearance is muted and its hover style does not imply activation
- **AND** the active practice position does not change

#### Scenario: Complete a sentence with accepted errors

- **GIVEN** Stop on error is disabled and the typing engine accepts the full
  sentence despite one or more incorrect characters
- **WHEN** the sentence completes
- **THEN** its marker immediately becomes disabled and visibly muted
- **AND** mouse navigation, keyboard navigation, and automatic progression
  treat it as complete

#### Scenario: Refresh a marker when progress is reset

- **GIVEN** a sentence marker is disabled because its sentence is complete
- **WHEN** the learner restarts its original chunk
- **THEN** the affected marker immediately becomes enabled and pending
- **AND** other chunks' markers retain their completion state

### Requirement: Skip completed sentences inside the active session

Sequential typing SHALL advance past completed sentences within the active
`LineSession`. It SHALL preserve session progress and continue at the next
unfinished sentence without replaying completed input or crediting skipped
content.

#### Scenario: Continue after a completed sentence inside the active session

- **GIVEN** sentences 1, 3, and 5 are complete, sentence 2 is active, and
  sentence 4 is pending
- **WHEN** the learner completes sentence 2 and then sentence 4
- **THEN** progression advances directly from sentence 2 to sentence 4
- **AND** completed sentences 3 and 5 are not replayed
- **AND** document results appear without requiring sentences 3 or 5 again

#### Scenario: Keep the active sentence after every input event

- **GIVEN** the active sentence is unfinished, the immediately following
  sentence is complete, and a later sentence is pending
- **WHEN** the learner types one character or word into the active sentence
- **THEN** after that input event the active sentence remains the typing target
- **AND** the completed neighbor does not cause a jump to the later pending
  sentence
- **WHEN** the active sentence is completed
- **THEN** normal progression skips the completed neighbor and selects the
  next unfinished sentence

### Requirement: Respect configured exercise limits

When a timed or word-count exercise reaches its configured limit, the exercise
SHALL end and retain partial progress. Stopping at a limit SHALL NOT mark
unfinished document content complete, award document-completion credit, or
start another session. Unlimited whole-document practice SHALL continue
until all required content is complete.

#### Scenario: End a timed exercise with unfinished content

- **GIVEN** a time limit is configured and required document content remains
  unfinished
- **WHEN** the time limit is reached
- **THEN** the exercise ends with its current partial progress
- **AND** unfinished content remains pending without document-completion
  credit
- **AND** the session remains at its configured exercise limit

#### Scenario: End a word-count exercise at its target

- **GIVEN** a word-count target is configured and reached before the document
  is complete
- **WHEN** the target is reached
- **THEN** the exercise ends with partial progress and no false document
  completion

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
- **WHEN** input or a non-terminal timer tick reaches an exhausted active range
  observes its finished phase
- **THEN** the next unfinished sentence after the current position becomes
  active when one remains
- **AND** when no later unfinished sentence remains, the earliest unfinished
  sentence becomes active
- **AND** completed sentences are skipped
- **AND** all required content must be complete before whole-document results
  are shown

#### Scenario: Do not finish whole-document practice from an active range

- **GIVEN** the active range is finished while required document text remains
  pending
- **WHEN** typing or a non-terminal timer tick observes that finished phase
- **THEN** the shared whole-document completion decision selects unfinished
  content
- **AND** the results view is not shown

### Requirement: Keep deferred checkpoints coherent across navigation

Deferred checkpoint construction SHALL serialize one coherent current
`LineSession` state. Pending deferred work SHALL be replaced or resolved
against the latest session state while retaining the active writer ownership
guard. Checkpoint serialization SHALL NOT be needed to navigate in memory.

#### Scenario: Navigate before a deferred save flushes

- **GIVEN** a checkpoint save is pending for the active session
- **WHEN** the learner activates another sentence before the flush
- **THEN** the session retains its typed values and moves its active position
- **AND** the deferred save serializes one coherent current session state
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
Tab and Shift+Tab SHALL navigate unfinished sentences and SHALL NOT insert
indentation or restart a chunk. Space remains available for code whitespace.
Tab conversion is not byte-exact matching and SHALL NOT modify the source
note. Inline practice SHALL expose an accessible Restart chunk control.

#### Scenario: Navigate instead of inserting code indentation

- **GIVEN** exact-code practice is active and the practice input has focus
- **WHEN** the learner presses Tab or Shift+Tab
- **THEN** the next or previous unfinished sentence is activated when one
  exists in that direction
- **AND** the chunk is not restarted
- **AND** no indentation characters are inserted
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
- **AND** Tab remains available for sentence navigation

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
invent source positions. A local failure SHALL keep Line practice in Inline
and use its block-local fallback. The system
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
source and effective practice configuration, including eligible inline
content; theme and viewport changes alone SHALL NOT invalidate a checkpoint.

#### Scenario: Resume unchanged source

- **GIVEN** a compatible whole-note Inline Copy checkpoint exists
- **WHEN** the learner reopens the unchanged note
- **THEN** progress, partial input, persisted counters, and active practice
  time are restored without replaying input
- **AND** offline time is excluded
- **AND** layout is recalculated for the current viewport

#### Scenario: Keep a loaded checkpoint paused until Resume

- **GIVEN** a compatible checkpoint contains saved progress
- **WHEN** the learner opens the practice view
- **THEN** the saved position and progress are prepared while input remains
  paused
- **AND** typing, the active timer, Tab/Shift+Tab, and marker activation do not
  start or advance practice while the choice is pending
- **AND** typing and the active timer begin only after the learner selects
  Resume

#### Scenario: Preserve the checkpoint while the choice is pending

- **GIVEN** a checkpoint has loaded and the learner has not selected Resume
  or Start over
- **WHEN** the learner waits or closes the practice view
- **THEN** the checkpoint contents remain unchanged
- **AND** time spent waiting is not counted as active practice time

#### Scenario: Start over from the resume choice

- **GIVEN** a compatible checkpoint is loaded and the learner is choosing how
  to continue
- **WHEN** the learner selects Start over through the existing confirmation
- **THEN** practice begins as a fresh attempt without applying the saved
  progress
- **AND** the action affects only the selected attempt

#### Scenario: Resolve Resume from canonical position

- **GIVEN** a checkpoint's active sentence identity is stale or points to a
  completed sentence
- **AND** its original chunk identity and canonical source offset identify an
  unfinished range
- **WHEN** the learner selects Resume
- **THEN** practice resumes at that canonical position, independent of visual
  line indices
- **AND** the sentence's retained partial input and caret position are restored
- **AND** when that position cannot be resolved, practice selects the
  earliest unfinished range, including when the saved position points to
  excluded content or the document end while gaps remain

#### Scenario: Preserve partial input when its visual anchor is unavailable

- **GIVEN** a checkpoint retains partial input for an unfinished canonical
  range but its visual sentence anchor cannot be resolved
- **WHEN** the learner selects Resume
- **THEN** the partial range remains available and is not discarded
- **AND** practice continues from the earliest reliable unfinished position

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

#### Scenario: Restore corrected partial input and optional punctuation

- **GIVEN** a checkpoint was saved after correcting partial input with
  backspace and after optional punctuation was auto-consumed
- **WHEN** the learner resumes
- **THEN** the latest corrected prefix is restored without deleted characters
- **AND** auto-consumed punctuation retains neutral feedback without typing
  credit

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

### Requirement: Continue practice when sentence resolution fails

If the active range finishes while required canonical practice remains,
and the next sentence anchor cannot be resolved, Inline practice SHALL
continue at the first unfinished canonical practice position. An unresolved
or partially resolved anchor SHALL NOT count as completion. Recovery SHALL use
the existing practice text, range state, and local fallback; it SHALL NOT add
a retry state machine or discard eligible content.

#### Scenario: Continue at canonical progress after anchor resolution fails

- **GIVEN** the active range is finished and required canonical practice
  remains pending
- **AND** no valid source sentence anchor can be resolved
- **WHEN** input completion or a timer transition advances practice
- **THEN** practice continues from the first unfinished canonical position
- **AND** unresolved or partially mapped ranges remain pending until actually
  accepted by the typing engine
- **AND** the session advances rather than remaining at a finished range

### Requirement: Use Inline as the only Line input position

Line practice SHALL use Inline as its only input position. The session bar and
plugin settings SHALL NOT offer Under or Below as Line input positions.
Existing Under or Below preferences SHALL normalize to Inline without a
dialog. Rendering failures SHALL use local Inline fallback behavior and SHALL
NOT switch to another input position. Copy, Fade, and Hint learning semantics
and Words or Race typing styles SHALL remain available.

#### Scenario: Normalize a saved alternate Line position

- **GIVEN** a saved Line-practice preference requests Under or Below input
- **WHEN** plugin settings load or a Line practice session starts
- **THEN** the effective and saved Line input position is Inline
- **AND** no migration dialog is shown

#### Scenario: Keep recovery within Inline

- **GIVEN** a source block cannot use precise mapped Inline rendering
- **WHEN** the learner practises its eligible content
- **THEN** the block or practice piece uses local plain Inline recovery
- **AND** the whole document does not switch to Under or Below
- **AND** Fade and Hint retain their existing learning behavior

#### Scenario: Preserve Fade and Hint presentation in Inline fallback

- **GIVEN** Copy, Fade, or Hint is selected and eligible text uses Inline
  fallback rendering
- **WHEN** the learner practises the text
- **THEN** Copy retains the full reference prompt
- **AND** Fade retains its typed-character fading behavior
- **AND** Hint retains its existing masking and does not reveal concealed
  answer text

### Requirement: Navigate unfinished sentences with Tab keys

With the practice input active, Tab SHALL select the next unfinished sentence
and Shift+Tab the previous one, using the existing activation path from the
canonical caret position. Navigation SHALL skip completed sentences and
preserve partial input and feedback. Manual navigation SHALL NOT wrap. Tab
SHALL NOT restart a chunk or insert code indentation.

#### Scenario: Skip completed sentences forward and backward

- **GIVEN** sentence 2 is partial, sentence 3 is complete, and sentence 4 is
  pending
- **WHEN** the learner presses Tab at sentence 2 and Shift+Tab at sentence 4
- **THEN** each action activates the other unfinished sentence
- **AND** completed sentence 3 is skipped
- **AND** sentence 2's partial input is restored when revisited

#### Scenario: Keep manual navigation within document boundaries

- **GIVEN** no unfinished sentence exists in the requested direction
- **WHEN** the focused learner presses Tab or Shift+Tab
- **THEN** the active sentence remains unchanged
- **AND** its partial input and feedback are preserved

#### Scenario: Navigate from the current canonical position

- **GIVEN** automatic progression moved the canonical caret to a new
  unfinished sentence
- **WHEN** the learner presses Tab or Shift+Tab
- **THEN** navigation starts from that current sentence

### Requirement: Preserve normal focus traversal when navigation is inactive

When practice is paused, the practice input is not active, or IME composition
is in progress, Tab and Shift+Tab SHALL retain normal focus traversal and
SHALL NOT activate sentence navigation.

#### Scenario: Preserve normal focus traversal outside active typing

- **GIVEN** the practice input is not active, practice is paused, or IME
  composition is active
- **WHEN** the learner presses Tab or Shift+Tab
- **THEN** the application does not intercept the key for sentence navigation
- **AND** normal focus traversal remains available

### Requirement: Make prose punctuation optional when strict matching is off

When Strict punctuation is disabled, prose punctuation SHALL be optional
without shifting later input. When Strict punctuation is enabled, punctuation
SHALL remain required. Exact code SHALL always require its punctuation and
whitespace. Visible Markdown and source offsets SHALL remain unchanged.

#### Scenario: Omit punctuation while retaining spaces

- **GIVEN** Strict punctuation is disabled and the expected prose is
  `Hello, world!`
- **WHEN** the learner types `Hello world`
- **THEN** the sequence matches with the original comma and exclamation mark
  consumed as optional expected characters
- **AND** the space between the words remains required
- **AND** punctuation contributes no typing or accuracy credit

#### Scenario: Accept typed optional punctuation without shifting input

- **GIVEN** Strict punctuation is disabled and the expected prose is
  `Hello, world!`
- **WHEN** the learner types `Hello, world!`
- **THEN** subsequent letters remain aligned with their expected source
  characters
- **AND** punctuation produces no false mismatch

#### Scenario: Preserve strict prose and exact-code punctuation

- **GIVEN** Strict punctuation is enabled or exact-code practice is active
- **WHEN** expected punctuation or exact-code whitespace has not been entered
- **THEN** that required character remains pending

### Requirement: Track automatically consumed punctuation without typing credit

Omitted prose punctuation SHALL advance canonical source progress while
remaining distinct from actual typed activity in existing progress and
checkpoint state. It SHALL render neutrally and add no typing, mistake,
accuracy, or scheduling credit. Optional or extraneous punctuation typed after
a sentence completes SHALL NOT be attributed to the next sentence.

#### Scenario: Consume punctuation-only prose without credit

- **GIVEN** a required prose range contains only punctuation and Strict
  punctuation is disabled
- **WHEN** the range becomes active
- **THEN** the range advances without a keystroke
- **AND** no typing activity, mistake, accuracy credit, or scheduling credit
  is awarded

#### Scenario: Ignore punctuation entered after sentence completion

- **GIVEN** Strict punctuation is disabled and the final required letter
  automatically advances to the next sentence
- **WHEN** the learner then types punctuation from the completed sentence
- **THEN** that punctuation is ignored as optional prose punctuation
- **AND** it is not inserted into or matched against the next sentence

#### Scenario: Restore automatically consumed punctuation

- **GIVEN** a checkpoint contains progress past automatically consumed
  punctuation
- **WHEN** the learner resumes the checkpoint
- **THEN** the canonical source position is restored without replay
- **AND** automatic consumption is not counted as typed activity
- **AND** the consumed punctuation retains neutral feedback in the document
  surface

### Requirement: Preserve word separators while matching prose lines

Spaces that separate prose words SHALL remain required regardless of the
Strict punctuation setting. A source line break between prose words SHALL
behave as a word separator and SHALL NOT require Enter. Removing the word
separator SHALL remain a mismatch. Internal typing-line splits, width changes,
and visual wrapping SHALL NOT remove or add required separators; matching SHALL
use canonical practice text rather than presentation segmentation.

#### Scenario: Treat a prose line break as a word separator

- **GIVEN** two prose lines end and begin with words separated by a source
  line break
- **WHEN** the learner types the words with one required separating space
- **THEN** no explicit Enter key is required
- **AND** removing the word-separating space remains a mismatch

#### Scenario: Retain a word space across a typing-line split

- **GIVEN** a prose word separator lies at an internal typing-line boundary
- **WHEN** the learner changes the practice width or the text reflows
- **THEN** exactly the canonical word-separating space remains required
- **AND** visual layout does not change matching or completion

### Requirement: Restore checkpoints safely across matching semantics

Checkpoint compatibility SHALL distinguish progress created under prior
punctuation-matching semantics when that progress cannot be safely interpreted
under optional-punctuation matching. The system SHALL use its existing
checkpoint pipeline-version mechanism and SHALL offer a fresh attempt when an
older checkpoint cannot be restored safely. It SHALL NOT add a general
migration framework.

#### Scenario: Start fresh for incompatible punctuation progress

- **GIVEN** an older checkpoint was created under matching semantics that
  cannot safely restore its active position or typed ranges
- **WHEN** the learner resumes after punctuation semantics change
- **THEN** the checkpoint is rejected using the existing pipeline-version
  compatibility check
- **AND** a fresh attempt is available without a migration framework

### Requirement: Complete sentences only after checking required coverage

An Inline sentence SHALL be complete only when every required character in
every anchor range has accepted coverage. Stop on error being disabled permits
incorrect entered characters, but SHALL NOT permit missing characters to be
treated as complete. Missing input SHALL remain incomplete under either error
setting. Completion SHALL agree across markers, navigation, automatic
progression, Resume, and whole-document completion.

#### Scenario: Keep a typed prefix incomplete

- **GIVEN** the required sentence is `Congestion control to protect the network`
- **WHEN** the learner types only `Congestion`
- **THEN** only the entered prefix has typed feedback
- **AND** the remaining characters remain pending
- **AND** the sentence is incomplete with Stop on error enabled or disabled
- **AND** its marker remains available

#### Scenario: Require every character when errors are allowed

- **GIVEN** Stop on error is disabled and a required sentence has untyped
  characters after its first correctly typed character
- **WHEN** sentence completion is evaluated
- **THEN** the sentence remains incomplete until all required characters have
  been entered or explicitly auto-consumed under the matching rules

#### Scenario: Reject incorrect required characters when errors stop input

- **GIVEN** Stop on error is enabled and at least one required character is
  incorrect or missing
- **WHEN** sentence completion is evaluated
- **THEN** the sentence remains incomplete

### Requirement: Keep sentence markers synchronized with completion

Each sentence marker's disabled state SHALL reflect the current shared
completion decision after input, source-document reconciliation, navigation,
progress restoration, and explicit restart. Marker synchronization SHALL NOT
depend on whether character-span rendering changes. Reusing the mounted stage
or marker node SHALL NOT preserve stale completion state.

#### Scenario: Re-enable a reused marker when its sentence is partial

- **GIVEN** a sentence marker was disabled by an earlier completion state
- **AND** current canonical progress says that sentence is partial or pending
- **WHEN** the learner navigates and the source document reuses its marker node
- **THEN** the marker becomes enabled
- **AND** its character feedback reflects current progress
- **AND** the stage and input remain mounted

#### Scenario: Disable a marker only after full completion

- **GIVEN** a sentence is incomplete
- **WHEN** input or a render refreshes marker state
- **THEN** its marker remains enabled
- **WHEN** all required characters become complete
- **THEN** its marker becomes disabled without requiring navigation away and back

### Requirement: Preserve progress across sequential practice

The active `LineSession` SHALL retain actual edits across its runs, including
sentences reached sequentially after marker selection. Untouched pending or
merely restored content SHALL NOT overwrite retained progress. Genuine
completed coverage outside a real edited interval SHALL remain complete; a
current edit may reopen only the interval it changes.

#### Scenario: Retain sequentially reached text and partial progress

- **GIVEN** practice begins at an earlier sentence and sequential typing
  completes a later sentence before partially typing `Congestion`
- **WHEN** the learner jumps to another sentence
- **THEN** the completed later sentence remains complete
- **AND** the `Congestion` prefix and its feedback remain partial
- **AND** untouched later content remains pending

### Requirement: Prefer current edits within edited progress intervals

A current edit SHALL supersede older partial coverage within its canonical
edited interval, including a shorter value or deletion to an empty value.
Retained partial or completed progress applies outside the current edited
interval. Completion, rendering, summary credit, and restoration SHALL use the
same precedence.

#### Scenario: Apply a shorter correction over an older partial

- **GIVEN** retained progress contains a longer partial value for a sentence
- **WHEN** the learner backspaces to a shorter prefix or deletes the value
- **AND** navigates away or saves
- **THEN** the latest edited interval contains only the shorter value or no
  typed value
- **AND** characters removed by the edit are not restored from the older range

### Requirement: Base automatic skipping on the current canonical sentence

Automatic skipping SHALL resolve the sentence containing the actual canonical
caret, not a stale sentence ID from the original marker selection. It SHALL NOT
leave that current sentence while required characters remain.

#### Scenario: Do not skip an unfinished current sentence

- **GIVEN** an earlier marker-selected sentence is followed by sequential
  progress into a different sentence
- **AND** the sentence at the current canonical caret is unfinished
- **WHEN** a later sentence is already complete and an input event is handled
- **THEN** automatic progression stays on the unfinished current sentence
- **AND** it advances only after that sentence is complete

### Requirement: Resume from canonical progress

Resume SHALL use the saved original chunk identity and canonical character
offset as its primary position; sentence identity is supplementary. If the
position is unavailable, excluded, or complete, Resume SHALL choose the
earliest unfinished eligible position and retain valid partial progress. The
session remains paused until the learner explicitly chooses Resume.

#### Scenario: Resume after sequential progress beyond the selected marker

- **GIVEN** a checkpoint's sentence ID identifies the initial marker target
- **AND** its canonical position is later because practice continued
  sequentially
- **WHEN** the learner selects Resume
- **THEN** practice restores at the saved canonical chunk and character offset
- **AND** retained completed and partial ranges remain intact

### Requirement: Use required practice characters for whole-document completion

Whole-document completion SHALL use the same required-character policy as
sentence completion. Required word spaces and exact-code whitespace count.
Automatically consumed structural separators and excluded content SHALL NOT
become independent required targets. Eligible required content remains
practicable through canonical fallback when a visual sentence anchor cannot
be resolved.

#### Scenario: Complete sentences across a structural separator

- **GIVEN** every eligible sentence in a document is complete and the ranges
  are separated by an automatically consumed structural separator
- **WHEN** whole-document completion is evaluated
- **THEN** the separator does not block completion
- **AND** required word spaces within the sentences remain required

#### Scenario: Keep unresolved required content available

- **GIVEN** eligible canonical practice content has no resolvable visual
  sentence anchor
- **WHEN** the practice view resolves pending work or completion
- **THEN** the unresolved content is not treated as complete
- **AND** it remains typeable through the existing canonical fallback
