// Writes a deterministic session history into the SCRATCH vault and an expected.json to compare against.
// Usage: node scripts/seed-sessions.mjs <expected.json> [--heavy]
// Never touches a real vault: it only writes under dev/scratch/vault.
// The expected values are computed here with plain loops, independently of the plugin's own code.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sessionsDir = join(root, 'dev', 'scratch', 'vault', '.obsidian', 'plugins', 'type-to-remember', 'sessions');
const expectedPath = resolve(process.argv[2] ?? join(root, 'dev', 'expected.json'));
const heavy = process.argv.includes('--heavy');

const pad = (n, w = 2) => String(n).padStart(w, '0');
const keyOf = (d) => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dayNum = (key) => Math.round(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 86400000);
const fromNum = (n) => keyOf(new Date(n * 86400000));

// Today in local time, with the 04:00 day start (the app's default).
const now = new Date();
const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000 - 4 * 3600000);
const today = keyOf(local);
const back = (n) => fromNum(dayNum(today) - n);
const offsetMin = -now.getTimezoneOffset();
const offsetText = `${offsetMin < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offsetMin) / 60))}:${pad(Math.abs(offsetMin) % 60)}`;

// ---- which days are practised ------------------------------------------------------------------
const offsets = new Set();
for (let n = 1; n <= 5; n++) offsets.add(n); // T-1..T-5: current streak (today not practised yet)
for (let n = 7; n <= 9; n++) offsets.add(n); // T-6 missed (forgiven by the freeze), T-7..T-9 practised
for (let n = 61; n <= 100; n++) offsets.add(n); // a historic run of 40 days
for (const n of [20, 21, 22, 25, 30, 33, 48, 52, 140, 150, 170, 200, 230, 260, 290, 320, 340]) offsets.add(n);
const practisedDays = new Set([...offsets].map(back));
for (const key of ['2025-12-31', '2026-01-01', '2026-02-28', '2026-03-01', '2026-09-30', '2026-10-01', '2025-10-23', '2025-10-22', '2025-08-15']) {
	if (dayNum(key) < dayNum(today)) practisedDays.add(key);
}
const onlyNonQualifying = back(12); // a day with sessions that do not count
practisedDays.delete(onlyNonQualifying);

// ---- build sessions ----------------------------------------------------------------------------
const sessions = []; // { file: 'devA'|'devB', session }
let counter = 0;
function chunk(note, words, acc, errors) {
	return { chunkId: `${note}:${words}`, notePath: note, contentHash: `h${words}`, wordsTyped: words, accuracy: acc, errors, recallScore: null };
}
function makeSession(dayKey, index, minutes, accuracy, qualifies, extraNote) {
	const chunks = [chunk('Notes/Networking.md', Math.round(minutes * 20), accuracy, 2)];
	if (extraNote) chunks.push(chunk(extraNote, Math.round(minutes * 10), accuracy, 1));
	const startedAt = `${dayKey}T${pad(9 + index)}:00:00${offsetText}`;
	return {
		sessionId: `seed-${++counter}`,
		startedAt,
		endedAt: `${dayKey}T${pad(9 + index)}:${pad(Math.min(59, Math.round(minutes)))}:00${offsetText}`,
		dayKey,
		mode: 'line',
		level: 1,
		preset: index === 0 ? 'none' : 'time-60',
		activeSeconds: Math.round(minutes * 60),
		chunks,
		netWpm: 30 + (counter % 30),
		rawWpm: 33 + (counter % 30),
		wpmKind: 'live',
		accuracy,
		qualifies,
		source: 'note',
	};
}

const sortedDays = [...practisedDays].sort();
sortedDays.forEach((dayKey, i) => {
	const sessionsToday = i % 3 === 0 ? 2 : 1;
	for (let s = 0; s < sessionsToday; s++) {
		const minutes = 3 + ((i * 7 + s * 5) % 40);
		const accuracy = 0.8 + ((i * 13 + s * 3) % 19) / 100;
		const extra = i % 2 === 1 ? 'Notes/Deleted.md' : null;
		sessions.push({ file: s === 0 ? 'devA' : 'devB', session: makeSession(dayKey, s, minutes, accuracy, true, extra) });
	}
});
// Non-qualifying extras: on a practised day, and alone on a day with nothing else.
sessions.push({ file: 'devA', session: makeSession(back(3), 3, 1, 0.5, false, null) });
sessions.push({ file: 'devA', session: makeSession(onlyNonQualifying, 0, 2, 0.4, false, null) });
// The same session present in both device files (sync merge): must count once.
const dup = makeSession(back(2), 5, 4, 0.9, true, null);
sessions.push({ file: 'devA', session: dup });
sessions.push({ file: 'devB', session: dup });

if (heavy) {
	// ~3 years, several sessions a day, for a timing check.
	for (let n = 400; n < 1500; n++) {
		const dayKey = back(n);
		if (n % 5 === 4) continue;
		for (let s = 0; s < 3; s++) sessions.push({ file: s === 2 ? 'devB' : 'devA', session: makeSession(dayKey, s, 5 + ((n + s) % 30), 0.85, true, null) });
	}
}

// ---- write files -------------------------------------------------------------------------------
rmSync(sessionsDir, { recursive: true, force: true });
mkdirSync(sessionsDir, { recursive: true });
const groups = new Map();
for (const { file, session } of sessions) {
	const name = `${session.dayKey.slice(0, 7)}.${file}.json`;
	if (!groups.has(name)) groups.set(name, []);
	groups.get(name).push(session);
}
for (const [name, list] of groups) writeFileSync(join(sessionsDir, name), JSON.stringify({ schemaVersion: 1, sessions: list }));

// ---- independent expectations ------------------------------------------------------------------
const seen = new Set();
const days = {};
for (const { session } of sessions) {
	if (seen.has(session.sessionId)) continue;
	seen.add(session.sessionId);
	if (!session.qualifies) continue;
	const d = (days[session.dayKey] ??= { minutes: 0, words: 0, chunks: 0, quality: 0, sessions: 0 });
	d.minutes += session.activeSeconds / 60;
	d.words += session.chunks.reduce((a, c) => a + c.wordsTyped, 0);
	d.chunks += session.chunks.length;
	d.quality += (session.activeSeconds / 60) * session.accuracy;
	d.sessions += 1;
}
const qualifying = new Set(Object.keys(days));
function streakFrom(startKey, freeze) {
	let n = 0;
	let key = startKey;
	let lastForgiven = null;
	for (let guard = 0; guard < 5000; guard++) {
		if (qualifying.has(key)) {
			n++;
			key = fromNum(dayNum(key) - 1);
			continue;
		}
		const prev = fromNum(dayNum(key) - 1);
		const spaced = lastForgiven === null || dayNum(lastForgiven) - dayNum(key) >= 7;
		if (freeze && qualifying.has(prev) && spaced) {
			lastForgiven = key;
			key = prev;
			continue;
		}
		break;
	}
	return n;
}
const start = qualifying.has(today) ? today : back(1);
let longestFreeze = 0;
let longestNoFreeze = 0;
for (const day of qualifying) {
	longestFreeze = Math.max(longestFreeze, streakFrom(day, true));
	longestNoFreeze = Math.max(longestNoFreeze, streakFrom(day, false));
}
const dow = (key) => (new Date(dayNum(key) * 86400000).getUTCDay() + 6) % 7; // Monday = 0
const weekStart = fromNum(dayNum(today) - dow(today));
let weekMinutes = 0;
for (const [key, d] of Object.entries(days)) if (key >= weekStart && key <= today) weekMinutes += d.minutes;

writeFileSync(
	expectedPath,
	JSON.stringify(
		{
			today,
			weekStart,
			weekMinutes,
			days,
			currentWithFreeze: streakFrom(start, true),
			currentNoFreeze: streakFrom(start, false),
			longestFreeze,
			longestNoFreeze,
			onlyNonQualifying,
			sessionCount: seen.size,
		},
		null,
		1,
	),
);
console.log(`Seeded ${seen.size} sessions in ${groups.size} files; today ${today}; qualifying days ${qualifying.size}.`);
console.log(`Expected: current ${streakFrom(start, true)} (freeze) / ${streakFrom(start, false)} (no freeze); longest ${longestFreeze} / ${longestNoFreeze}.`);
