## ADDED Requirements

### Requirement: Practise only explicitly selected Type Blocks

When Type Block inclusion is enabled, only the bodies of `ad-type` fenced
blocks SHALL be required practice content. Other note content SHALL remain
visible and read-only. Type Block bodies SHALL use prose matching and sentence
navigation. The Type Block setting SHALL default off and SHALL be available
in the existing session-bar and plugin settings Include controls. Existing
normal Include preferences SHALL be preserved while this mode is active.

#### Scenario: Practise multiple Type Blocks in source order

- **GIVEN** a note contains ordinary context and multiple `ad-type` blocks
- **WHEN** Type Block inclusion is enabled
- **THEN** only sentences in those blocks receive typing feedback, completion
  state, or navigation markers
- **AND** those sentences are practised in source order
- **AND** surrounding context remains visible and read-only
- **AND** ordinary prose outside the blocks is excluded regardless of the
  other Include selections
- **AND** the other Include controls appear deselected or inactive

#### Scenario: Match Type Block text as prose

- **GIVEN** an `ad-type` block contains ordinary prose, punctuation,
  formatting, or list and heading text
- **WHEN** the learner practises its contents
- **THEN** existing prose matching and sentence-navigation rules apply
- **AND** the body is not treated as exact programming code solely because
  it is fenced
- **AND** headings and lists inside the selected block remain eligible
  regardless of outer Include controls
- **AND** Code inclusion does not determine Type Block eligibility

#### Scenario: Parse supported fence forms

- **GIVEN** Type Blocks use supported backtick or tilde fences of different
  lengths and `ad-type` letter casing
- **WHEN** extraction runs
- **THEN** each matching block body is included once in source order
- **AND** fence delimiters are not required typing input

#### Scenario: Preserve normal Include preferences

- **GIVEN** the learner has selected normal Include preferences
- **WHEN** Type Block inclusion is enabled and later disabled
- **THEN** normal Include preferences are inactive during Type Block mode
- **AND** their saved selections are restored when the mode is disabled

#### Scenario: Keep disabled Type Blocks read-only

- **GIVEN** Type Block inclusion is disabled and Code inclusion is enabled
- **WHEN** a note contains an `ad-type` block
- **THEN** its body remains visible as read-only selected-learning content
- **AND** it is not treated as exact programming code

#### Scenario: Keep a short Type Block eligible

- **GIVEN** a note contains a nonempty `ad-type` block shorter than the
  ordinary whole-note minimum word count
- **WHEN** Type Block inclusion is enabled
- **THEN** its body remains an eligible practice target

#### Scenario: Show an empty state when no nonempty Type Blocks exist

- **GIVEN** Type Block inclusion is enabled for a note with no nonempty
  `ad-type` fenced blocks
- **WHEN** practice content is prepared
- **THEN** a clear non-blocking empty-state message is shown
- **AND** it reads “No Type Blocks found in this note. Disable Type Block to
  practise normal document content.”
- **AND** the user can disable Type Block from the existing Include control
- **AND** ordinary note content is not silently selected for practice

#### Scenario: Reject checkpoints for changed Type Block eligibility

- **GIVEN** a saved checkpoint was created with different effective
  extraction eligibility
- **WHEN** practice opens with Type Block inclusion enabled
- **THEN** the old positions are not restored against the changed practice
  text
- **AND** a fresh attempt remains available through existing compatibility
  handling

#### Scenario: Ignore inactive Include choices for compatibility

- **GIVEN** Type Block mode is enabled and normal Include selections changed
  while they were inactive
- **WHEN** the learner resumes a compatible Type Block checkpoint
- **THEN** inactive Include selections alone do not invalidate that
  checkpoint
- **AND** a change to effective Type Block eligibility still prevents
  restoring incompatible offsets

#### Scenario: Resume a supported whole-note Type Block attempt

- **GIVEN** a compatible whole-note Inline Copy checkpoint was created while
  Type Block inclusion was enabled
- **WHEN** the learner chooses Resume
- **THEN** the existing paused Resume flow restores its Type Block progress
  and canonical position
- **AND** it does not create a separate checkpoint store or resume subsystem
