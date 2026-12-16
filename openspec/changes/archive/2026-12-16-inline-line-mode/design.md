# Design: Inline line mode

## Current behavior

- `LineStage` renders a bounded window around the active line and a separate
  input element. It rebuilds rendered lines as the session advances.
- `LineSession` locks completed lines by clearing its active typed buffer. Its
  snapshot is scoped to the current chunk, so earlier chunk text is not
  available to a continuous renderer.
- `evaluateLine()` already computes `correct`, `wrong`, and `pending` character
  states and should remain the matching authority.
- `inputPosition` currently supports `under` and `below`, and settings
  normalization falls back to the existing default for other values.
- Fade and Hint intentionally hide or mask answer content. Copy is the level
  where a continuously visible reference document is appropriate.
- The practice results view replaces the practice body at session completion.
- The stage host provides chunk-origin rendering, which can preserve note and
  section labels in the continuous document.

## Proposed design

### Setting and compatibility

Extend the existing input-position contract with `inline`. Keep `under` and
`below` unchanged. Normalize the new value explicitly. Do not silently rewrite
stored preferences. Inline is the default for new installations. Explicit
saved `under` and `below` preferences continue to normalize to their existing
values. Recognize each of the three valid values explicitly.

Expose Inline in the session controls and settings UI. Inline presentation
initially applies to Copy. When the saved position is Inline at Fade or Hint,
resolve the effective position to Under the active line for that session, but
do not overwrite the saved preference. Returning to Copy makes Inline active
again. Fade and Hint concealment and recall scoring remain unchanged.

### Session presentation state

Keep `LineSession` as the owner of progression and matching. Extend its
read-only snapshot with an ordered view of the selected session content and
attempt state needed by Inline rendering:

- stable line identity based on chunk occurrence and line position;
- each line's completed, active, or pending status;
- final per-character states for completed lines;
- active typed content and cursor position;
- all prior, current, and upcoming chunks in session order.

Identical line text must remain distinct through stable positional identity.
Retain completed character results when a line locks, including a line locked
with mistakes when stop-on-error is disabled. Resizing or reflow that completes
a line must retain the same result. This state is session-local and is not
written to persistent storage.

Restarting a chunk resets that chunk's attempt state according to the existing
restart contract; it must not erase the presentation state of other chunks in
the current session.

Avoid rebuilding completed and upcoming line state on every snapshot or
keystroke. Reuse chunk layouts and retained completed results; update only the
presentation state affected by input, line completion, chunk transition, or
reflow. A lightweight accessor is appropriate if constructing the complete
document view on frequent snapshots proves unnecessarily expensive. Do not add
a general-purpose cache or virtualisation without measured need.

### Inline rendering and input

Render the selected practice content once in a scrollable document surface.
Decorate each character from the session's character state and place one caret
at the active cursor position. Reuse existing matching output; do not introduce
a second matching algorithm or a second visible typed-text row.

Retain a focus-managed real input for keyboard, mobile, accessibility, and IME
input. Associate it with the active text position. It may be visually hidden in
Inline mode but must remain focusable and properly labeled. During IME
composition, show the transient composition text near the inline caret and do
not submit it until composition completes; do not create a permanent second
typing row. Reuse existing input event handling and matching normalization.
Preserve the existing visible input layouts for Under and Below all.

Session matching and document feedback operate on Unicode characters. Convert
the active typed prefix to a UTF-16 code-unit offset when setting the native
input selection, because DOM selection APIs use UTF-16 offsets. After initial
layout and layout changes, detect prompt wrapping with the existing measured
line-layout guard and recut lines before accepting more Inline input. This
guard also applies to Words layout: when grouped rows wrap, Inline uses an
effective pane-width line layout while leaving the saved Words preference
untouched. Keep an oversized active token on the input's single visual row and
follow the native input's horizontal scroll so its caret remains aligned with
the prompt without document-level horizontal overflow. Keep a visible
theme-accent focus cue on the active line while avoiding a textbox outline.

### Stable document lifecycle

Build the document and focus-managed input once when the Inline session starts.
On keystrokes update affected character spans and caret position. On line
completion or chunk transition update the existing line and activate the next
one without replacing the document or input. On resize or structural change,
update affected lines while retaining session state, focus, and reasonable
scroll position. Stable line identities support targeted updates; they do not
by themselves require full document reconstruction.

Manual backward scrolling suspends automatic cursor following. Statistics
updates do not resume it. Typing resumes cursor following without resetting
document scroll position or session progress.

### Origins and session completion

Preserve note and section origin labels using existing chunk-origin metadata
and rendering behavior. Distinguish changes of source note or section, but do
not add visible separators for every internal chunk boundary.

When a Copy session completes, retain the document and final character results
in session-local state so the results view can offer a simple show/hide review
until a new session starts. Keep the existing summary and results workflow. Do
not persist character-level attempts or create a separate review subsystem.

The initial document is the normalized selected practice content produced by
the existing extraction and chunking pipeline. Exact Markdown formatting is
outside this change.

### Scrolling and layout

Use a normal scrollable viewport. When typing moves the caret outside a
comfortable visible region, scroll it into view without scrolling on every
keystroke. A user can scroll backward to review completed content; resume
following the active cursor when typing continues. Reflow after window resizing
must preserve session state and keep completed content readable.

### Invariants

- Chunk boundaries continue to govern learning progress and scheduling, not
  document visibility.
- A line has one rendered occurrence in the Inline document.
- Normal typing updates do not reconstruct the full document or replace the
  focused input.
- Character feedback reflects actual matching results, including mistakes in
  completed lines.
- Note and section origins remain distinguishable across the document.
- Inline display state does not affect statistics, scheduling, or saved
  session summaries.
- Fade and Hint retain their current concealment and recall behavior.
- The completed document remains reviewable from the results view only for the
  lifetime of the session.

## Validation intent

Automated checks should cover setting normalization and saved-preference
compatibility, effective position at each recall level, completed-line
character state, chunk transitions, origin labels, restart behavior, reflow,
targeted rendering, Unicode/IME input paths, completed-session review, and
unchanged session summaries. In-app validation in Obsidian should cover caret
placement, scrolling (including stats updates during manual review),
accessibility/focus, mobile input, resizing, and visual behavior across Copy,
Fade, and Hint.

## Verification results

- `npm test`: 28 test files and 602 tests passed.
- `npm run build`: TypeScript and production bundle passed.
- `npm run lint`: ESLint and Stylelint passed with zero warnings.
- `openspec validate inline-line-mode --type change --strict --json`: passed.
- `git diff --check`: passed.
- An isolated scratch Obsidian session verified initial caret placement,
  in-place line feedback, keyboard input and Backspace, backward-scroll
  retention during statistics updates, cursor following after typing resumes,
  Inline fallback at Fade and Hint while retaining the saved preference,
  Unicode character feedback, composition event handling, and completed
  document review with an incorrect character retained and no review input.

The live check exposed an initial-state defect: every line was pending when a
session first opened. The session now exposes the first line as active before
input, and a regression test covers that state. It also exposed a focused input
border and horizontal overflow from the hidden layout probe; both were fixed.

An independent read-only review identified an astral-character caret offset
edge case, missing Inline wrap checks, and requested an explicit keyboard-focus
cue. The implementation converts code-point progress to UTF-16 DOM offsets,
runs bounded wrap checks after layout/reflow, and adds a line-local focus cue.
Regression coverage and scratch Obsidian checks now cover caret offset after an
emoji, narrow-window resize/reflow with retained progress, focus indication,
and the absence of horizontal overflow.

The isolated app was run with a temporary DevTools port because port 9222 was
already owned by the user's Chrome process. The scratch vault was separate from
real vaults. OS-level IME candidate rendering and mobile virtual keyboards were
not exercised; composition events, accessible input labeling, and desktop
Unicode handling were checked. `openspec doctor --json` reports a missing
`openspec/config.yaml`; repository-wide OpenSpec configuration was intentionally
out of scope, so this diagnostic is recorded as a limitation rather than
introducing a new project-wide workflow.

A follow-up review found Words rows and oversized tokens needed explicit wrap
handling. Inline now checks Words geometry and uses a pane-width effective
layout when grouped rows wrap without changing the saved preference; a long
active token stays on one row and follows the input's horizontal scroll. The
new regression coverage verifies preference retention and avoids per-keystroke
geometry reads. Scratch Obsidian at port 9223 measured a 348 px Words row with
matching 29.2 px prompt/input heights, 1286.4 px prompt scroll tracking, and no
document horizontal overflow. `npm test` now passes all 602 tests.
