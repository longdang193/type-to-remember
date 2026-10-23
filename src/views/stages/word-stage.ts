import { evaluateLine } from '../../core/match/match';
import type { PluginSettings } from '../../core/settings';
import type { WordSession, WordSnapshot } from '../../modes/words/session';
import type { TypingSession } from '../../modes/types';
import { labelWithHiddenText } from '../a11y';
import type { Stage, StageHost } from './stage';

function isWordSession(session: TypingSession | null): session is WordSession {
	return session !== null && session.style === 'words';
}

/**
 * The word box (10FastFingers style): a block of words with the current one highlighted, and one
 * input beneath it. A space commits a word, right or wrong. The box shows a few lines and scrolls so
 * the line you are on is always the first.
 */
export class WordStage implements Stage {
	readonly layoutKeys: readonly (keyof PluginSettings)[] = ['wordBoxLines'];

	private root: HTMLElement | null = null;
	private boxEl: HTMLElement | null = null;
	private wordEls: HTMLElement[] = [];
	private input: HTMLInputElement | null = null;
	private renderedKey = '';
	private renderedLines = 0;

	constructor(private readonly host: StageHost) {}

	mount(host: HTMLElement): void {
		this.root = host.createDiv({ cls: 'ttr-wordstage' });
		// This style reads in a fixed column, not the full pane.
		this.host.column()?.removeClass('ttr-fit');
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
		// A committed word empties the input; a rejected edit puts the old text back.
		if (this.input && this.input.value !== snap.typed) this.input.value = snap.typed;
		this.update(snap);
	}

	syncIfStale(): void {
		const snap = this.words()?.snapshot();
		if (snap && this.key(snap) !== this.renderedKey && snap.phase !== 'finished') this.render();
	}

	relayout(settingsChanged: boolean): boolean {
		if (settingsChanged && this.host.settings().wordBoxLines !== this.renderedLines) {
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
		const lines = this.host.settings().wordBoxLines;
		this.renderedKey = this.key(snap);
		this.renderedLines = lines;
		root.empty();
		this.wordEls = [];

		if (snap.chunk) this.host.renderChunkOrigin(root, snap.chunk);

		const box = root.createDiv({ cls: 'ttr-wordbox' });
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

	/** Colour every word by how it went, and the current word letter by letter. */
	private update(snap: WordSnapshot): void {
		const match = this.host.matchOptions();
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
		if (snap.wordIndex !== this.lastIndex) {
			this.lastIndex = snap.wordIndex;
			this.scrollToCurrent(snap.wordIndex);
		}
	}

	private lastIndex = -1;

	/** Scroll the box so the line of the current word comes first. */
	private scrollToCurrent(index: number): void {
		const box = this.boxEl;
		const el = this.wordEls[index];
		if (!box || !el) return;
		box.scrollTop = el.offsetTop - box.offsetTop;
	}
}
