import { monthOf } from '../core/stats/calendar';
import type { SessionSummary } from '../core/types';
import type { SessionLog } from './session-log';

/**
 * Read-side cache over the session log, for the dashboard. Months load lazily and are kept until
 * something invalidates them: this device saving a session, or an explicit refresh (which also
 * picks up sessions that arrived from another device through sync).
 */
export class SessionHistory {
	private readonly months = new Map<string, SessionSummary[]>();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly log: SessionLog) {
		log.onAppend((summary) => {
			this.months.delete(monthOf(summary.dayKey));
			this.notify();
		});
	}

	/** Every session in every month, oldest first. */
	async loadAll(): Promise<SessionSummary[]> {
		const names = await this.log.listMonths();
		const out: SessionSummary[] = [];
		for (const month of names) {
			let sessions = this.months.get(month);
			if (!sessions) {
				sessions = await this.log.loadMonth(month);
				this.months.set(month, sessions);
			}
			out.push(...sessions);
		}
		return out;
	}

	/** Forget everything cached, so the next load re-reads the files. */
	refresh(): void {
		this.months.clear();
		this.notify();
	}

	/** Called when the cache is invalidated and views should reload. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		for (const listener of this.listeners) listener();
	}
}
