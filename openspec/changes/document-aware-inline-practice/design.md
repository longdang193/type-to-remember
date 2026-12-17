# Design: Document-aware Inline practice

## Current behavior and evidence

- `extractSections()` turns Markdown into typeable sections. It drops fenced
  code when code practice is disabled, skips display math when math practice is
  disabled, simplifies inline syntax, and flattens table rows into cell text.
- Extraction joins buffered source lines, strips presentation syntax, collapses
  whitespace, and normalizes Unicode. A practice character can map to a source
  span, while a separator introduced by extraction or chunking can have no
  source character.
- `chunkSections()` packs extracted paragraphs into chunks and joins adjacent
  paragraphs with spaces. Chunk text and heading paths do not retain all source
  block positions or Markdown presentation details.
- `splitLines()` may add a typeable trailing space at a soft line boundary,
  while hard source newlines do not necessarily become typeable characters.
- The Inline renderer builds its document from the session's chunk/line view.
  It cannot render source content the extraction pipeline removed.
- Headings are retained as text/path metadata for practice and origin labels,
  but the practice contract does not preserve heading level and original
  position as a document block.
- The current line session advances sequentially through visual lines. Its
  completion and scheduling assumptions cannot treat a jump over content as
  completion of that content.
- Session summaries store completed aggregate results, not resumable partial
  input or an active source position.
- The review is based on the pinned repository commit and supplied screenshots;
  its proposed scope and implementation choices were not tested in Obsidian.

## Design decisions

### Shared source and practice model

Use the source Markdown as the canonical material. Produce one lightweight
document model that retains ordered structural blocks, stable source positions,
and provenance emitted alongside the existing extraction and chunking
transformations. The document renderer and practice engine consume that shared
mapping; do not maintain independent parsers or positional systems that can
drift.

A structural block may contain no typeable ranges, one range, or multiple
ranges. Keep canonical practice text, chunk IDs, hashes, matching, and
separator accounting unchanged. Represent raw Markdown and practice-string
offsets as UTF-16 code-unit offsets for slicing, and convert at the boundary to
Unicode code-point indices for character feedback. A normalized practice span
may map to a source range; represent synthetic separators explicitly rather
than fabricating a source offset. Never recover positions by global text search
or assume one visual line belongs to one source block.

Partition rendered input ranges at block/style boundaries while preserving the
exact existing sequence of eligible practice characters. Keep hard source
breaks and paragraph boundaries; ordinary soft Markdown line breaks may follow
reading-view behavior. A resize changes layout only, not semantic progress.
First-release provenance must cover eligible heading text and ordinary
paragraph transformations including emphasis, Markdown link labels, collapsed
whitespace, excluded inline math gaps, and LF/CRLF soft-line normalization.
Represent each normalized practice span with its contributing source range(s);
do not map removed markup or excluded math as typeable text. Mapping must be
exact for supported transforms; unsupported syntax returns a detectable
failure and falls back to ordinary Under/Below practice for that note with a
brief nonblocking explanation.

Excluded content remains visible at its source position but never contributes
characters, progress, statistics, or scheduling credit. Preserve existing
extraction settings as eligibility rules. Do not change existing chunk
identities or content hashes.

### Markdown rendering

Use Obsidian's native Markdown renderer for source blocks that are not being
typed, where its API supports the required host and lifecycle. Supply the
original note path for relative links and clean up renderer components with the
view lifecycle. Do not execute interactive query blocks solely for display.
Render headings and ordinary prose as the initial inline targets; support list
and quote text when caret geometry works with the native inline input. Do not
duplicate a typeable heading as both a rendered heading and a separate plain
text exercise.

Preserve code, math, quotes, callouts, tables, images, and horizontal rules in
their original positions. For eligible code/math or other complex content, use
one readable literal target in place or fall back to the existing Under/Below
layout for that note and explain the fallback. Never silently omit eligible
text or add a second visible typing copy. Frontmatter and comments remain
hidden as in reading view. Render affected blocks only when needed and verify
actual geometry in Obsidian before broadening supported inline targets.

### Character-state appearance

Scope visual changes to the Inline document. Pending text must be visibly
muted while remaining readable; correct text must remain clear; wrong text must
remain distinct after line completion. Remove the full-width active-row
highlight in favor of a local caret/focus indication. Use Obsidian theme
variables and preserve shared styles for other practice layouts and recall
levels.

### Sentence navigation and focused attempts

Create semantic sentence anchors from eligible text ranges within document
blocks. Anchor identity must include source position so duplicate sentence text
remains independently addressable. Sentence segmentation must use
`Intl.Segmenter` when available and a documented fallback, with explicit tests
for German abbreviations and Unicode; do not assume `Intl.Segmenter` alone
handles abbreviations such as `z. B.`, `bzw.`, and `Dr.` correctly. Place a
subtle accessible button or gutter marker at each sentence start, with a clear
label and tooltip. The marker exposes two distinct actions: “Go to sentence”
changes only the viewport, while “Practise from here” starts a focused attempt.

A focused attempt begins at the selected sentence and continues through the
end of the selected practice content using existing finish/preset controls. It
is a separate ephemeral attempt, not a continuation of the main attempt. It
does not persist a second checkpoint or alter the main attempt's progress,
feedback, or checkpoint, even if abandoned. Use clean feedback for the focused
attempt. Do not advance the main sequential cursor over skipped text. Project
results back to original chunk occurrences and ranges: explicitly mark partial
original chunks `completed: false`, permit normal completion only for fully
covered chunks, and count only actual typing. Do not add focused-attempt time to
the main attempt. If projection cannot safely preserve completion semantics,
conservatively withhold scheduling credit and disclose the limitation.

### Checkpoint lifecycle

The first release stores one device-local checkpoint per whole-note Inline Copy
session and compatible practice configuration. A single active writer owns a
checkpoint; reopening the same note should focus its existing practice view
when possible. Whole-note scope intentionally avoids arbitrary selection,
multi-note, random/drill, focused-attempt, and unsupported-preset checkpoints;
those sessions remain usable with the existing lifecycle and clearly indicate
that durable resume is unavailable.

A checkpoint contains a schema/pipeline version, note identity, exact raw
Markdown fingerprint, extraction/matching rules, level and preset, fixed
attempt/session ID and start time, canonical practice position, completed and
partial attempt state, counters and key/weak-word tallies, active time, restart
baseline, and update time. Store state sufficient to restore equivalent
statistics, not only cursor and visible feedback. Do not store DOM, rendered
HTML, or a copy of the source note. Do not use modification time or the
normalized practice-content hash as the sole content validator. Cosmetic theme
and viewport settings do not invalidate a checkpoint.

Save with a maximum bounded interval so continuous typing cannot starve writes,
and coalesce additional saves at sentence/chunk completion, pause, and view
close; never write on every keystroke. On restore, rebuild presentation for the
current width without replaying keystrokes or changing counters, restore to a
paused/ready-to-resume state, and clear the previous keystroke timestamp so
offline time does not affect timing or key-speed metrics. Changed source or
incompatible eligibility/matching rules offer a fresh attempt. Missing or
corrupt checkpoints fall back to ordinary new practice.

Closing, pausing, or switching away from an unfinished supported attempt saves
the checkpoint and does not finalize it as a completed session. Explicit Finish
and natural completion finalize it. Freeze one summary (including ID, end time,
and destination day/month) before persistence and retry exactly that summary
through the existing session log. After successful append, remove the
checkpoint and recoverable temporary/backup copies, or leave a completed
tombstone. Serialize/cancel/drain stale debounced writes; a finalized recovered
checkpoint retries append/cleanup rather than resuming. Remove checkpoint
state only after successful finalization. On storage failure, keep practice
usable, retain recoverable state, and show a nonblocking warning.

“Start over” requires an explicit replace/discard choice. Offer Resume/Start
over when a valid checkpoint exists. Follow note renames while open where
feasible; exact content matching is sufficient and fuzzy rename recovery is out
of scope.

## Dependency order

1. Ship the Inline-scoped contrast/caret styling fix independently.
2. Add source provenance alongside extraction/chunking; prove unchanged
   practice text, separators, chunk IDs, and hashes with fixtures.
3. Render source structure and eligible ranges in place, including completed
   review; verify actual Obsidian geometry and safe fallback.
4. Add semantic sentence anchors and viewport-only navigation.
5. Add ephemeral focused attempts with correct chunk projection and checkpoint
   preservation.
6. Add checkpoint export/restore, bounded writer ownership, and idempotent
   finalization using the existing session log.
7. Run targeted integration tests and an Obsidian smoke check before broadening
   typeable block support.

Visual contrast is independent and can be implemented before the document
model, but should be validated against light and dark themes.

## Invariants

- The source note remains canonical; visibility and typing eligibility are
  separate concerns.
- Every eligible practice span has explicit provenance to one or more source
  ranges or is explicitly synthetic; coordinate systems and Unicode boundary
  conversions are declared. Non-eligible content has no practice range.
- Duplicate text is distinguished by source position, not text equality.
- Navigation and partial focused attempts never imply completion of skipped
  sentences or chunks.
- Checkpoints never alter completed-session history until the attempt is
  genuinely finalized.
- Fade and Hint concealment, Under/Below layouts, and existing sequential
  practice remain intact.

## Validation intent

- Verify document blocks and source mappings for headings at levels 1–6,
  paragraphs, code, inline/display math, quotes, callouts, lists, tables,
  images, horizontal rules, frontmatter, and comments.
- Compare canonical practice text, chunk IDs, and hashes with the existing
  pipeline for repeated sentences, markup, links, mixed/excluded math,
  decomposed Unicode, CRLF, and chunks crossing source blocks.
- Verify excluded blocks remain visible and contribute zero typing feedback,
  characters, statistics, or scheduling credit.
- Verify typeable headings are not duplicated and completed-document review
  retains source structure and character feedback.
- Verify Inline state contrast in light and dark themes, including completed
  wrong characters, keyboard focus, and color-independent state indication.
- Verify sentence navigation by keyboard and pointer, start-of-sentence marker
  placement, responsive reflow, duplicate sentences, German abbreviations, and
  Unicode.
- Verify focused attempts crossing chunk boundaries preserve the main
  checkpoint, leave skipped content pending, mark partial chunks incomplete,
  and do not award partial-chunk scheduling credit.
- Verify checkpoint restoration of counters, tallies, partial input, feedback,
  restart baseline, and active time; exact Markdown invalidation; compatible
  configuration checks; corrupt/missing fallback; bounded autosave; and
  idempotent finalization across month rollover, stale backup, and interrupted
  deletion.
- Preserve existing Copy, Fade, Hint, Under, Below, chunk, scheduler, and
  session-summary behavior.

## Verification results

- `npm test`: 34 test files and 677 tests passed.
- Production TypeScript/build, ESLint, Stylelint, focused integration suites,
  and `git diff --check` passed.
- `openspec validate document-aware-inline-practice --type change --strict
  --json`: passed.
- Native Obsidian smoke check passed in an isolated Obsidian 1.6.7 profile.
  MarkdownRenderer resolved `./Related.md` against `Notes/Inline smoke two.md`
  to `Notes/Related.md`; display math rendered through MathJax; code and quote
  blocks remained read-only; closing the practice view unloaded its renderer
  component and removed its rendered blocks. The focused input overlaid the
  active row and aligned its native caret with the first prompt character. At
  700px and 390px emulated viewport widths, the prompt reflowed without
  horizontal overflow or inline fallback.
