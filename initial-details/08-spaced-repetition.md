# 08 Spaced repetition and random selection

## Unit
Schedule per **chunk** (id by content hash). Note-level strength is derived from its chunks.

## Model
Start simple: an SM-2-style scheduler with a clear upgrade path to FSRS later. Keep the scheduler behind an interface so it can be swapped.
Inputs per review: accuracy, recall level, recall score (if any), time taken. Convert to a grade (Again / Hard / Good / Easy):
- Accuracy below 80% or recall score below 0.5: Again.
- 80–92%: Hard. 92–98%: Good. Above 98% at an unassisted level (3+): Easy.
- Level 1–2 (prompt visible) caps the grade at Good, since copying proves less than recalling.
State per chunk: ease, interval (days), due date, lapses, last review, streak of Good or better.
Note strength = weighted mean of its chunks' retrievability (due-ness and ease). Show as a bar.

## Phase 6 decisions
- State is derived by replaying all sessions in time order (`src/core/schedule/replay.ts`); nothing is stored. Only completed chunks count; one update per chunk per day except an Again; every completed chunk counts, even from sessions below the streak thresholds. Unseen chunks are new, not due; edited chunks start fresh.
- Boundaries: accuracy below 0.80 Again; 0.80 up to 0.92 Hard; 0.92 up to and including 0.98 Good; above 0.98 Easy at level 3 or higher (Good at levels 1 and 2). Recall score below 0.5 is Again.
- SM-2 style: start ease 2.5, minimum 1.3. Good: 1 day, 3 days, then interval x ease. Hard: interval x 1.2, ease -0.15. Easy: 3 days first, then interval x ease x 1.3, ease +0.15. Again: 1 day, +1 lapse (not for a first review), ease -0.2.
- Retrievability = 0.9 to the power (days since review / interval). Note strength = mean over the note's current chunks, never-typed chunks counting 0. A chunk is weak when its ease is 1.8 or lower or it has two lapses.
- Fade (level 2): lines you have finished are hidden and correctly typed letters fade; mistakes stay. Hint (level 3): first letter of each word, the rest underscores, same width; recall score = correct characters over characters in the chunk.
- Weighted random: weight = 0.15 + 0.5 x (1 - strength) + 0.35 x (due chunks / chunks); never reviewed = 1. Queue `auto` returns a note on its earliest due chunk, never on or before the day it was finished.

## Level progression
Suggest moving up a recall level after 2 consecutive Good/Easy reviews at the current level; suggest moving down after an Again. User can override. Never force.

## Random selection modes
| Mode | Behaviour |
|---|---|
| True random | Uniform over the pool |
| Weighted (default) | Probability proportional to overdue-ness and weakness, with a floor so every item can appear |
| Neglected first | Longest since last practice first |
| Shuffle bag | No repeats until the entire pool has been seen, then reshuffle |

## Phase 5 decisions
Notes are drawn first, then chunks within the note (at most a third of a multi-chunk draw from one note, when three or more notes are in the pool). Until the Phase 6 scheduler exists, weighted uses weight = 0.15 + 0.5 x min(days since last practice / 30, 1) + 0.35 x (1 - accuracy of the last session), and a note never practised weighs 1; neglected first sorts by last practice. The shuffle bag is stored per device and starts over when its pool (folders, tags, subfolders, opt-in filter) changes. Folders and tags are chosen as lists with pickers rather than a tri-state tree.

## Pool rules
- Include folders and exclude folders; **exclude wins** on conflict. Optional subfolders. Tag include/exclude. Opt-in property filter.
- Minimum typeable length enforced (default 20 words). Live pool size displayed.
- Saved presets (e.g. "Work", "Languages", "Quick 5 minute mix") store folder paths, tags, mode and count; update paths on rename.
- Random sessions count towards heatmap and scheduling exactly like chosen ones.
- Pool index is cached and updated incrementally.

## Heatmap and streak rules
- Only sessions with `qualifies = true` count (min accuracy 70%, min length 20 s, both configurable).
- Day boundary uses "day starts at" (default 04:00).
- Streak freeze (default on): one missed day is forgiven in any rolling 7 days, and forgiven days must be at least 7 days apart. Two missed days in a row always end a streak, and a forgiven day does not add to the count. A streak is not broken until a whole day passes without practice, so today not yet practised does not reset it.

## Queue (added after Phase 4)
A note-level to-do list that is separate from the memory model: the queue is what you decide to practise next, the scheduler (this file) is what is due. Properties `queue` and `queue_repeat` are read from the note; finished state lives in the plugin's own per-device `queue.<deviceId>.json` (events: entered, finished, requeued, skipped), merged on read. Finished means every current chunk was typed in a qualifying session since the round began. `queue_repeat: auto` will use the scheduler's interval in Phase 6 and acts as `never` until then. Fixed dates (`queue_due`) make a note scheduled until the day, then waiting, then overdue; the round starts on the due day. The done flag in the note works both ways through `flag` events (see `src/core/queue/flags.ts`). The code in `src/core/queue` takes an activity name, so a recall plugin can reuse the convention; each activity writes its own `queue_<activity>_*` results.
