import { addDays } from '../core/stats/calendar';
import type { WeekStart } from '../core/stats/calendar';
import { monthName } from '../core/stats/format';
import type { Heatmap } from '../core/stats/heatmap';
import { labelWithHiddenText } from './a11y';
import type { Tooltip } from './tooltip';

const WEEKDAY_LABELS_FROM_MONDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_LABELS_FROM_SUNDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Only alternate days are labelled, so the labels stay legible at this size. */
const LABELLED_WEEKDAYS = new Set(['Mon', 'Wed', 'Fri']);
const LEGEND_LEVELS = [0, 1, 2, 3, 4] as const;

export interface HeatmapContext {
	weekStart: WeekStart;
	/** Tooltip and accessible text for a day. */
	describe(dayKey: string): string[];
	onSelect(dayKey: string | null): void;
	tooltip: Tooltip;
}

/**
 * GitHub-style calendar grid. Days are buttons with one tab stop (arrow keys move between days),
 * each labelled in full, so the information never depends on colour alone.
 */
export class HeatmapGrid {
	private selected: string | null = null;
	private focusDay: string | null = null;
	private readonly buttons = new Map<string, HTMLButtonElement>();
	private map: Heatmap | null = null;

	constructor(private readonly host: HTMLElement) {}

	render(map: Heatmap, ctx: HeatmapContext): void {
		this.map = map;
		this.buttons.clear();
		this.host.empty();
		const weeks = map.weeks.length;
		const wrap = this.host.createDiv({ cls: 'ttr-heat' });
		const scroller = wrap.createDiv({ cls: 'ttr-heat-scroll' });
		const inner = scroller.createDiv({ cls: 'ttr-heat-inner' });

		const names = ctx.weekStart === 'monday' ? WEEKDAY_LABELS_FROM_MONDAY : WEEKDAY_LABELS_FROM_SUNDAY;
		const labels = inner.createDiv({ cls: 'ttr-heat-weekdays', attr: { 'aria-hidden': 'true' } });
		names.forEach((name) => labels.createSpan({ cls: 'ttr-heat-weekday', text: LABELLED_WEEKDAYS.has(name) ? name : '' }));

		const main = inner.createDiv({ cls: 'ttr-heat-main' });
		const months = main.createDiv({ cls: 'ttr-heat-months', attr: { 'aria-hidden': 'true' } });
		months.setCssProps({ '--ttr-weeks': String(weeks) });
		for (const label of map.monthLabels) {
			const span = months.createSpan({ cls: 'ttr-heat-month', text: monthName(label.month) });
			span.setCssProps({ '--ttr-col': String(label.week + 1) });
		}

		const grid = main.createDiv({ cls: 'ttr-heat-grid', attr: { role: 'group' } });
		labelWithHiddenText(grid, 'Practice calendar');
		grid.setCssProps({ '--ttr-weeks': String(weeks) });
		if (this.focusDay === null || this.focusDay < map.from || this.focusDay > map.to) {
			this.focusDay = this.selected && this.selected >= map.from && this.selected <= map.to ? this.selected : map.to;
		}
		for (const week of map.weeks) {
			for (const cell of week) {
				if (!cell.inRange) {
					grid.createDiv({ cls: 'ttr-day ttr-day-pad' });
					continue;
				}
				const lines = ctx.describe(cell.dayKey);
				const button = grid.createEl('button', {
					cls: `ttr-day ttr-level-${cell.level}${cell.isToday ? ' is-today' : ''}`,
					attr: {
						'data-day': cell.dayKey,
						'aria-label': lines.join('. '),
						'aria-pressed': String(this.selected === cell.dayKey),
						tabindex: cell.dayKey === this.focusDay ? '0' : '-1',
					},
				});
				if (this.selected === cell.dayKey) button.addClass('is-selected');
				this.buttons.set(cell.dayKey, button);
			}
		}

		const dayOf = (target: EventTarget | null): HTMLButtonElement | null =>
			target instanceof HTMLElement ? target.closest<HTMLButtonElement>('button.ttr-day') : null;
		const show = (button: HTMLButtonElement): void => ctx.tooltip.show(button, ctx.describe(button.dataset.day ?? ''));
		grid.addEventListener('mouseover', (ev) => {
			const button = dayOf(ev.target);
			if (button) show(button);
		});
		grid.addEventListener('mouseout', () => ctx.tooltip.hide());
		grid.addEventListener('focusin', (ev) => {
			const button = dayOf(ev.target);
			if (button) show(button);
		});
		grid.addEventListener('focusout', () => ctx.tooltip.hide());
		grid.addEventListener('click', (ev) => {
			const button = dayOf(ev.target);
			const day = button?.dataset.day;
			if (!day) return;
			this.setSelected(this.selected === day ? null : day);
			this.moveFocus(day, false);
			ctx.onSelect(this.selected);
		});
		grid.addEventListener('keydown', (ev) => this.onKeydown(ev));

		const legend = wrap.createDiv({ cls: 'ttr-heat-legend', attr: { 'aria-hidden': 'true' } });
		legend.createSpan({ text: 'Less' });
		for (const level of LEGEND_LEVELS) legend.createSpan({ cls: `ttr-day ttr-legend-swatch ttr-level-${level}` });
		legend.createSpan({ text: 'More' });

		scroller.scrollLeft = scroller.scrollWidth;
	}

	setSelected(day: string | null): void {
		this.selected = day;
		for (const [key, button] of this.buttons) {
			button.toggleClass('is-selected', key === day);
			button.setAttribute('aria-pressed', String(key === day));
		}
	}

	private moveFocus(day: string, focus: boolean): void {
		const target = this.buttons.get(day);
		if (!target) return;
		const previous = this.focusDay ? this.buttons.get(this.focusDay) : undefined;
		previous?.setAttribute('tabindex', '-1');
		target.setAttribute('tabindex', '0');
		this.focusDay = day;
		if (focus) target.focus();
	}

	private onKeydown(ev: KeyboardEvent): void {
		const map = this.map;
		const current = this.focusDay;
		if (!map || !current || ev.metaKey || ev.ctrlKey || ev.altKey) return;
		const steps: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
		let next: string | null = null;
		if (ev.key in steps) next = addDays(current, steps[ev.key] ?? 0);
		else if (ev.key === 'Home') next = map.from;
		else if (ev.key === 'End') next = map.to;
		if (next === null) return;
		ev.preventDefault();
		if (next < map.from) next = map.from;
		if (next > map.to) next = map.to;
		this.moveFocus(next, true);
	}
}
