# line-practice Specification

## Purpose

TBD - created by archiving change inline-line-mode. Update Purpose after archive.

## Requirements

### Requirement: Inline input position

The system SHALL provide an Inline input position for line practice alongside
the existing Under the active line and Below all lines positions. Selecting
Inline SHALL use a single continuous text surface with character feedback and
an inline caret, without a separate visible typing row.

Inline SHALL be the default input position for new installations. Settings
normalization SHALL recognize `inline`, `under`, and `below`; previously saved
`under` or `below` preferences SHALL remain unchanged.

#### Scenario: Select Inline

- **WHEN** a user selects Inline for a line-practice session
- **THEN** the line-practice view presents the selected practice content in one
  continuous document surface
- **AND** the input position is represented in the existing input-position
  setting and controls

#### Scenario: Start Inline practice

- **WHEN** a new Inline Copy session opens
- **THEN** the first selected line is active before the first keystroke
- **AND** its characters remain pending with the caret at the beginning
- **AND** the focus-managed input is positioned on that line

#### Scenario: Existing positions remain available

- **WHEN** a user selects Under the active line or Below all lines
- **THEN** the corresponding existing input layout remains available and
  behaves as before

### Requirement: Continuous Copy document

In Inline Copy practice, the system SHALL render each selected practice line
once in session order and keep completed lines visible for the session,
including when progression crosses chunk boundaries.

#### Scenario: Complete a line

- **WHEN** the user completes a line
- **THEN** that line remains in its original position in the document
- **AND** the cursor advances to the next line without an additional
  confirmation key

#### Scenario: Advance to another chunk

- **WHEN** the active chunk completes and the session advances to another
  selected chunk
- **THEN** previously displayed content remains available in the same document
- **AND** the next chunk follows it in session order

#### Scenario: Repeated line text

- **WHEN** two or more selected lines contain identical text
- **THEN** each occurrence remains separately positioned and progresses
  independently

### Requirement: Effective input position by recall level

When Inline is saved and the active recall level is Fade or Hint, the system
SHALL use Under the active line for that session while preserving the saved
Inline preference. Returning to Copy SHALL make Inline effective again. This
fallback SHALL preserve existing Fade concealment and Hint masking and scoring.

#### Scenario: Inline preference with Fade or Hint

- **GIVEN** Inline is the saved input position
- **WHEN** a session uses Fade or Hint
- **THEN** the session uses the existing Under the active line presentation
- **AND** the saved preference remains Inline
- **AND** concealed answer content is not revealed

#### Scenario: Return to Copy

- **GIVEN** Inline is saved and was not effective during a Fade or Hint session
- **WHEN** the user starts a Copy session
- **THEN** Inline is effective without requiring the user to change the setting

### Requirement: Stable document rendering

Inline rendering SHALL retain the document and focus-managed input across normal
keystrokes, line completion, and chunk transitions. Normal typing SHALL update
only affected presentation elements and SHALL NOT reconstruct the entire
document or replace the focused input. Reflow SHALL preserve session state and
reasonable scroll position.

#### Scenario: Complete a line without replacing the document

- **WHEN** a line completes
- **THEN** its existing rendered line is marked completed
- **AND** the next line becomes active in the same document
- **AND** input focus and document scroll position are retained

#### Scenario: Update statistics during backward review

- **GIVEN** the user has scrolled backward to review completed content
- **WHEN** session statistics update without further typing
- **THEN** the viewport is not pulled back to the active caret

#### Scenario: Type after backward review

- **GIVEN** the user has scrolled backward to review completed content
- **WHEN** the user resumes typing
- **THEN** cursor following resumes without resetting document progress

### Requirement: Unicode caret and inline line alignment

The caret position in the real input SHALL use the DOM's UTF-16 offset for the
typed prefix while character matching remains Unicode-aware.

#### Scenario: Caret after an astral character

- **GIVEN** the active prompt contains an astral Unicode character such as an
  emoji
- **WHEN** the user types that character
- **THEN** character feedback advances by one Unicode character
- **AND** the DOM caret is positioned after the complete character

#### Scenario: Reflow a wrapped Inline prompt

- **GIVEN** the practice pane is narrow or its font metrics cause an Inline
  prompt to wrap
- **WHEN** the initial layout or a resize is measured
- **THEN** line layout is recalculated before further input
- **AND** the prompt and inline caret remain aligned without losing progress

### Requirement: Inline line alignment

Inline Copy SHALL detect and correct prompt wrapping after initial layout and
reflow, including Words layout, so the input caret aligns with visible text.
Effective layout changes SHALL preserve the saved preference and session
progress. An active token wider than the pane SHALL stay on the input row and
follow its horizontal scroll without document-level horizontal overflow.
Keyboard focus SHALL remain visibly indicated without a separate typing row.

#### Scenario: Reflow wrapped Words layout

- **GIVEN** Inline Copy uses Words layout and one or more prompt rows wrap in
  the available pane width
- **WHEN** the initial layout or a resize is measured
- **THEN** the effective Inline layout is adjusted to fit the pane
- **AND** the saved Words preference and session progress remain unchanged
- **AND** the prompt and inline caret remain aligned

#### Scenario: Type an oversized token

- **GIVEN** the active Inline prompt contains a token wider than the pane
- **WHEN** the user types through that token
- **THEN** the prompt remains on the same visual row as the native input caret
- **AND** horizontal following keeps the caret visible
- **AND** the document does not gain horizontal overflow

#### Scenario: Focus the Inline input

- **WHEN** the real Inline input receives keyboard focus
- **THEN** the inline caret uses the theme accent and focus is visibly indicated
  on the active line
- **AND** no full input box or duplicate typing row is shown

### Requirement: Preserve source origins

The continuous document SHALL retain visible note and section origin labels
where the selected content changes source. Internal chunk boundaries SHALL
remain learning boundaries and SHALL NOT introduce unnecessary visual
separators.

#### Scenario: Practice across notes or sections

- **WHEN** a session contains content from multiple notes or sections
- **THEN** each source remains distinguishable in the continuous document
- **AND** internal chunks from one source do not each add a visual separator

### Requirement: Character feedback retention

Inline Copy SHALL display correct, incorrect, and pending character states from
the line session's matching results. Completing or automatically reflowing a
line SHALL retain its final character results for the current session.

#### Scenario: Complete a line with a permitted mistake

- **GIVEN** stop-on-error is disabled
- **WHEN** the user completes a line containing an incorrect character
- **THEN** the completed line retains that character's incorrect state
- **AND** the incorrect character is not represented as correct

#### Scenario: Edit the active line

- **WHEN** the user types or presses Backspace in the active line
- **THEN** character feedback updates according to the existing matching rules
- **AND** stop-on-error behavior remains unchanged

### Requirement: Preserve practice input compatibility

Inline SHALL use the existing session input and matching path, including
Unicode, German characters, and IME composition. Inline presentation state
SHALL remain session-local and SHALL NOT alter statistics, scheduling, or
persistent session history.

During IME composition, transient composition text SHALL remain visible near
the inline caret and SHALL NOT be submitted before composition completes. The
input SHALL remain operable with mobile keyboards and retain accessible focus
and labeling.

#### Scenario: Resize during practice

- **WHEN** the view resizes and line layout is recalculated
- **THEN** typed content, progress, and completed character results remain
  available
- **AND** no completed content is clipped from the scrollable document

#### Scenario: Review earlier content

- **WHEN** the user scrolls backward while practicing
- **THEN** typing progress remains unchanged
- **AND** automatic cursor following resumes when typing continues

#### Scenario: Restart a chunk

- **WHEN** the user restarts a chunk
- **THEN** that chunk's attempt state resets according to existing restart
  behavior
- **AND** other chunks' session presentation state is retained

#### Scenario: Compose text with an IME

- **WHEN** the user is composing text through an IME
- **THEN** the transient composition is visible at the active text position
- **AND** incomplete composition is not submitted as committed input

#### Scenario: Type German and normalized Unicode characters

- **WHEN** the user types German characters or canonically equivalent Unicode
  input
- **THEN** character positions and feedback follow the existing matching and
  normalization rules

### Requirement: Recall levels remain intact

The initial Inline implementation SHALL apply the continuous visible document
to Copy level. Fade SHALL continue hiding completed lines and fading correctly
typed characters. Hint SHALL continue masking answers and applying existing
recall scoring. Inline presentation SHALL NOT reveal concealed answers in Fade
or Hint.

#### Scenario: Practice at Fade level

- **WHEN** a user practices with Fade level selected
- **THEN** completed content remains concealed according to existing Fade
  behavior

#### Scenario: Practice at Hint level

- **WHEN** a user practices with Hint level selected
- **THEN** answer masking and recall scoring remain unchanged

### Requirement: Review completed Inline document

After a Copy session completes, the system SHALL allow the user to show or hide
the completed Inline document with its final character feedback in the results
view until a new session starts. The review SHALL use session-local state and
SHALL NOT create a persistent attempt archive or alter the session summary.

#### Scenario: Review completed document

- **GIVEN** an Inline Copy session has completed
- **WHEN** the user chooses to review the document in the results view
- **THEN** the completed document and final character feedback are displayed
- **AND** session results and statistics remain available

#### Scenario: Hide and reopen review

- **GIVEN** the completed document is displayed in the results view
- **WHEN** the user hides and then reopens the review
- **THEN** the same completed content and character feedback are shown

#### Scenario: Start a new session

- **GIVEN** a completed document is available for review
- **WHEN** a new session starts
- **THEN** the previous document review is discarded with the prior session
