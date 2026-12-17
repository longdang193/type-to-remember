# Design: Exclusive Type Block practice

## Selection and settings

Add one persisted boolean setting, `includeTypeBlocks`, with default `false`.
Expose it as an Include option in the session bar and plugin settings.
When enabled, it is the effective extraction mode: existing Include toggles
are inactive for extraction, but their saved values remain unchanged. Turning
the setting off restores the user's prior normal Include behavior without a
selection-profile manager.
While enabled, other Include controls appear deselected/inactive. Ordinary
paragraph extraction must also be gated explicitly: disabling headings, lists,
quotes, tables, callouts, code, or math alone does not exclude default prose.

## Extraction and presentation

Recognize `ad-type` case-insensitively through the existing fenced-block
parser. Reuse its fence-length and fence-character handling. Extract each
matching block body before chunk construction and preserve source ownership
and source order. Treat its body as prose for matching, sentence segmentation,
and navigation. Text inside the selected fence remains eligible even when it
contains headings or list syntax; ordinary code inclusion settings do not
remove explicitly selected Type Block content.
When Type Block mode is off, retain `ad-type` bodies as read-only selected
learning content instead of treating them as exact code when Code inclusion
is enabled. Do not apply ordinary whole-note minimum-word thresholds to a
short, nonempty selected block.

The original note remains the presentation source. Render all surrounding
content in place as read-only context. Only Type Block bodies participate in
typing, completion, feedback, and sentence navigation. Continue using the
existing Inline source mapping and local fallback behavior when fine mapping is
unavailable.
Render the source text once. If a third-party admonition renderer cannot mix
interactive and native read-only fragments, use the existing semantic block
container for the typeable body and native rendering for read-only fragments;
do not depend on a particular plugin or duplicate the body as a second copy.

## Empty state and checkpoint compatibility

When Type Block mode is enabled and no nonempty matching block exists, show a
non-blocking message: “No Type Blocks found in this note. Disable Type Block
to practise normal document content.” Never silently switch the effective
selection to the whole note.

Include the effective Type Block selection and extraction semantics in the
existing checkpoint compatibility key. If eligibility or practice text
changes, start fresh using existing incompatible-checkpoint handling.

## Validation intent

Verify multiple blocks and source order, three- and four-character fences,
tilde fences, prose matching and punctuation rules, read-only surrounding
content, settings round-trip, empty state, and checkpoint invalidation.
