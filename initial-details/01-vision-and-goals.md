# 01 Vision and goals

## Problem
People collect notes (their own or AI-generated) and forget the basics and important facts over time. Re-reading feels
productive but is passive. Typing the content out builds recall and fluency, but nobody does it consistently.

## Idea
A typing-practice mode inside Obsidian, in the style of Monkeytype and TypingTest.com. The user practises on their own
notes, with progress tracking, spaced repetition and a heatmap, so remembering becomes a habit rather than a chore.

## Target users
Obsidian users who keep knowledge notes: students, developers, language learners, researchers, anyone building a second brain.
Secondary: people who want to raise typing speed on content that matters to them.

## Core principles
1. **Memory first, speed second.** Typing is the vehicle; retention is the goal. Offer recall levels so it is not mere copying.
2. **Notes are sacred.** Practice never edits notes.
3. **Short sessions.** Chunked, a few minutes at a time.
4. **Honest metrics.** WPM, accuracy and recall are separate and never mixed across modes.
5. **Native feel.** Follows the user's Obsidian theme and conventions.
6. **Local and private.** No network, no telemetry.

## Success measures
- A user can start a practice session from a note in under 3 clicks.
- Median session is under 5 minutes; chunks load instantly (under 200 ms) for notes up to 5,000 words.
- Users with the heatmap on practise on more days than without (qualitative for now).
- No data loss across sync, rename, or note edits.

## Non-goals (for now)
- Cloud sync of its own, accounts, leaderboards, multiplayer.
- Built-in AI generation (optional later, behind a setting).
- Teaching touch-typing technique (no keyboard diagrams or finger guides).
