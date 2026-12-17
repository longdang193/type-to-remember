# Proposal: Document-aware Inline practice corrections

## Summary

Resolve the remaining behavioral ambiguities identified in the revised
proposal review of commit `65bd6b45a8a4aacfad471d210a5778ad07c47317`. Keep the
source document and existing practice engine, and define how sentence jumps,
non-contiguous progress, local rendering recovery, code input, and checkpoint
resume work together.

## Motivation

The first correction proposal covers the consolidated implementation findings
but does not fully specify how sentence jumps coexist with a sequential
`LineSession`, how practice content is recovered when source block identity is
lost, or how non-contiguous progress is checkpointed. Exact code also needs
keyboard rules that do not conflict with the current Tab restart action.
Older checkpoints and completed-document review need safe, explicit behavior.

## Required behavior

- Use one authoritative practice state for actual typed ranges and the active
  source position. Keep the existing sequential engine for the active range;
  internal reuse of focused-attempt machinery is allowed, but there is one
  visible document and no separate user-managed attempt workflow.
- Identify each typed range by original chunk ID and canonical practice-text
  offsets. Keep one active LineSession projection at a time; before a jump,
  merge its partial/completed values and counters into canonical range state,
  then build the next projection from the selected sentence through the
  remaining practice content. Restarting a chunk clears only that chunk's
  ranges and counters.
- Jumps preserve partial and completed feedback. The selected sentence becomes
  typeable immediately, including a previously completed sentence. Repeated
  typing may count as new typing activity, but cannot increase unique
  completion or award the same chunk completion twice. Skipped content stays
  pending. Reaching the final sentence does not complete a document with gaps.
- Save non-contiguous completed and partial ranges with the active sentence so
  close and resume restore the same state without replaying input.
- Capture coarse source-block ownership before text simplification, splitting,
  and chunk merging, alongside stable practice-piece IDs and extraction
  order. Fine character provenance remains optional. If ownership cannot be
  recovered, keep eligible text in one plain Inline fallback piece interleaved
  by extraction order, identify reduced fidelity, and do not invent its source
  position. Sentence markers in fallback use the piece ID and local offset.
- Keep selected list-item text in the typeable Inline surface while retaining
  its list structure. Keep one semantic list item per source item even when
  Words layout splits its typing text into segments; continuation segments
  wrap beneath that same bullet. A sentence jump SHALL rebase chunk-piece and
  provenance offsets to the selected text while the full original document
  remains the visible presentation surface. Headings, preceding text, all
  eligible sentence markers, and prior feedback remain in their original
  blocks; skipped ranges stay pending. Returning to an unfinished sentence
  restores its partial input.
- Keep code in its source block. In exact-code practice, a literal tab and a
  pressed Tab key each represent four practice spaces; the source note is not
  rewritten and matching is not described as byte-exact for tabs. Enter and
  blank lines follow deterministic code-line behavior without triggering
  chunk completion. Since Tab is now indentation input in exact-code mode, an
  accessible Restart chunk control is provided there; Tab retains restart
  behavior in other modes.
- Restore older checkpoints only to the extent their progress and metrics are
  reliable. Missing metrics are never fabricated for scheduling. Start fresh
  when the missing history prevents a safe continuation; corrupted checkpoints
  show a concise notice and do not block practice.
- Completed-document review remains read-only: preserve structure and results,
  with no active caret, progress mutation, or checkpoint mutation. Hide
  sentence markers in review.
- In completed review, hide active controls. In fallback practice pieces,
  retain sentence markers with stable piece-local identities that do not
  assert a Markdown source position.

## Scope

- Keep the active Inline prompt readable through hover/focus while preserving
  caret, IME, and local focus cues.
- Make sentence navigation markers easy to target and identify while keeping
  them clear of the sentence text, aligned with their source line, and visible
  when the active row scrolls or clips its prompt text.
- Preserve code, long paragraphs, document structure, and local fallback.
- Support one accessible sentence action, range-aware progress, and natural
  whole-note Inline Copy resume.
- Correct per-chunk counters, defer checkpoint construction to flush, and use
  the session engine's Unicode character semantics.
- Replace obsolete tests that assert scroll-only navigation or whole-document
  fallback. Verify behavior with targeted automated checks and a short
  Obsidian smoke check.

## Boundaries

- Retain the existing `LineSession`, matching engine, native Obsidian Markdown
  renderer, local checkpoint store, and chunk scheduling.
- Do not add a general-purpose non-sequential typing engine, second visible
  focused-attempt workflow, custom Markdown/code renderer, database, migration
  framework, browser-test infrastructure, or new user settings.
- Keep durable resume limited to whole-note Inline Copy.

## Review evidence and limits

The revised proposal review assesses specification artifacts and
recommendations; it does not report implementation or runtime verification.
The hover issue, code input behavior, and checkpoint migration remain
implementation acceptance checks. The review recommends resolving these
contracts without another architectural redesign.
