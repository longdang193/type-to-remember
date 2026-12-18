import type { Component } from 'obsidian';
import type { MatchOptions, Chunk } from '../../core/types';
import type { LineLayout } from '../../core/types';
import type { PluginSettings, LineLevel } from '../../core/settings';
import type { TypingSession } from '../../modes/types';
import type { LineDocumentChunk, LineSnapshot } from '../../modes/line/session';
import type { InlineDocumentAnchor } from './inline-document';

/** What a stage may ask of the practice view that hosts it. */
export interface StageHost {
	settings(): PluginSettings;
	session(): TypingSession | null;
	level(): LineLevel;
	matchOptions(): MatchOptions;
	column(): HTMLElement | null;
	/** Draws where a chunk comes from (the note and section), in sessions over several notes. */
	renderChunkOrigin(host: HTMLElement, chunk: Chunk): void;
	/** Raw Markdown for each note in the session, when available for source-aware Inline rendering. */
	sourceMarkdown?(notePath: string): string | undefined;
	/** Stable full-document line surface while a focused typing projection is active. */
	documentSurface?(): readonly LineDocumentChunk[] | null;
	/** Keep the stable document surface laid out at the active pane width. */
	setDocumentSurfaceLayout?(layout: LineLayout): void;
	/** Canonical chunk occurrence and UTF-16 caret offset for the active projection. */
	activeCanonicalPosition?(snapshot: Pick<LineSnapshot, 'chunkIndex' | 'lineIndex'>): { chunkIndex: number; offset: number } | null;
	/** Render read-only Markdown using Obsidian's native renderer and note context. */
	renderMarkdown?(markdown: string, el: HTMLElement, sourcePath: string, component: Component): Promise<void>;
	/** Notify the host when source-aware Inline mapping needs a local Inline text view. */
	onInlineFallback?(reason: string): void;
	/** Activate the exact sentence occurrence, including a piece-local fallback anchor. */
	onActivateSentence?(anchor: InlineDocumentAnchor): void;
	/** Accepted document progress is authoritative for completed marker state. */
	isSentenceComplete?(anchor: InlineDocumentAnchor): boolean;
	canCorrectSentence?(anchor: InlineDocumentAnchor): boolean;
	inCorrectionReview?(): boolean;
	correctionCaret?(): { lineId: string; charIndex: number } | null;
	/** Speed of the race's pace marker, in words per minute. */
	pace(): number;
	/** Called at the end of every full draw: the pause overlay and the options bar follow the session. */
	afterRender(): void;
}

/**
 * The part of the typing page that differs between styles: how the prompt is drawn and how input is
 * read. The frame (options bar, stats, pause, results, saving) is shared and talks to every style
 * through this contract.
 */
export interface Stage {
	/** Settings whose change only redraws the stage and never restarts the session. */
	readonly layoutKeys: readonly (keyof PluginSettings)[];
	/** Build the stage inside `host`. */
	mount(host: HTMLElement): void;
	/** Draw everything from the session's current state. */
	render(): void;
	/** The input's value after a keystroke. Draws what changed. */
	typed(value: string): void;
	/** Draw again if the session moved on without a keystroke here (a time limit, a restart). */
	syncIfStale(): void;
	/** The clock moved (about four times a second): update anything that changes with time. */
	tick(): void;
	focus(): void;
	ownsInput(target: EventTarget | null): boolean;
	handleBackspaceAtStart?(): boolean;
	setComposing(on: boolean): void;
	/** Measure and lay out again after the pane, font or a setting changed. True if it redrew. */
	relayout(settingsChanged: boolean): boolean;
	scheduleRelayout(): void;
	destroy(): void;
}
