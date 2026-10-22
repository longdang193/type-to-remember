# 05 Data contracts

Fixed interfaces between layers. Implement as TypeScript types in `src/core/types.ts`. Described here as tables.

## Chunk (output of content pipeline)
| Field | Type | Notes |
|---|---|---|
| id | string | Hash of normalised text plus note path |
| notePath | string | Vault-relative path at time of extraction |
| headingPath | string[] | e.g. ["Networking", "TCP"] |
| text | string | Typeable text, after extraction rules |
| wordCount | number | 30–80 target |
| keyTerms | string[] | For cloze; heuristic in MVP |
| contentHash | string | Hash of text only (for edit tracking) |
| index | number | Order within note |

## Session summary (output of any typing mode)
| Field | Type | Notes |
|---|---|---|
| sessionId | string | Unique (uuid-like), for merge on sync |
| startedAt | ISO timestamp | Local time with offset |
| endedAt | ISO timestamp | |
| dayKey | string | Local date after applying "day starts at" setting |
| mode | enum | "line" / "inline" / "chat" |
| level | 1–5 | Recall level |
| preset | string | e.g. "time-60", "words-50", "none" |
| activeSeconds | number | Excludes pauses |
| chunks | array | Per chunk: chunkId, notePath, contentHash, words typed, accuracy, errors (count), recallScore (nullable) |
| netWpm / rawWpm | number | |
| wpmKind | enum | "live" / "estimated" |
| accuracy | number | 0–1 |
| qualifies | boolean | Passed min accuracy and min length (for heatmap and streak) |
| source | enum | "note" / "multi" / "random" |
| weakWords | array | Optional, top mistyped words (cap at 10) |

## Storage layout (inside the plugin's own folder)
- `data.json` — settings, saved presets, small state (index version, last-used options).
- `sessions/YYYY-MM.json` — append-only list of session summaries for that month. One file per month limits conflict surface and size.
- `chunk-state.json` — per chunk or per note schedule state (see 08), keyed by chunk id. Written atomically (write temp, then rename).
- `daily-rollup.json` — optional totals per day for sessions older than 12 months, so old months can be archived.
- Every file has a `schemaVersion` and a migration function.

## Rules
- Never store per-keystroke data. One summary per session.
- Session files are append-only. Merge on load by `sessionId`; ignore duplicates.
- Writes are debounced and atomic. On parse failure, keep a `.bak` and start safely rather than overwriting.
- Paths in saved presets are updated on `vault.on('rename')`; on `delete`, flag the entry rather than delete silently.
- Notes opt-in is stored in the note (frontmatter or tag), not duplicated in plugin data, except the menu action which writes the frontmatter property only after explicit user action.

## Settings (global defaults)
Mode, level, preset, include/exclude toggles, strictness settings, min accuracy for qualifying (default 70%), min session length
(default 20 s), day starts at (default 04:00), heatmap metric and range, streak freeze on/off, random mode default,
min note length (default 20 typeable words), key bindings, theme-following options.
