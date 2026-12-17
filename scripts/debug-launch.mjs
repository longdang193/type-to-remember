// Starts a SECOND, isolated Obsidian on a scratch copy of the template vault.
// Usage: npm run debug:launch [-- --release]
//   default   : build into the scratch vault from the current dev build
//   --release : use only the root main.js, manifest.json and styles.css
// Never touches the user's everyday Obsidian profile or real vaults.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync, existsSync, rmSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform, homedir } from 'node:os';
import { createHash } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const scratch = resolve(process.env.OBSIDIAN_DEBUG_DIR ?? join(root, 'dev', 'scratch'));
const synthetic = process.argv.includes('--synthetic');
const template = join(root, 'dev', synthetic ? 'synthetic' : 'testvault');
const vault = join(scratch, 'vault');
const profile = join(scratch, 'profile');
const port = Number(process.env.OBSIDIAN_DEBUG_PORT ?? 9222);

function obsidianBinary() {
	if (process.env.OBSIDIAN_BIN) return process.env.OBSIDIAN_BIN;
	switch (platform()) {
		case 'darwin':
			return '/Applications/Obsidian.app/Contents/MacOS/Obsidian';
		case 'win32':
			{
				const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
				const installed = [
					join(localAppData, 'Programs', 'Obsidian', 'Obsidian.exe'),
					join(localAppData, 'Obsidian', 'Obsidian.exe'),
				].find(existsSync);
				return installed ?? 'Obsidian.exe';
			}
		default:
			return 'obsidian';
	}
}

if (!existsSync(template)) {
	execFileSync('node', [join(root, 'scripts', synthetic ? 'vault-synthetic.mjs' : 'vault-create.mjs')], { stdio: 'inherit' });
}
for (const file of ['main.js', 'manifest.json']) {
	if (!existsSync(join(root, file))) {
		console.error(`Missing ${file}. Run npm run build first.`);
		process.exit(1);
	}
}

rmSync(scratch, { recursive: true, force: true });
cpSync(template, vault, { recursive: true });
const pluginDir = join(vault, '.obsidian', 'plugins', 'type-to-remember');
mkdirSync(pluginDir, { recursive: true });
for (const file of ['main.js', 'manifest.json', 'styles.css']) {
	if (existsSync(join(root, file))) copyFileSync(join(root, file), join(pluginDir, file));
}

// Pre-register the scratch vault in the scratch profile only.
mkdirSync(profile, { recursive: true });
const id = createHash('md5').update(vault).digest('hex').slice(0, 16);
writeFileSync(
	join(profile, 'obsidian.json'),
	JSON.stringify({ vaults: { [id]: { path: vault, ts: Date.now(), open: true } } }),
);

const child = spawn(
	obsidianBinary(),
	[
		`--remote-debugging-port=${port}`,
		'--remote-allow-origins=*',
		`--user-data-dir=${profile}`,
		'--disable-background-timer-throttling',
		'--disable-renderer-backgrounding',
		'--disable-backgrounding-occluded-windows',
	],
	{ detached: true, stdio: 'ignore' },
);
child.unref();
writeFileSync(join(scratch, 'pid'), String(child.pid));

// Wait for the debugging port, then accept the trust prompt (scratch vault only).
async function targets() {
	try {
		const res = await fetch(`http://127.0.0.1:${port}/json`);
		return await res.json();
	} catch {
		return [];
	}
}
let page;
for (let i = 0; i < 60 && !page; i++) {
	await new Promise((r) => setTimeout(r, 500));
	page = (await targets()).find((t) => t.type === 'page' && t.url.startsWith('app://'));
}
if (!page) {
	console.error('Obsidian did not expose a page on the debugging port.');
	process.exit(1);
}
console.log(`Scratch Obsidian running (pid ${child.pid}), vault: ${vault}`);

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let msgId = 0;
const send = (method, params) =>
	new Promise((resolveMsg) => {
		const mine = ++msgId;
		const handler = (event) => {
			const data = JSON.parse(event.data);
			if (data.id === mine) {
				ws.removeEventListener('message', handler);
				resolveMsg(data);
			}
		};
		ws.addEventListener('message', handler);
		ws.send(JSON.stringify({ id: mine, method, params }));
	});
const expression = `(() => {
	const btn = [...document.querySelectorAll('button')].find((b) => /trust author and enable plugins/i.test(b.textContent));
	if (btn) { btn.click(); return 'trusted'; }
	return 'no prompt';
})()`;
for (let i = 0; i < 20; i++) {
	await new Promise((r) => setTimeout(r, 750));
	const res = await send('Runtime.evaluate', { expression, returnByValue: true });
	if (res.result?.result?.value === 'trusted') {
		console.log('Trust prompt accepted.');
		break;
	}
}
ws.close();
