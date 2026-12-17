// Drives the isolated scratch Obsidian over the Chrome DevTools Protocol.
// Usage: npm run debug -- status | type "text" [delayMs] | key <Escape|Tab|Backspace|Enter> | eval "<js>" | reload | console [ms] | viewport <width>x<height> | viewport-reset | screenshot [file] | stop
// Put `--window settings` AFTER the command to target the Settings window.
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const scratch = resolve(process.env.OBSIDIAN_DEBUG_DIR ?? join(root, 'dev', 'scratch'));
const port = Number(process.env.OBSIDIAN_DEBUG_PORT ?? 9222);
const pluginId = 'type-to-remember';
const [command, ...rest] = process.argv.slice(2);

const windowFlag = rest.indexOf('--window');
const windowName = windowFlag >= 0 ? rest[windowFlag + 1] : 'main';
const args = windowFlag >= 0 ? rest.filter((_, i) => i !== windowFlag && i !== windowFlag + 1) : rest;

if (!command) {
	console.log('Usage: debug <status|type|key|size|mouse|eval|reload|console|screenshot|stop> [args] [--window settings]');
	process.exit(1);
}

async function listTargets() {
	const res = await fetch(`http://127.0.0.1:${port}/json`);
	return res.json();
}

async function connect() {
	const pages = (await listTargets()).filter((t) => t.type === 'page');
	const page =
		windowName === 'settings'
			? pages.find((t) => /^Settings/.test(t.title))
			: pages.find((t) => t.url.startsWith('app://') && !/^Settings/.test(t.title));
	if (!page) throw new Error(`No ${windowName} window found. Is the scratch Obsidian running?`);
	const ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((r) => (ws.onopen = r));
	let id = 0;
	const events = [];
	ws.addEventListener('message', (e) => {
		const data = JSON.parse(e.data);
		if (data.method) events.push(data);
	});
	const send = (method, params = {}) =>
		new Promise((resolveMsg) => {
			const mine = ++id;
			const handler = (e) => {
				const data = JSON.parse(e.data);
				if (data.id === mine) {
					ws.removeEventListener('message', handler);
					resolveMsg(data);
				}
			};
			ws.addEventListener('message', handler);
			ws.send(JSON.stringify({ id: mine, method, params }));
		});
	await send('Runtime.enable');
	await send('Log.enable');
	return { ws, send, events };
}

async function evaluate(send, expression) {
	const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
	if (res.result?.exceptionDetails) {
		return { error: res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text };
	}
	return res.result?.result?.value;
}

function printEvents(events) {
	for (const e of events) {
		if (e.method === 'Runtime.consoleAPICalled') {
			const text = e.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
			console.log(`[console.${e.params.type}] ${text}`);
		} else if (e.method === 'Runtime.exceptionThrown') {
			console.log(`[exception] ${e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text}`);
		} else if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') {
			console.log(`[log.error] ${e.params.entry.text}`);
		}
	}
}

if (command === 'stop') {
	const pidFile = join(scratch, 'pid');
	if (existsSync(pidFile)) {
		try {
			process.kill(Number(readFileSync(pidFile, 'utf8')));
		} catch {
			// already gone
		}
	}
	for (let i = 0; i < 30; i++) {
		try {
			await fetch(`http://127.0.0.1:${port}/json`);
			await new Promise((r) => setTimeout(r, 300));
		} catch {
			console.log('Stopped; port is free.');
			process.exit(0);
		}
	}
	console.error('Port still in use. Ask before killing anything you did not start.');
	process.exit(1);
}

const { ws, send, events } = await connect();

if (command === 'status') {
	const value = await evaluate(
		send,
		`({ loaded: !!app.plugins.plugins['${pluginId}'], restrictedMode: app.plugins.isEnabled ? !app.plugins.enabledPlugins.has('${pluginId}') : null, files: app.vault.getFiles().length })`,
	);
	console.log(JSON.stringify(value));
} else if (command === 'eval') {
	console.log(JSON.stringify(await evaluate(send, args[0] ?? '')));
	await new Promise((r) => setTimeout(r, 300));
	printEvents(events);
} else if (command === 'reload') {
	const pluginDir = join(scratch, 'vault', '.obsidian', 'plugins', pluginId);
	mkdirSync(pluginDir, { recursive: true });
	for (const file of ['main.js', 'manifest.json', 'styles.css']) {
		if (existsSync(join(root, file))) copyFileSync(join(root, file), join(pluginDir, file));
	}
	events.length = 0;
	await evaluate(send, `(async () => { await app.plugins.disablePlugin('${pluginId}'); await app.plugins.enablePlugin('${pluginId}'); })()`);
	await new Promise((r) => setTimeout(r, 800));
	printEvents(events);
	console.log('Reloaded.');
} else if (command === 'console') {
	await new Promise((r) => setTimeout(r, Number(args[0] ?? 1000)));
	printEvents(events);
} else if (command === 'screenshot') {
	const file = resolve(args[0] ?? join(scratch, 'screenshot.png'));
	// Optional --clip x,y,w,h in CSS pixels (scale 1) to inspect one region closely.
	const clipAt = args.indexOf('--clip');
	const params = { format: 'png' };
	if (clipAt >= 0) {
		const [x, y, width, height] = (args[clipAt + 1] ?? '').split(',').map(Number);
		params.clip = { x, y, width, height, scale: 2 };
	}
	const res = await send('Page.captureScreenshot', params);
	writeFileSync(file, Buffer.from(res.result.data, 'base64'));
	console.log(file);
} else if (command === 'size') {
	// Resize the real window: size 1200x800 (CSS pixels). Persists after this command ends.
	const [w, h] = (args[0] ?? '').split('x').map(Number);
	console.log(JSON.stringify(await evaluate(send, `(async () => { window.resizeTo(${w}, ${h}); await new Promise((r) => setTimeout(r, 500)); return { w: window.innerWidth, h: window.innerHeight }; })()`)));
} else if (command === 'viewport') {
	const [width, height] = (args[0] ?? '').split('x').map(Number);
	console.log(JSON.stringify(await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })));
} else if (command === 'viewport-reset') {
	console.log(JSON.stringify(await send('Emulation.clearDeviceMetricsOverride')));
} else if (command === 'mouse') {
	// Move a real pointer: mouse <x> <y> (CSS pixels). Hover effects and tooltips need this, not dispatched events.
	const [x, y] = [Number(args[0]), Number(args[1])];
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
	console.log('moved');
} else if (command === 'type' || command === 'key') {
	// Real key events through the browser's input pipeline: type "text" [delayMs] | key Escape|Tab|Backspace|Enter
	const special = {
		Escape: { key: 'Escape', code: 'Escape', vk: 27 },
		Tab: { key: 'Tab', code: 'Tab', vk: 9 },
		Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
		Enter: { key: 'Enter', code: 'Enter', vk: 13 },
		ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
		ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
		ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
		ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
		Home: { key: 'Home', code: 'Home', vk: 36 },
		End: { key: 'End', code: 'End', vk: 35 },
	};
	const press = async (info) => {
		await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: info.key, code: info.code, windowsVirtualKeyCode: info.vk });
		await send('Input.dispatchKeyEvent', { type: 'keyUp', key: info.key, code: info.code, windowsVirtualKeyCode: info.vk });
	};
	if (command === 'key') {
		const info = special[args[0] ?? ''];
		if (!info) throw new Error(`Unknown key: ${args[0]}`);
		await press(info);
	} else {
		const delay = Number(args[1] ?? 0);
		for (const ch of Array.from(args[0] ?? '')) {
			await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch, key: ch });
			await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
			if (delay > 0) await new Promise((r) => setTimeout(r, delay));
		}
	}
	console.log('typed');
} else {
	console.error(`Unknown command: ${command}`);
	ws.close();
	process.exit(1);
}
ws.close();
