import type { App } from 'obsidian';
import { combineKeys, drillKeys } from '../core/keys/aggregate';
import type { KeyRank } from '../core/keys/aggregate';
import { buildDrill, extractVocabulary } from '../core/keys/drill';
import type { WeightedKey } from '../core/keys/drill';
import type { Rng } from '../core/random/types';
import { toExtractOptions } from '../core/settings';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import type { NoteChunks } from './note-chunks';
import type { NoteIndex } from './note-index';

/** Notes read for their words when building a drill; a large vault is sampled, not read whole. */
const MAX_NOTES = 150;
/** Words in one drill. */
export const DRILL_WORDS = 50;

export interface Drill {
	words: string[];
	/** The weak keys it was built around; empty for a general warm-up. */
	keys: WeightedKey[];
}

/** Works out which keys are weak from your sessions, and builds drills from your own notes' words. */
export class KeysService {
	constructor(
		private readonly app: App,
		private readonly noteChunks: NoteChunks,
		private readonly index: NoteIndex,
		private readonly history: SessionHistory,
		private readonly settings: SettingsStore,
		private readonly rng: Rng,
	) {}

	/** Every key seen in your sessions' weakest-keys lists, worst first. */
	async ranks(): Promise<KeyRank[]> {
		return combineKeys(await this.history.loadAll());
	}

	/** The words of (a sample of) your opted-in notes. */
	private async vocabulary(): Promise<string[]> {
		this.index.start();
		const paths = [...this.index.records.keys()];
		// A shuffled sample, so a big vault does not always give the same notes.
		for (let i = paths.length - 1; i > 0; i--) {
			const j = Math.floor(this.rng.next() * (i + 1));
			[paths[i], paths[j]] = [paths[j] as string, paths[i] as string];
		}
		const options = toExtractOptions(this.settings.get());
		const texts: string[] = [];
		for (const path of paths.slice(0, MAX_NOTES)) {
			const file = this.app.vault.getFileByPath(path);
			if (!file) continue;
			try {
				for (const chunk of await this.noteChunks.chunksFor(file, options)) texts.push(chunk.text);
			} catch (error) {
				console.error('[type-to-remember] could not read a note for the drill', error);
			}
		}
		return extractVocabulary(texts);
	}

	/** A drill of words from your notes that give your weak keys the most practice; null if your notes have no words to use. */
	async drill(): Promise<Drill | null> {
		const [ranks, vocabulary] = await Promise.all([this.ranks(), this.vocabulary()]);
		if (vocabulary.length === 0) return null;
		const keys = drillKeys(ranks);
		return { words: buildDrill(vocabulary, keys, DRILL_WORDS, this.rng), keys };
	}
}
