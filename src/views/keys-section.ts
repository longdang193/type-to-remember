import { renderKeyboard } from './keyboard';
import type { KeysService } from '../obsidian/keys-service';

export interface KeysServices {
	keys: KeysService;
	/** Start a drill built around the weakest keys. */
	practiseKeys(): void;
}

/** The "Weak keys" card on the Overview: a keyboard heat view, the weakest keys in words, and a drill button. */
export class KeysSection {
	private token = 0;

	constructor(
		private readonly host: HTMLElement,
		private readonly services: KeysServices,
	) {}

	async render(): Promise<void> {
		const token = ++this.token;
		const ranks = await this.services.keys.ranks();
		if (token !== this.token) return;
		const host = this.host;
		host.empty();
		const card = host.createDiv({ cls: 'ttr-keys-card' });
		const head = card.createDiv({ cls: 'ttr-due-head' });
		const text = head.createDiv();
		text.createEl('h4', { text: 'Weak keys' });
		const worst = ranks.filter((r) => r.errorRate > 0).slice(0, 5);
		text.createDiv({
			cls: 'ttr-hint',
			text:
				ranks.length === 0
					? 'Your weakest keys show up here after a few sessions.'
					: worst.length === 0
						? 'No key stands out as wrong. The slowest are shaded.'
						: `Most often wrong: ${worst.map((r) => `${r.key} (${Math.round(r.errorRate * 100)}%)`).join(', ')}`,
		});
		const go = head.createEl('button', { cls: 'mod-cta', text: 'Practise weak keys' });
		go.addEventListener('click', () => this.services.practiseKeys());
		renderKeyboard(card, ranks);
	}
}
