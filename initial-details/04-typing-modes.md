# 04 Typing modes

The three modes have **genuinely different core logic**. They share the chunk-in / summary-out contract (05), nothing else.

## Comparison
| | Inline (Monkeytype) | Line-by-line (TypingTest "Normal") | Chat / bottom input |
|---|---|---|---|
| Input capture | Hidden input, global listener while view focused | One real input per line | One text box |
| Matching unit | Character | Character within line, then line | Word, then whole chunk |
| Backspace | Current word only (configurable) | Free within current line | Free until submit |
| Judged when | Every keystroke | Every keystroke, line locks on completion | On submit |
| Error handling | Mark red, continue or stop (setting) | Mark red, optionally block line completion | Diff after submit |
| WPM | Live, correct characters / 5 | Live, per line and cumulative | Computed from time-to-submit, labelled "estimated" |
| Hidden prompt support | No | Partial (prompt line fades or shortens) | Yes |
| Phase | Later | **First (MVP)** | Later |

## Mode 1: Line-by-line (build first)
- A chunk is broken into display lines of 5–8 words (by word count, never by pane width). Single long tokens (URLs) get their own line.
- The space where a line breaks belongs to the line before it: it is shown as a dot at the line's right end and is typed (owner decision, Phase 6 review). A newline is not typed, and the last line of a chunk has no trailing space. A word counts when its last letter is typed.
- Line length: lines fill the pane by default and re-flow when it resizes (see 06); the typing line stays exactly as wide as the active prompt line. A word-limit preset ends at the exact word, even mid-line.
- Visible window: one finished line, the active line and four upcoming lines (owner decision; the first draft said 3–4 lines). Upcoming lines fade with distance. The typing line sits directly beneath the active prompt line by default, or in one place below all the prompt lines (setting `inputPosition`, also a chip in the bar's gear panel; owner request). Changing it never restarts a session. Completed lines collapse upward.
- Prompt in muted grey. Every space in the prompt is drawn as a centre dot (·), over a real space. Characters you have typed correctly turn the normal text colour; a wrong character, or a wrong space (its dot), turns the error colour. There is no background box or underline (owner decision, Phase 3 review). The input line is exactly as wide as the prompt line and uses the same font and padding, so typed characters sit under the prompt characters. A caret on the active input.
- Line completes when its character count is reached (and, if "block on error" is set, only when all characters match).
- A line locks automatically when its length is reached (and every character matches, if "block on error" is on). There is no early skip. Esc pauses. Tab restarts the chunk. Settings control these bindings.
- Timer: starts on first keystroke. Presets: time (15/30/60/120 s), words (25/50/100), none. When time ends, session ends mid-chunk and records partial progress.
- At level 2 (Fade) finished lines are hidden and letters typed correctly fade (mistakes stay visible); at level 3 (Hint) the prompt shows only the first letter of each word, the rest as underscores of the same width, while the input line is blank (owner approved in Phase 6).

## Word box (added in Phase 7a, owner request)
A fourth mode alongside the three below: a 10FastFingers-like word box. The chunk's words in order, a few lines visible, the current word highlighted, one input. A space commits the word (right or wrong); earlier words cannot be edited; Backspace works inside the current word. Accuracy counts keystrokes (a committed space is a right one); net WPM counts the characters of words typed right, with their spaces. Level 1 only for now (Fade and Hint belong to Lines). Summary `mode = "words"`; WPM is never mixed with other modes.

## Race (built in Phase 7b) and Key drill (planned, owner approved)
Race: a TypeRacer-like flowing paragraph with a lane, solo against a pace marker (the setting, or your average over your last ten qualifying races, 40 wpm before any), no network. Strict rules: a space commits a word only when it is exactly right; a wrong word's space is a mistake; Backspace always works. Summary `mode = "race"`. Key drill: practice words taken from your own notes that contain your weakest keys, with a keyboard view; it needs a per-session per-key aggregate (error counts and average speed, no per-keystroke sequence), a small addition to the data contract.

## Mode 2: Inline (Monkeytype style, later)
- Prompt text shown as one flowing block; user types over it. Per-character colouring in place. Caret follows.
- Pure character state machine with word boundaries. Extra characters beyond a word are shown red (Monkeytype convention).
- Levels 1–2 only (hiding the text breaks the metaphor).
- Needs hidden input, careful focus handling, IME composition handling.

## Mode 3: Chat / bottom input (later)
- Each chunk is a "message": prompt above, answer box at bottom, answered chunks scroll up as history.
- Prompt may be full, partial (hint), cloze, or heading only (blind) depending on level.
- Submit with Enter (Shift+Enter for newline). After submit: word-level diff against original, with scores.
- Matching: normalise (case, punctuation, whitespace per settings), align by words (edit distance), score = matched words / total words. Optional later: fuzzy accept for key terms.
- Not a live WPM mode. Summary records `wpmKind = "estimated"`.

## Recall ladder (applies across modes where it fits)
| Level | Name | Prompt shown | Skill | Modes |
|---|---|---|---|---|
| 1 | Copy | Full | Typing speed | Line, Inline |
| 2 | Fade | Fades as you pass | Short-term recall | Line, Inline |
| 3 | Hint | First letters of words | Cued recall | Line, Chat |
| 4 | Cloze | Key terms blanked | Targeted recall | Chat |
| 5 | Blind | Heading only | Free recall | Chat |

Key terms for cloze (level 4): MVP uses simple heuristics (bold text, capitalised terms, numbers, terms in wikilinks/backticks).
Optional AI selection is later and behind a setting.

## Matching and strictness (shared settings, per-mode interpretation)
- Case sensitive: off by default. Punctuation strict: off by default. Phase 1 reading of "not strict": any punctuation mark is accepted for any other (so "," for "."), never for a letter, digit or space.
- Smart quotes and dashes normalised. Multiple spaces collapse. Unicode normalised (NFC).
- Backspace allowed: on by default. Stop on error: off by default.
- Define these in `src/core/match` as pure functions with a table of test cases.

## Metrics definitions (write these into tests)
- **Raw WPM** = all typed characters / 5 per minute. **Net WPM** = correct characters / 5 per minute.
- **Accuracy** = correct keystrokes / total keystrokes (live modes); matched words / total words (chat mode). Every appended character is a keystroke, so a mistake that is later corrected still counts against accuracy; backspaces are not keystrokes. Net WPM uses characters correct in the final text; raw WPM uses all keystrokes.
- **Recall score** = fraction of chunk text the user produced correctly **without prompt visible**; `null` at levels 1–2 (prompt visible), never 0.
- WPM is stored with its mode and never aggregated across modes.
