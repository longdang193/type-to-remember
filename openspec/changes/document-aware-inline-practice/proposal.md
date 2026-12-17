# Proposal: Document-aware Inline practice

## Summary

Extend the existing Inline Copy experience so learners practise within the
source document's structure, navigate by semantic sentence, and resume an
unfinished attempt when the source document and practice configuration are
unchanged. Keep Inline as the existing input-position setting and reuse the
current line session, matching, and scheduling systems.

## Motivation

The current renderer receives extracted practice chunks rather than a
presentation model of the source note. Extraction omits or flattens content
that is not eligible for typing, so Inline cannot display the original heading
hierarchy, paragraph boundaries, excluded code/math, or other read-only
blocks. The current character styling can also make pending and completed text
look alike in some themes. Progress is sequential by visual line and an
unfinished attempt is not restored after closing the practice view.

The review of commit `02db9103406c3eca0fa2c99c8b9e5eb506010acf` recommends
four related capabilities: stronger character-state contrast, source-document
fidelity, semantic sentence navigation, and durable checkpoints for unchanged
documents.

## Scope

- Apply the document-aware surface to Inline Copy practice and its completed
  document review.
- Preserve source block structure and positions independently from typing
  eligibility. Existing extraction settings continue to decide which text can
  be practised.
- Add semantic sentence anchors and accessible navigation. A focused attempt
  must not count skipped content as completed or award completion credit for a
  partially practised chunk.
- Persist unfinished attempt checkpoints separately from completed session
  history, with exact source-content and practice-configuration validation.
- Improve character-state contrast without changing shared character styling
  used by Under, Below, Fade, or Hint.
- Keep Inline's existing effective-position fallback at Fade and Hint; those
  levels must not reveal concealed answers.

## Approved first-release decisions

The user approved the proposal after the targeted specification amendments.
The following first-release decisions are in scope:

- Durable resume supports whole-note Inline Copy only, with one device-local
  checkpoint per note and compatible practice configuration. Other scopes and
  modes remain usable but do not claim durable resume in the first release.
  Whole-note Inline Copy checkpoints are not limited by an arbitrary count.
- At most one active writer owns a note checkpoint. Reopening the same note
  should focus the existing practice view when possible.
- “Practise from here” starts a separate ephemeral attempt from the selected
  sentence through the end of the current selected practice content. It leaves
  the main attempt/checkpoint intact, does not add its time to the main attempt,
  and uses clean feedback without changing saved main-attempt feedback.
- A focused attempt that only covers part of an original chunk records its
  chunk result explicitly as incomplete; a fully covered chunk may use normal
  completion rules. No skipped content earns credit.
- Headings and ordinary prose are first-release inline targets; list and quote
  text are targets where caret geometry is compatible. Eligible complex code
  or math uses one readable in-place literal target or the existing Under/Below
  layout with a brief explanation. Unsupported content falls back safely.

## Out of scope

- A new typing engine or a general non-sequential editing model.
- A custom Markdown, syntax-highlighting, or LaTeX rendering engine.
- Persisting rendered HTML, DOM state, or a duplicate copy of the note.
- Fuzzy restoration after source edits, multi-version attempt history, or a
  database dependency.
- Changes to chunk identity, scheduling rules, or existing completed-session
  summaries beyond the explicitly specified focused-attempt and checkpoint
  lifecycle behavior.
