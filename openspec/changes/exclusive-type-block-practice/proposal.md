# Proposal: Exclusive Type Block practice

## Summary

Add an optional Type Block Include setting that makes `ad-type` fenced block
bodies the only required practice content in a note. Keep the rest of the
document visible as read-only context and reuse the existing extraction,
sentence-navigation, Inline rendering, and checkpoint systems.

## Motivation

Learners may keep explanations, references, and other context in the same note
as the material they want to practise. Normal Include settings select content
by Markdown block type and cannot isolate explicitly designated learning text.
An exclusive Type Block mode provides that selection while preserving the
document as readable context.

## Required behavior

- Add one `includeTypeBlocks` setting, disabled by default. When enabled,
  practice only the bodies of `ad-type` fenced blocks, in source order.
- Treat Type Block bodies as prose with the existing sentence segmentation,
  punctuation matching, and Inline navigation behavior; do not treat them as
  exact programming code merely because they use fences.
- Keep surrounding document content visible and read-only. Only Type Block
  sentences receive typing feedback, completion state, or navigation markers.
- Parse opening and closing fences with the existing fence parser, including
  supported fence lengths and fence characters.
- Keep existing normal Include preferences stored while Type Block mode is
  active and restore them when it is turned off. This is a recommended default
  for the toggle, not a separate profile system.
- Include effective Type Block eligibility in checkpoint compatibility. Do
  not restore progress against different eligible practice text.
- If a note has no Type Blocks, show a clear non-blocking empty state and do
  not fall back to practising the entire note. A short nonempty block remains
  eligible without the ordinary whole-note minimum-word threshold excluding it.
- When Type Block mode is off, keep `ad-type` content read-only rather than
  accidentally treating it as exact programming code when Code inclusion is
  enabled.

## Design constraint

Apply the exclusive selection in the existing extraction pipeline before
chunk construction. Reuse existing settings, source mapping, prose extraction,
and renderer paths. Do not add a second extraction profile manager, Markdown
parser, typing engine, checkpoint store, or post-extraction text-matching
filter.

## Review evidence

The inline reviews of `e0f9263` and the Phase 10 proposal identify this as a
missing P1 feature. Preference restoration and the off-mode handling of
`ad-type` are recommended UX decisions captured for acceptance, not baseline
requirements. The feature can ship separately from the P0 completion fixes.
