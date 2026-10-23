// Builds a large throwaway vault in dev/synthetic for performance checks. Never touches a real vault.
// Usage: node scripts/vault-synthetic.mjs [notes=5000]
// Layout: 50 top folders x 10 subfolders; most notes opted in by property, some by tag, some not at
// all (to prove they are left out), and some too short to practise. Deterministic.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const vault = join(root, 'dev', 'synthetic');
const total = Number(process.argv[2] ?? 5000);

rmSync(vault, { recursive: true, force: true });
mkdirSync(join(vault, '.obsidian', 'plugins', 'type-to-remember'), { recursive: true });
writeFileSync(join(vault, '.obsidian', 'community-plugins.json'), JSON.stringify(['type-to-remember']));
writeFileSync(join(vault, '.obsidian', 'app.json'), JSON.stringify({ alwaysUpdateLinks: true }));

let seed = 12345;
const rand = () => {
	seed = (seed * 1664525 + 1013904223) % 4294967296;
	return seed / 4294967296;
};
const vocab = ('packet router switch protocol handshake window congestion latency bandwidth kernel process thread memory cache buffer '
	+ 'sector journal mount inode signal pipe socket stream token session cookie header payload checksum frame segment datagram address '
	+ 'domain resolver lease subnet gateway tunnel cipher secret hash nonce vector matrix tensor gradient epoch batch layer weight bias '
	+ 'verb noun tense mood article plural gender accent idiom phrase clause syllable vowel').split(' ');
const sentence = () => {
	const n = 8 + Math.floor(rand() * 10);
	const words = Array.from({ length: n }, () => vocab[Math.floor(rand() * vocab.length)]);
	return `${words[0][0].toUpperCase()}${words[0].slice(1)} ${words.slice(1).join(' ')}.`;
};
const paragraph = (sentences) => Array.from({ length: sentences }, sentence).join(' ');

let made = 0;
let optedIn = 0;
let notOpted = 0;
let tooShort = 0;
for (let a = 0; a < 50 && made < total; a++) {
	for (let b = 0; b < 10 && made < total; b++) {
		const dir = join(vault, `Area ${String(a + 1).padStart(2, '0')}`, `Topic ${b + 1}`);
		mkdirSync(dir, { recursive: true });
		for (let n = 0; n < 10 && made < total; n++, made++) {
			const kind = made % 25 === 0 ? 'plain' : made % 40 === 0 ? 'short' : made % 7 === 0 ? 'tag' : 'prop';
			const front = kind === 'prop' || kind === 'short' ? '---\ntype-to-remember: true\n---\n' : kind === 'plain' ? '---\ntitle: plain\n---\n' : '---\ntags:\n  - remember\n---\n';
			let body;
			if (kind === 'short') {
				body = '# Short\n\nOnly a few words here.\n';
				tooShort++;
			} else {
				const sections = 3 + Math.floor(rand() * 4);
				body = `# Note ${made + 1}\n\n${paragraph(2)}\n\n`;
				for (let s = 0; s < sections; s++) {
					body += `## Section ${s + 1}\n\n${paragraph(3 + Math.floor(rand() * 3))}\n\n`;
					if (s % 2 === 0) body += `### Detail ${s + 1}\n\n${paragraph(2)}\n\n`;
				}
			}
			if (kind === 'plain') notOpted++;
			else optedIn++;
			writeFileSync(join(dir, `Note ${String(n + 1).padStart(2, '0')}.md`), front + body);
		}
	}
}
console.log(`Synthetic vault: ${made} notes (${optedIn} opted in, ${notOpted} not opted in, ${tooShort} too short) at ${vault}`);
