# Initial details — index

Purpose: give Claude Code (planning with Opus, then implementing) everything needed to plan and build the plugin well.

| File | Contents |
|---|---|
| 01-vision-and-goals | Why, who for, success measures, non-goals |
| 02-features-and-scope | Full feature list, tiered MVP / v1 / later |
| 03-architecture | Layers, modules, data flow, Obsidian integration points |
| 04-typing-modes | The three modes and their different core logic, recall levels |
| 05-data-contracts | Chunk, session summary, storage layout, sync-safety |
| 06-content-pipeline | Markdown extraction, chunking, include/exclude rules |
| 07-dashboard-and-ui | Layout, heatmap, sidebar picker, pre-session bar, settings |
| 08-spaced-repetition | Scheduling model, weighting, random pools |
| 09-risks-and-loopholes | Known flaws and agreed mitigations |
| 10-build-plan | Phases with acceptance criteria |
| 11-open-questions | Decisions still needed from the owner |

## Suggested kickoff
1. Put `CLAUDE.md` in the project root and this folder beside it.
2. In Claude Code run `/model` and pick the `opusplan` option if available (Opus for planning, a faster model for execution), or choose Opus manually. Start in plan mode (Shift+Tab to cycle modes).
3. Paste the prompt in `kickoff-prompt.md`.
4. Approve the plan for Phase 0 and 1 only. Review. Then continue phase by phase.

## Glossary
- **Note**: an Obsidian markdown file. **Typeable text**: the note after extraction rules.
- **Chunk**: a 30–80 word unit of typeable text, the unit of practice and scheduling.
- **Line**: a 5–8 word display line within a chunk (line-by-line mode).
- **Mode**: inline, line-by-line or chat input. **Recall level**: 1 Copy to 5 Blind.
- **Session**: one continuous practice run producing one summary.
