const pad = (n: number, width = 2): string => String(Math.abs(n)).padStart(width, '0');

/** Local time of day shifted by the offset, as a Date whose UTC getters read the local wall clock. */
function wallClock(at: Date, offsetMinutes: number): Date {
	return new Date(at.getTime() + offsetMinutes * 60_000);
}

/** ISO 8601 timestamp in local time with offset, e.g. 2026-10-22T18:30:00+01:00. offsetMinutes is east of UTC. */
export function toLocalIso(at: Date, offsetMinutes: number): string {
	const w = wallClock(at, offsetMinutes);
	const sign = offsetMinutes < 0 ? '-' : '+';
	const hh = pad(Math.trunc(Math.abs(offsetMinutes) / 60));
	const mm = pad(Math.abs(offsetMinutes) % 60);
	return (
		`${pad(w.getUTCFullYear(), 4)}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
		`T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}${sign}${hh}:${mm}`
	);
}

/** Local date (YYYY-MM-DD) after moving the day boundary to dayStartsAtMinutes after midnight. */
export function dayKey(at: Date, dayStartsAtMinutes: number, offsetMinutes: number): string {
	const w = wallClock(new Date(at.getTime() - dayStartsAtMinutes * 60_000), offsetMinutes);
	return `${pad(w.getUTCFullYear(), 4)}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}
