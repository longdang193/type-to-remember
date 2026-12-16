# Inline line mode

## Status

Proposed. The architecture and behavior below incorporate the design review's
conditional approval. Inline is the default for new installations; saved user
preferences are preserved. The initial Inline experience is limited to Copy.

## Problem

Line practice currently presents a moving window of lines and a separate input
area. Completed lines leave the window, character feedback is discarded when a
line locks, and advancing to another chunk replaces the displayed content.
This interrupts reading context and prevents users from reviewing completed
text during a session.

## Change

Add an Inline input position for line practice. In Copy level, render the
selected practice content as one continuous, scrollable document. Users type
through the text in place: completed and active characters keep their feedback,
the cursor advances between lines, and the visible input row is removed. Keep
the existing input positions and preserve Fade and Hint recall behavior.

The session engine remains responsible for matching, progression, statistics,
and scheduling. Inline presentation consumes session state and does not create
a second typing engine or alter chunk boundaries.

## Scope

- Add `inline` to the existing input-position setting and its controls.
- Make Inline the default for new installations while preserving saved `under`
  and `below` preferences.
- When Inline is selected at Fade or Hint, use Under the active line for that
  session without changing the saved Inline preference.
- Render the whole selected practice content once in Inline Copy mode.
- Retain completed character states and the active cursor position for the
  duration of the session, including resize reflow and chunk transitions.
- Follow the active cursor when it moves out of view while allowing users to
  review earlier content.
- Keep `under` and `below` behavior available.
- Keep note and section origins distinguishable without adding separators at
  every internal chunk boundary.
- Keep the completed Inline Copy document reviewable from the results view
  until a new session starts; allow the user to hide and reopen the review.
- Do not change extraction, chunking, recall scoring, spaced repetition,
  statistics, or persistent session history.
- Do not establish a repository-wide OpenSpec adoption or validation workflow
  as part of this feature.

## Acceptance criteria

- Each practice line appears once in Inline Copy mode and remains visible after
  completion, including across chunk transitions.
- Correct, incorrect, and pending characters are represented accurately;
  completed mistakes are not presented as correct.
- The cursor advances automatically on line completion, and Backspace and
  stop-on-error behavior remain consistent with existing matching rules.
- Input continues to work with Unicode, German characters, and IME composition.
- Scrolling backward does not change typing progress; cursor-following resumes
  as typing continues.
- Resizing and line reflow retain typed content and completed feedback.
- Normal keystrokes update only affected presentation elements; they do not
  rebuild the entire document or replace the focused input.
- Chunk transitions preserve the document and its scroll position.
- Statistics updates do not pull the viewport back to the caret while the user
  is reviewing earlier content; cursor following resumes when typing continues.
- Selecting Inline at Fade or Hint uses Under the active line for the current
  session, preserves the saved Inline preference, and does not reveal answers.
- Note and section origins remain distinguishable; internal chunk boundaries
  do not create unnecessary visual interruptions.
- IME composition remains visible near the inline caret without a permanent
  duplicate typing row and does not submit incomplete composition text.
- After successful session completion, the results view can show or hide the
  completed document with the final per-character feedback until a new session
  starts.
- Restarting a chunk resets only that chunk's attempt state.
- Under and Below all remain usable. Fade continues hiding completed content;
  Hint continues masking answers and scoring recall as it does today.
- Statistics, scheduling, and session history remain unchanged.

## Decisions incorporated from review

- Inline is the default for new installations. Explicit saved `under` and
  `below` values remain unchanged; settings normalization recognizes all three
  valid values.
- Inline rendering is initially supported only at Copy. At Fade or Hint,
  selecting Inline resolves to Under the active line for that session while
  retaining the saved preference for a later Copy session.
- Completed-document review is a lightweight results-view affordance backed by
  session-local state. It is not a persistent attempt archive or a separate
  review subsystem.
- OpenSpec adoption beyond these change artifacts is out of scope.

## Evidence and limits

The review is a static source review at commit `b1431a6c4158419aeddd1b54968053ee2f93bb9c`;
it did not modify the repository or test the interface in Obsidian. Source
inspection in this checkout confirms the current setting values, the bounded
line window, and the line session's chunk-oriented snapshot. A subsequent
specification review conditionally approved the architecture and requested the
additional behavioral details recorded above; it did not review or verify an
implementation. This proposal does not claim runtime validation.
