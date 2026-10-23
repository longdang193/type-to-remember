import type { KeyRank } from '../core/keys/aggregate';
import { keyHeat } from '../core/keys/aggregate';

const ROWS = ['1234567890-=', 'qwertyuiop[]', "asdfghjkl;'", 'zxcvbnm,./'];
/** How far each row is shifted, in key widths, as on a real keyboard. */
const OFFSETS = [0, 0.5, 0.75, 1.25];

/** What a key's tooltip says: how often it was wrong and how fast it came. */
function describe(rank: KeyRank | undefined, key: string): string {
	if (!rank) return `${key}: no data yet`;
	const parts = [`${Math.round(rank.errorRate * 100)}% wrong`, `${rank.strokes} strokes`];
	if (rank.avgMs > 0) parts.push(`${rank.avgMs} ms`);
	return `${key}: ${parts.join(', ')}`;
}

/** A QWERTY keyboard with each key tinted by how weak it is: the weakest are the strongest colour. */
export function renderKeyboard(host: HTMLElement, ranks: readonly KeyRank[]): void {
	const heat = keyHeat(ranks);
	const byKey = new Map(ranks.map((r) => [r.key, r]));
	const board = host.createDiv({ cls: 'ttr-keyboard', attr: { 'aria-hidden': 'true' } });
	ROWS.forEach((row, i) => {
		const line = board.createDiv({ cls: 'ttr-keyboard-row' });
		line.setCssProps({ '--ttr-key-offset': String(OFFSETS[i] ?? 0) });
		for (const key of Array.from(row)) {
			const el = line.createDiv({ cls: 'ttr-key', text: key, attr: { title: describe(byKey.get(key), key) } });
			el.setCssProps({ '--ttr-key-heat': String(heat.get(key) ?? 0) });
			if (!byKey.has(key)) el.addClass('is-unknown');
		}
	});
}
