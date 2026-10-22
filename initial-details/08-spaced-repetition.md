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

## Level progression
Suggest moving up a recall level after 2 consecutive Good/Easy reviews at the current level; suggest moving down after an Again. User can override. Never force.

## Random selection modes
| Mode | Behaviour |
|---|---|
| True random | Uniform over the pool |
| Weighted (default) | Probability proportional to overdue-ness and weakness, with a floor so every item can appear |
| Neglected first | Longest since last practice first |
| Shuffle bag | No repeats until the entire pool has been seen, then reshuffle |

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
