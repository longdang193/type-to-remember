import type { Chunk } from '../types';
import { chunksUnder, headingKey, parseHeadingKey, startsWithPath } from './headings';
import { remapKeys, removeKeys } from './rename';
import type { CheckState } from './types';

export interface NoteSelection {
	/** The whole note. */
	all: boolean;
	/** Heading sections (a section includes its sub-headings), as heading keys. */
	headings: Set<string>;
}

/** What to practise, in a form that can be saved in a tab's state. */
export interface SelectionSpec {
	entries: {
		path: string;
		/** Heading paths; absent means the whole note. */
		headings?: string[][];
		/** Only these chunks of the note (a random draw). */
		chunkIds?: string[];
	}[];
	/** Set when the selection came from a random draw. */
	source?: 'random';
}

export interface HeadingCheck {
	state: CheckState;
	/** Covered by a selected note or a selected parent heading, so it cannot be changed on its own. */
	locked: boolean;
}

/** The picker's checkboxes: which notes, and which heading sections of notes, are chosen. */
export class Selection {
	private readonly entries = new Map<string, NoteSelection>();

	/** Number of notes with something selected. */
	get size(): number {
		return this.entries.size;
	}

	paths(): string[] {
		return [...this.entries.keys()];
	}

	noteState(path: string): CheckState {
		const entry = this.entries.get(path);
		if (!entry) return 'none';
		if (entry.all) return 'all';
		return entry.headings.size > 0 ? 'some' : 'none';
	}

	headingState(path: string, headingPath: readonly string[]): HeadingCheck {
		const entry = this.entries.get(path);
		if (!entry) return { state: 'none', locked: false };
		if (entry.all) return { state: 'all', locked: true };
		let covered = false;
		let below = false;
		for (const key of entry.headings) {
			const selected = parseHeadingKey(key);
			if (startsWithPath(headingPath, selected)) {
				covered = true;
				break;
			}
			if (startsWithPath(selected, headingPath)) below = true;
		}
		const own = entry.headings.has(headingKey(headingPath));
		if (covered) return { state: 'all', locked: !own };
		return { state: below ? 'some' : 'none', locked: false };
	}

	setNote(path: string, on: boolean): void {
		if (on) this.entries.set(path, { all: true, headings: new Set() });
		else this.entries.delete(path);
	}

	toggleNote(path: string): void {
		this.setNote(path, this.noteState(path) !== 'all');
	}

	/** Toggle a heading section. Ignored when it is locked by a selected note or parent heading. */
	toggleHeading(path: string, headingPath: readonly string[]): void {
		const check = this.headingState(path, headingPath);
		if (check.locked) return;
		const entry = this.entries.get(path) ?? { all: false, headings: new Set<string>() };
		const key = headingKey(headingPath);
		if (entry.headings.has(key)) {
			entry.headings.delete(key);
		} else {
			// A parent covers its sub-headings, so drop any that were chosen separately.
			for (const other of [...entry.headings]) {
				if (startsWithPath(parseHeadingKey(other), headingPath)) entry.headings.delete(other);
			}
			entry.headings.add(key);
		}
		if (entry.headings.size === 0 && !entry.all) this.entries.delete(path);
		else this.entries.set(path, entry);
	}

	clear(): void {
		this.entries.clear();
	}

	/** After a rename: keep the selection on the moved notes. */
	remap(from: string, to: string): void {
		remapKeys(this.entries, from, to);
	}

	/** After a deletion: forget the note, or everything under a deleted folder. */
	remove(path: string): void {
		removeKeys(this.entries, path);
	}

	toSpec(): SelectionSpec {
		return {
			entries: [...this.entries].map(([path, entry]) =>
				entry.all ? { path } : { path, headings: [...entry.headings].map(parseHeadingKey) },
			),
		};
	}

	static fromSpec(spec: SelectionSpec): Selection {
		const selection = new Selection();
		for (const entry of spec.entries) {
			if (!entry.headings) selection.setNote(entry.path, true);
			else {
				selection.entries.set(entry.path, { all: false, headings: new Set(entry.headings.map(headingKey)) });
			}
		}
		return selection;
	}
}

/** Check a value read from saved tab state before trusting it as a selection. */
export function isSelectionSpec(value: unknown): value is SelectionSpec {
	if (typeof value !== 'object' || value === null) return false;
	const entries = (value as { entries?: unknown }).entries;
	return (
		Array.isArray(entries) &&
		entries.every((entry: unknown) => {
			if (typeof entry !== 'object' || entry === null) return false;
			const e = entry as { path?: unknown; headings?: unknown; chunkIds?: unknown };
			if (typeof e.path !== 'string') return false;
			if (e.chunkIds !== undefined && !(Array.isArray(e.chunkIds) && e.chunkIds.every((id: unknown) => typeof id === 'string'))) return false;
			if (e.headings === undefined) return true;
			return Array.isArray(e.headings) && e.headings.every((h: unknown) => Array.isArray(h) && h.every((part) => typeof part === 'string'));
		})
	);
}

export type SkipReason = 'missing' | 'tooShort' | 'noMatch';

export interface Resolved {
	chunks: Chunk[];
	skipped: { path: string; reason: SkipReason }[];
}

/**
 * Turn a selection into the chunks to practise. `chunksByPath` has an entry per note (undefined when
 * the note is missing). Notes keep the given display order; overlapping picks are only counted once.
 */
export function resolveSelection(
	spec: SelectionSpec,
	chunksByPath: ReadonlyMap<string, readonly Chunk[] | undefined>,
	order: readonly string[] | undefined,
	minNoteWords: number,
): Resolved {
	const rank = new Map((order ?? []).map((path, i) => [path, i]));
	const entries = [...spec.entries].sort(
		(a, b) => (rank.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.path) ?? Number.MAX_SAFE_INTEGER),
	);
	const out: Resolved = { chunks: [], skipped: [] };
	const seen = new Set<string>();
	for (const entry of entries) {
		const chunks = chunksByPath.get(entry.path);
		if (!chunks) {
			out.skipped.push({ path: entry.path, reason: 'missing' });
			continue;
		}
		if (chunks.reduce((sum, chunk) => sum + chunk.wordCount, 0) < minNoteWords) {
			out.skipped.push({ path: entry.path, reason: 'tooShort' });
			continue;
		}
		const picked = entry.chunkIds
			? chunks.filter((chunk) => entry.chunkIds?.includes(chunk.id))
			: entry.headings
			? chunks.filter((chunk) => entry.headings?.some((h) => startsWithPath(chunk.headingPath, h)))
			: [...chunks];
		if (picked.length === 0) {
			out.skipped.push({ path: entry.path, reason: 'noMatch' });
			continue;
		}
		for (const chunk of picked) {
			const key = `${entry.path}\u0000${chunk.id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.chunks.push(chunk);
		}
	}
	return out;
}

/** Chunks of one heading section (used for a single click on a heading). */
export function sectionChunks(chunks: readonly Chunk[], headingPath: readonly string[]): Chunk[] {
	return chunksUnder(chunks, headingPath);
}
