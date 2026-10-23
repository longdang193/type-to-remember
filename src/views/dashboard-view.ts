import { ItemView } from 'obsidian';
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian';
import { HEATMAP_METRICS, dailyTotals, minutesBetween, sessionsOnDay } from '../core/stats/aggregate';
import type { DayTotals, HeatmapMetric } from '../core/stats/aggregate';
import { startOfWeek } from '../core/stats/calendar';
import { dayKey } from '../core/stats/day';
import { describeDay, formatMinutes, metricLabel } from '../core/stats/format';
import { buildHeatmap } from '../core/stats/heatmap';
import { currentStreak, longestStreak } from '../core/stats/streak';
import { HEATMAP_RANGES, dayStartMinutes } from '../core/settings';
import type { PluginSettings } from '../core/settings';
import { identityResolver } from '../core/stats/aliases';
import type { PathResolver } from '../core/stats/aliases';
import type { SessionSummary } from '../core/types';
import type { SessionHistory } from '../storage/session-history';
import type { SettingsStore } from '../storage/settings-store';
import { labelBy } from './a11y';
import { renderDayPanel } from './day-panel';
import { renderHeaderStrip } from './header-strip';
import { DueSection } from './due-section';
import { QueueCard } from './queue-card';
import type { DueServices } from './due-section';
import { HeatmapGrid } from './heatmap';
import { KeysSection } from './keys-section';
import type { KeysServices } from './keys-section';
import { PractiseSection } from './practise-section';
import { QueueSection } from './queue-section';
import { RandomSection } from './random-section';
import type { RandomServices } from './random-section';
import type { QueueServices } from './queue-section';
import type { PractiseServices } from './practise-section';
import { Tooltip } from './tooltip';

export const DASHBOARD_VIEW_TYPE = 'type-to-remember-dashboard';

export type HomeSection = 'overview' | 'practise' | 'queue' | 'random';
const SECTIONS: { value: HomeSection; label: string }[] = [
	{ value: 'overview', label: 'Overview' },
	{ value: 'practise', label: 'Practise' },
	{ value: 'queue', label: 'Queue' },
	{ value: 'random', label: 'Random' },
];

export interface DashboardServices {
	history: SessionHistory;
	settings: SettingsStore;
	now(): number;
	tzOffsetMinutes(at: Date): number;
	/** Open a note by path; false if it no longer exists. */
	openNote(path: string): boolean;
	noteExists(path: string): boolean;
	/** Renames the plugin has seen, for history written under old note paths. */
	aliases: { resolver(): Promise<PathResolver>; refresh(): void; onChange(listener: () => void): () => void };
	/** What the Practise section needs. */
	practise: PractiseServices;
	queue: QueueServices;
	random: RandomServices;
	due: DueServices;
	keys: KeysServices;
}

/**
 * The home page. "Overview" shows streaks, this week's minutes, the calendar and a per-day session
 * list; "Practise" is where you choose notes and headings to practise.
 */
export class DashboardView extends ItemView {
	private token = 0;
	private sessions: SessionSummary[] = [];
	private totals = new Map<string, DayTotals>();
	private selectedDay: string | null = null;
	private resolve: PathResolver = identityResolver;

	private headerHost: HTMLElement | null = null;
	private controlsHost: HTMLElement | null = null;
	private heatHost: HTMLElement | null = null;
	private dayHost: HTMLElement | null = null;
	private dueHost: HTMLElement | null = null;
	private keysHost: HTMLElement | null = null;
	private keysSection: KeysSection | null = null;
	private dueSection: DueSection | null = null;
	private queueCard: QueueCard | null = null;
	private grid: HeatmapGrid | null = null;
	private tooltip: Tooltip | null = null;
	private section: HomeSection = 'overview';
	private column: HTMLElement | null = null;
	private tabsEl: HTMLElement | null = null;
	private overviewEl: HTMLElement | null = null;
	private practiseEl: HTMLElement | null = null;
	private practiseSection: PractiseSection | null = null;
	private queueEl: HTMLElement | null = null;
	private queueSection: QueueSection | null = null;
	private randomEl: HTMLElement | null = null;
	private randomSection: RandomSection | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly services: DashboardServices,
	) {
		super(leaf);
	}

	getViewType(): string {
		return DASHBOARD_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Type to remember';
	}

	getState(): Record<string, unknown> {
		return { section: this.section };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const wanted = (state as { section?: unknown } | null)?.section;
		if (wanted === 'overview' || wanted === 'practise' || wanted === 'queue' || wanted === 'random') this.showSection(wanted);
		await super.setState(state, result);
	}

	getIcon(): string {
		return 'calendar-days';
	}

	onOpen(): Promise<void> {
		this.contentEl.addClass('ttr-dashboard', 'ttr-ui');
		const column = this.contentEl.createDiv({ cls: 'ttr-dash-column' });
		this.column = column;
		this.tabsEl = column.createDiv({ cls: 'ttr-dash-tabs', attr: { role: 'group' } });
		this.tabsEl.createSpan({ cls: 'ttr-sr-only', text: 'Section', attr: { id: 'ttr-home-sections' } });
		this.tabsEl.setAttribute('aria-labelledby', 'ttr-home-sections');
		const overview = column.createDiv({ cls: 'ttr-dash-overview' });
		this.overviewEl = overview;
		this.practiseEl = column.createDiv({ cls: 'ttr-dash-practise ttr-hidden' });
		this.queueEl = column.createDiv({ cls: 'ttr-dash-queue ttr-hidden' });
		this.randomEl = column.createDiv({ cls: 'ttr-dash-random ttr-hidden' });
		// The calendar leads: streaks, the heatmap and the chosen day, then what is due, the queue and weak keys.
		this.headerHost = overview.createDiv({ cls: 'ttr-dash-header' });
		this.controlsHost = overview.createDiv({ cls: 'ttr-dash-controls' });
		this.heatHost = overview.createDiv({ cls: 'ttr-dash-heat' });
		this.dayHost = overview.createDiv({ cls: 'ttr-dash-day' });
		this.dueHost = overview.createDiv({ cls: 'ttr-dash-due' });
		this.dueSection = new DueSection(this.dueHost, this.services.due);
		void this.dueSection.render();
		this.queueCard = new QueueCard(overview.createDiv({ cls: 'ttr-dash-queuecard' }), {
			queue: this.services.queue.queue,
			practiseNext: () => {
				const next = this.services.queue.queue.next();
				if (next) this.services.queue.practise(next.path);
			},
			openQueue: () => this.showSection('queue'),
		});
		this.queueCard.refresh();
		this.keysHost = overview.createDiv({ cls: 'ttr-dash-keys' });
		this.keysSection = new KeysSection(this.keysHost, this.services.keys);
		void this.keysSection.render();
		this.tooltip = new Tooltip(this.contentEl);
		this.grid = new HeatmapGrid(this.heatHost);
		this.register(() => this.tooltip?.destroy());
		this.register(() => this.practiseSection?.destroy());
		this.register(() => this.queueSection?.destroy());
		this.register(() => this.dueSection?.destroy());
		this.register(() => this.queueCard?.destroy());
		this.register(() => this.randomSection?.destroy());
		this.renderTabs();

		this.addAction('refresh-cw', 'Refresh', () => {
			this.services.aliases.refresh();
			this.services.history.refresh();
		});
		this.register(this.services.history.onChange(() => void this.render()));
		this.register(this.services.history.onChange(() => void this.keysSection?.render()));
		this.register(this.services.aliases.onChange(() => void this.render()));
		this.register(this.services.settings.subscribe(() => void this.render()));
		// Sessions from another device arrive through sync, so reload when this tab comes to the front.
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf === this.leaf) this.services.history.refresh();
			}),
		);

		this.headerHost.createDiv({ cls: 'ttr-hint', text: 'Loading…' });
		void this.render();
		return Promise.resolve();
	}

	/** Switch between the home page's sections. */
	private showSection(section: HomeSection): void {
		this.section = section;
		this.renderTabs();
		this.overviewEl?.toggleClass('ttr-hidden', section !== 'overview');
		if (section === 'overview') this.queueCard?.refresh();
		this.practiseEl?.toggleClass('ttr-hidden', section !== 'practise');
		this.queueEl?.toggleClass('ttr-hidden', section !== 'queue');
		this.randomEl?.toggleClass('ttr-hidden', section !== 'random');
		if (section === 'random' && this.randomEl) {
			this.randomSection ??= new RandomSection(this.randomEl, this.services.random);
			this.randomSection.show();
		}
		if (section === 'queue' && this.queueEl) {
			this.queueSection ??= new QueueSection(this.queueEl, this.services.queue);
			this.queueSection.show();
		}
		if (section === 'practise' && this.practiseEl) {
			this.practiseSection ??= new PractiseSection(this.practiseEl, this.services.practise);
			this.practiseSection.show();
		}
	}

	private renderTabs(): void {
		const host = this.tabsEl;
		if (!host) return;
		for (const el of Array.from(host.querySelectorAll('button'))) el.remove();
		for (const { value, label } of SECTIONS) {
			const button = host.createEl('button', {
				cls: this.section === value ? 'ttr-tab is-active' : 'ttr-tab',
				text: label,
				attr: { 'aria-pressed': String(this.section === value) },
			});
			button.addEventListener('click', () => this.showSection(value));
		}
	}

	private today(settings: PluginSettings): string {
		const now = new Date(this.services.now());
		return dayKey(now, dayStartMinutes(settings), this.services.tzOffsetMinutes(now));
	}

	private async render(): Promise<void> {
		const token = ++this.token;
		const [sessions, resolve] = await Promise.all([this.services.history.loadAll(), this.services.aliases.resolver()]);
		if (token !== this.token) return;
		this.sessions = sessions;
		this.resolve = resolve;
		this.totals = dailyTotals(sessions, resolve);

		const settings = this.services.settings.get();
		const { headerHost, controlsHost, heatHost, dayHost, grid, tooltip } = this;
		if (!headerHost || !controlsHost || !heatHost || !dayHost || !grid || !tooltip) return;

		if (sessions.length === 0) {
			this.renderEmpty();
			return;
		}

		const today = this.today(settings);
		const practised = new Set(this.totals.keys());
		const current = currentStreak(practised, today, settings.streakFreeze);
		const weekStart = startOfWeek(today, settings.weekStartsOn);
		renderHeaderStrip(
			headerHost,
			{
				currentStreak: current.length,
				longestStreak: longestStreak(practised, settings.streakFreeze),
				forgivenDays: current.forgiven.length,
				minutesThisWeek: minutesBetween(this.totals, weekStart, today),
				practisedToday: practised.has(today),
			},
			formatMinutes(minutesBetween(this.totals, weekStart, today)),
		);

		this.renderControls(controlsHost, settings);
		const map = buildHeatmap({
			todayKey: today,
			months: settings.heatmapRangeMonths,
			weekStart: settings.weekStartsOn,
			totals: this.totals,
			metric: settings.heatmapMetric,
		});
		grid.render(map, {
			weekStart: settings.weekStartsOn,
			describe: (key) => describeDay(key, this.totals.get(key), settings.heatmapMetric),
			onSelect: (key) => this.selectDay(key),
			tooltip,
		});
		if (practised.size === 0) {
			heatHost.createDiv({
				cls: 'ttr-hint',
				text: `None of your sessions count yet. A session needs at least ${settings.minAccuracyPercent}% accuracy and ${settings.minSessionSeconds} seconds of typing.`,
			});
		}
		grid.setSelected(this.selectedDay);
		this.selectDay(this.selectedDay);
	}

	private selectDay(key: string | null): void {
		this.selectedDay = key;
		if (!this.dayHost) return;
		renderDayPanel(this.dayHost, key, key ? sessionsOnDay(this.sessions, key) : [], {
			openNote: (path) => this.services.openNote(path),
			noteExists: (path) => this.services.noteExists(path),
			resolve: this.resolve,
		});
	}

	private renderEmpty(): void {
		this.headerHost?.empty();
		this.controlsHost?.empty();
		this.heatHost?.empty();
		this.dayHost?.empty();
		const box = this.headerHost?.createDiv({ cls: 'ttr-message' });
		box?.createEl('h3', { text: 'No practice yet' });
		box?.createEl('p', {
			text: 'Open a note and use its three-dot menu or the command palette to start your first session. Your streak and calendar will appear here.',
		});
	}

	private renderControls(host: HTMLElement, settings: PluginSettings): void {
		host.empty();
		const row = (label: string, chips: { text: string; active: boolean; onClick: () => void }[]): void => {
			const line = host.createDiv({ cls: 'ttr-chip-row' });
			const name = line.createSpan({ cls: 'ttr-chip-label', text: label });
			const group = line.createDiv({ cls: 'ttr-chips', attr: { role: 'group' } });
			labelBy(group, name);
			for (const chip of chips) {
				const button = group.createEl('button', {
					cls: chip.active ? 'ttr-chip is-active' : 'ttr-chip',
					text: chip.text,
					attr: { 'aria-pressed': String(chip.active) },
				});
				button.addEventListener('click', chip.onClick);
			}
		};
		row(
			'Show',
			HEATMAP_METRICS.map((metric: HeatmapMetric) => ({
				text: metricLabel(metric),
				active: settings.heatmapMetric === metric,
				onClick: () => void this.save({ heatmapMetric: metric }),
			})),
		);
		row(
			'Range',
			HEATMAP_RANGES.map((months) => ({
				text: `${months} months`,
				active: settings.heatmapRangeMonths === months,
				onClick: () => void this.save({ heatmapRangeMonths: months }),
			})),
		);
		if (settings.heatmapMetric === 'quality') {
			host.createDiv({ cls: 'ttr-hint', text: 'Quality is minutes multiplied by accuracy.' });
		}
	}

	private async save(patch: Partial<PluginSettings>): Promise<void> {
		try {
			await this.services.settings.update(patch);
		} catch (error) {
			console.error('[type-to-remember] could not save settings', error);
		}
	}
}
