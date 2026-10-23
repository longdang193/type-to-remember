import { evaluateLine } from '../../core/match/match';
import { paceProgress } from '../../core/race/pace';
import type { PluginSettings } from '../../core/settings';
import type { WordSession, WordSnapshot } from '../../modes/words/session';
import type { TypingSession } from '../../modes/types';
import { labelWithHiddenText } from '../a11y';
import type { Stage, StageHost } from './stage';

export type WordVariant = 'box' | 'race';

/** Lines of text the race shows; it is a paragraph, so it gets more room than the word box. */
const RACE_LINES = 6;

function isWordSession(session: TypingSession | null): session is WordSession {
	return session !== null && (session.style === 'words' || session.style === 'race');
}

/**
 * Two styles that share one way of typing: the chunk's words, one input, a space commits a word.
 * "box" is the word box (10FastFingers style): a boxed block of words, a wrong word is committed and
 * marked. "race" (TypeRacer style) shows a flowing paragraph with a lane above it, you against a pace
 * marker, and a word must be right before the space moves you on.
 */
export class WordStage implements Stage {
	readonly layoutKeys: readonly (keyof PluginSettings)[];

	private root: HTMLElement | null = null;
	private boxEl: HTMLElement | null = null;
	private wordEls: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	private youEl: HTMLElement | null = null;
	private paceEl: HTMLElement | null = null;
	private youLabel: HTMLElement | null = null;
	private renderedKey = '';
	private renderedLines = 0;
	private lastIndex = -1;

	constructor(
		private readonly host: StageHost,
		private readonly variant: WordVariant,
	) {
		this.layoutKeys = variant === 'box' ? ['wordBoxLines', 'lineLayout'] : ['lineLayout'];
	}

	mount(host: HTMLElement): void {
		this.root = host.createDiv({ cls: this.variant === 'race' ? 'ttr-wordstage ttr-race' : 'ttr-wordstage' });
		this.applyWidth();
	}

	destroy(): void {
		this.root = null;
	}

	private words(): WordSession | null {
		const session = this.host.session();
		return isWordSession(session) ? session : null;
	}

	private key(snap: WordSnapshot): string {
		return `${snap.phase}:${snap.chunk?.id ?? ''}:${snap.chunksDone}`;
	}

	private lines(): number {
		return this.variant === 'race' ? RACE_LINES : this.host.settings().wordBoxLines;
	}

	ownsInput(target: EventTarget | null): boolean {
		return target !== null && target === this.input;
	}

	setComposing(): void {
		// The input shows its own text, so nothing needs to step aside for an input method.
	}

	focus(): void {
		if (this.words()?.snapshot().phase === 'paused') return;
		this.input?.focus();
	}

	typed(value: string): void {
		const session = this.words();
		if (!session) return;
		session.typed(value);
		const snap = session.snapshot();
		if (snap.phase === 'finished') return;
		if (this.key(snap) !== this.renderedKey) {
			this.render();
			return;
		}
		// A committed word empties the input; a rejected edit or space puts the old text back.
		if (this.input && this.input.value !== snap.typed) this.input.value = snap.typed;
		this.update(snap);
	}

	/** The clock moved: the pace marker is the only thing that changes by itself. */
	tick(): void {
		const snap = this.words()?.snapshot();
		if (snap && this.variant === 'race') this.updateLane(snap);
	}

	syncIfStale(): void {
		const snap = this.words()?.snapshot();
		if (snap && this.key(snap) !== this.renderedKey && snap.phase !== 'finished') this.render();
	}

	/**
	 * Width follows the same setting as the line style: the whole pane ("Fit window"), or the narrow reading
	 * column. The options bar keeps its own width either way.
	 */
	private applyWidth(): boolean {
		const fit = this.host.settings().lineLayout === 'fit';
		const column = this.host.column();
		const changed = column !== null && column.hasClass('ttr-fit') !== fit;
		column?.toggleClass('ttr-fit', fit);
		return changed;
	}

	relayout(settingsChanged: boolean): boolean {
		const widthChanged = this.applyWidth();
		const linesChanged = this.variant === 'box' && this.host.settings().wordBoxLines !== this.renderedLines;
		if (settingsChanged && (linesChanged || widthChanged)) {
			this.render();
			return true;
		}
		return false;
	}

	scheduleRelayout(): void {
		// Words wrap by themselves; only the scroll position can drift when the pane changes width.
		window.requestAnimationFrame(() => {
			const snap = this.words()?.snapshot();
			if (snap) this.scrollToCurrent(snap.wordIndex);
			// The first draw can happen while the tab is still hidden, where focus does not stick. Take it once the
			// tab shows, but only if nothing else (the options bar, say) has it.
			const active = document.activeElement;
			if (this.root?.isShown() && (!active || active === document.body)) this.focus();
		});
	}

	render(): void {
		const session = this.words();
		const root = this.root;
		if (!session || !root) return;
		const snap = session.snapshot();
		const lines = this.lines();
		this.renderedKey = this.key(snap);
		this.renderedLines = lines;
		root.empty();
		this.wordEls = [];
		this.lastIndex = -1;

		if (this.variant === 'race') this.renderLane(root);
		if (snap.chunk) this.host.renderChunkOrigin(root, snap.chunk);

		const box = root.createDiv({ cls: this.variant === 'race' ? 'ttr-wordbox ttr-racetext' : 'ttr-wordbox' });
		box.setCssProps({ '--ttr-word-lines': String(lines) });
		this.boxEl = box;
		snap.words.forEach((word, i) => {
			const el = box.createSpan({ cls: 'ttr-word' });
			el.dataset.index = String(i);
			el.createSpan({ cls: 'ttr-word-text', text: word });
			this.wordEls.push(el);
			// The space is outside the word, so the line can break there.
			if (i < snap.words.length - 1) box.createSpan({ cls: 'ttr-char ttr-space ttr-word-gap', text: ' ' });
		});

		const wrap = root.createDiv({ cls: 'ttr-wordinput' });
		this.input = wrap.createEl('input', {
			cls: 'ttr-input ttr-word-input',
			attr: { type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off' },
		});
		labelWithHiddenText(this.input, 'Type the highlighted word');
		this.input.value = snap.typed;
		this.input.disabled = snap.phase === 'paused';

		this.update(snap);
		this.host.afterRender();
		if (snap.phase !== 'paused') this.focus();
		this.scrollToCurrent(snap.wordIndex);
	}

	/** The lane: a track with you and the pace marker on it. */
	private renderLane(root: HTMLElement): void {
		const lane = root.createDiv({ cls: 'ttr-race-lane' });
		const track = lane.createDiv({ cls: 'ttr-race-track' });
		this.paceEl = track.createDiv({ cls: 'ttr-race-marker ttr-race-pace' });
		this.youEl = track.createDiv({ cls: 'ttr-race-marker ttr-race-you' });
		const labels = lane.createDiv({ cls: 'ttr-race-labels' });
		this.youLabel = labels.createSpan({ text: 'You' });
		labels.createSpan({ cls: 'ttr-race-pace-label', text: `Pace marker ${Math.round(this.host.pace())} wpm` });
	}

	private updateLane(snap: WordSnapshot): void {
		const you = snap.chunkChars > 0 ? Math.min(1, snap.progressChars / snap.chunkChars) : 0;
		const pace = paceProgress(this.host.pace(), snap.chunkSeconds, snap.chunkChars);
		this.youEl?.setCssProps({ '--ttr-race-at': `${(you * 100).toFixed(2)}%` });
		this.paceEl?.setCssProps({ '--ttr-race-at': `${(pace * 100).toFixed(2)}%` });
		if (this.youLabel) {
			const gap = you - pace;
			this.youLabel.setText(snap.phase === 'ready' ? 'You' : gap >= 0 ? 'You, ahead' : 'You, behind');
		}
	}

	/** Colour every word by how it went, and the current word letter by letter. */
	private update(snap: WordSnapshot): void {
		const match = this.host.matchOptions();
		let blocked = false;
		this.wordEls.forEach((el, i) => {
			const state = snap.states[i] ?? 'pending';
			el.toggleClass('is-correct', state === 'correct');
			el.toggleClass('is-wrong', state === 'wrong');
			const current = i === snap.wordIndex && snap.phase !== 'finished';
			el.toggleClass('is-current', current);
			const text = el.querySelector<HTMLElement>('.ttr-word-text');
			if (!text) return;
			if (current) {
				const word = snap.words[i] ?? '';
				const states = evaluateLine(word, snap.typed, match);
				blocked = Array.from(snap.typed).length > 0 && (states.slice(0, Array.from(snap.typed).length).includes('wrong') || Array.from(snap.typed).length > Array.from(word).length);
				text.empty();
				Array.from(word).forEach((ch, k) => {
					const s = states[k] ?? 'pending';
					text.createSpan({ cls: s === 'correct' ? 'ttr-correct' : s === 'wrong' ? 'ttr-wrong' : 'ttr-pending', text: ch });
				});
				// Letters typed past the end of the word are mistakes.
				Array.from(snap.typed)
					.slice(Array.from(word).length)
					.forEach((ch) => text.createSpan({ cls: 'ttr-wrong ttr-extra', text: ch }));
			} else if (text.childElementCount > 0) {
				text.setText(snap.words[i] ?? '');
			}
		});
		// In a race a mistake blocks the space, so the input says so.
		this.input?.toggleClass('is-blocked', this.variant === 'race' && blocked);
		if (this.variant === 'race') this.updateLane(snap);
		if (snap.wordIndex !== this.lastIndex) {
			this.lastIndex = snap.wordIndex;
			this.scrollToCurrent(snap.wordIndex);
		}
	}

	/** Scroll the box so the line of the current word comes first. */
	private scrollToCurrent(index: number): void {
		const box = this.boxEl;
		const el = this.wordEls[index];
		if (!box || !el) return;
		box.scrollTop = el.offsetTop - box.offsetTop;
	}
}
