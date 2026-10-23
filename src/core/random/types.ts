export const RANDOM_MODES = ['random', 'weighted', 'neglected', 'bag'] as const;
export type RandomMode = (typeof RANDOM_MODES)[number];

export const RANDOM_MODE_LABELS: Record<RandomMode, string> = {
	random: 'True random',
	weighted: 'Weighted',
	neglected: 'Neglected first',
	bag: 'Shuffle bag',
};

/** Which notes can be drawn. Exclude wins over include. */
export interface PoolFilter {
	/** Folder paths; empty means anywhere in the vault. "/" is the vault root. */
	includeFolders: string[];
	excludeFolders: string[];
	/** Notes in subfolders of a chosen folder count too. */
	subfolders: boolean;
	/** Tags without the leading #; a tag also matches its nested tags. Empty include means any. */
	includeTags: string[];
	excludeTags: string[];
	/** Only notes that are opted in. */
	onlyOptedIn: boolean;
}

export interface RandomOptions {
	filter: PoolFilter;
	mode: RandomMode;
	/** 0 means one whole note; otherwise this many chunks. */
	chunks: number;
}

export interface RandomPreset {
	id: string;
	name: string;
	options: RandomOptions;
}

/** A note as the pool sees it. */
export interface PoolNote {
	path: string;
	/** Tags without the leading #. */
	tags: readonly string[];
	optedIn: boolean;
	/** Typeable words, once the note's chunks have been loaded. */
	words: number | null;
	chunks: number | null;
}

export const DEFAULT_FILTER: PoolFilter = {
	includeFolders: [],
	excludeFolders: [],
	subfolders: true,
	includeTags: [],
	excludeTags: [],
	onlyOptedIn: true,
};

export const DEFAULT_RANDOM_OPTIONS: RandomOptions = { filter: DEFAULT_FILTER, mode: 'weighted', chunks: 5 };

/** Source of random numbers in [0, 1), so draws can be repeated in tests. */
export interface Rng {
	next(): number;
}

export const MAX_RANDOM_CHUNKS = 50;
