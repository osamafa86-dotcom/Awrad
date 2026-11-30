import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ActivityRow } from '@/components/overview/ActivityRow';
import { KpiCard, KpiCards } from '@/components/overview/KpiCards';
import { periodDates, type OverviewRow } from '@/lib/overview';
import { ar } from '@/messages/ar';

const t = ar.overview;
const TODAY = '2026-11-26';
const dates = periodDates(TODAY, 14);

describe('KpiCard', () => {
  it('shows the label and the value in the normal variant, without the alert mark', () => {
    render(<KpiCard label={t.kpis.loggedThisWeek} value="82%" />);
    const card = screen.getByRole('group', { name: t.kpis.loggedThisWeek });
    expect(card).toHaveAttribute('data-variant', 'normal');
    expect(within(card).getByText('82%')).toBeInTheDocument();
    expect(within(card).queryByRole('img', { name: t.alertMark })).toBeNull();
  });

  it('marks the alert variant with ⚠ and the alert data-variant', () => {
    render(<KpiCard label={t.kpis.inactive} value="4" alert />);
    const card = screen.getByRole('group', { name: t.kpis.inactive });
    expect(card).toHaveAttribute('data-variant', 'alert');
    expect(within(card).getByRole('img', { name: t.alertMark })).toBeInTheDocument();
    expect(within(card).getByText('4')).toBeInTheDocument();
  });
});

describe('KpiCards', () => {
  it('«طلبات دعم مفتوحة» opens the support inbox; the other cards are not links', () => {
    render(<KpiCards kpis={{ loggedThisWeekPct: 80, inactive3DaysCount: 1, openSupportCount: 2 }} shown={5} />);
    const link = screen.getByRole('link', { name: new RegExp(t.kpis.openSupport) });
    expect(link).toHaveAttribute('href', '/support');
    expect(within(link).getByRole('group', { name: t.kpis.openSupport })).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});

function renderRow(row: OverviewRow) {
  return render(
    <table>
      <tbody>
        <ActivityRow row={row} />
      </tbody>
    </table>,
  );
}

const base: OverviewRow = {
  userId: 'u1',
  fullName: 'عبدالرحمن بن محمد بن عبدالله بن إبراهيم آل سعيد',
  groupName: 'مجموعة الفجر',
  cells: dates.map((date, i) => ({
    date,
    state: (['achieved', 'failed', 'neutral', 'missing'] as const)[i % 4]!,
  })),
  currentStreak: 7,
  completionPct: 88,
  inactive: false,
};

describe('ActivityRow', () => {
  it('renders 14 day cells, each state by its own shape and its label from ar.ts', () => {
    renderRow(base);
    const cells = screen.getAllByRole('img', { name: /.+: .+/ });
    expect(cells).toHaveLength(14);
    expect(cells.map((c) => c.getAttribute('data-state')).slice(0, 4)).toEqual(['achieved', 'failed', 'neutral', 'missing']);
    // The first cell is 13 November, achieved.
    expect(cells[0]).toHaveAccessibleName(`13 نوفمبر: ${ar.dayState.achieved}`);
    expect(cells[1]).toHaveAccessibleName(`14 نوفمبر: ${ar.dayState.failed}`);
    expect(cells[2]).toHaveAccessibleName(`15 نوفمبر: ${ar.dayState.neutral}`);
    expect(cells[3]).toHaveAccessibleName(`16 نوفمبر: ${ar.dayState.missing}`);
    // Shapes, not colour alone (DESIGN.md §7 rule 2): filled, hatched, outlined, dot.
    const glyph = (i: number) => cells[i]!.firstElementChild!;
    expect(glyph(0)).toHaveClass('bg-status-done-fill');
    expect(glyph(1)).toHaveClass('cal-hatch');
    expect(glyph(2)).toHaveClass('border-status-neutral');
    expect(glyph(3).querySelector('.bg-status-missing')).not.toBeNull();
    // Today is the last cell (index 13: failed), with its own label.
    expect(cells[13]).toHaveAccessibleName(`26 نوفمبر: ${ar.students.detail.todaySuffix(ar.dayState.failed)}`);
  });

  it('links the full name to the student page and shows the streak and completion', () => {
    renderRow(base);
    expect(screen.getByRole('link', { name: base.fullName })).toHaveAttribute('href', '/students/u1');
    expect(screen.getByText(base.groupName)).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('88%', { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: t.inactiveMark })).toBeNull();
  });

  it('carries ⚠ when the person is inactive, and — for unknown numbers', () => {
    renderRow({ ...base, inactive: true, currentStreak: null, completionPct: null });
    const row = screen.getByRole('row');
    expect(row).toHaveAttribute('data-inactive', 'true');
    expect(within(row).getByRole('img', { name: t.inactiveMark })).toBeInTheDocument();
    expect(within(row).getAllByText(t.none)).toHaveLength(2);
  });
});

// QA-22: at 390 the grid opened on the oldest days; today, «السلسلة» and «الإنجاز» were ~440 px off-screen.
describe('ActivityGrid on a phone', () => {
  it('opens scrolled to the latest columns (inside the grid only), with the legend', async () => {
    const { ActivityGrid } = await import('@/components/overview/ActivityGrid');
    const proto = HTMLElement.prototype;
    const original = proto.getBoundingClientRect;
    // RTL layout of a 390 px scroller whose last column (%) sits 520 px to its left.
    proto.getBoundingClientRect = function (this: HTMLElement) {
      if (this.hasAttribute('data-overview-scroll')) return { x: 0, y: 0, width: 390, height: 300 } as DOMRect;
      if (this.tagName === 'TH' && this.nextElementSibling === null) return { x: -520, y: 0, width: 80, height: 40 } as DOMRect;
      return { x: 0, y: 0, width: 0, height: 0 } as DOMRect;
    };
    try {
      render(<ActivityGrid rows={[base]} dates={dates} hijriAdjustment={0} />);
      const scroller = document.querySelector<HTMLElement>('[data-overview-scroll]')!;
      expect(scroller.scrollLeft).toBe(-520);
      expect(screen.getByTestId('day-state-legend')).toHaveAttribute('aria-hidden', 'true');
    } finally {
      proto.getBoundingClientRect = original;
    }
  });
});

// CI on the phone (390): with the last column at the end edge, today's column sat under the sticky name column
// (measured: name 181–373, today 176.6–208.6 in a 17–373 scroller). Today must be beside the names, not under them.
describe('ActivityGrid on a phone: today is not hidden under the name column', () => {
  it('after bringing the last column in, shifts back until today sits beside the sticky names', async () => {
    const { ActivityGrid } = await import('@/components/overview/ActivityGrid');
    const proto = HTMLElement.prototype;
    const original = proto.getBoundingClientRect;
    // RTL at scrollLeft 0: scroller 0–356, sticky names 164–356; date i (0 = oldest) 45 wide from x = 164 - 45(i+1);
    // then «السلسلة» (75) and «الإنجاز» (79). Content moves left as scrollLeft grows (Chromium's RTL model).
    const rectOf = (x: number, width: number) => ({ x, y: 0, width, height: 40 }) as DOMRect;
    proto.getBoundingClientRect = function (this: HTMLElement) {
      const scroller = this.closest<HTMLElement>('[data-overview-scroll]');
      if (this.hasAttribute('data-overview-scroll')) return rectOf(0, 356);
      const shift = -(scroller?.scrollLeft ?? 0);
      if (this.tagName === 'TH' && this.parentElement?.parentElement?.tagName === 'THEAD') {
        const cells = [...this.parentElement.children];
        const i = cells.indexOf(this);
        if (i === 0) return rectOf(164, 192); // sticky: does not move
        if (i <= 14) return rectOf(164 - 45 * i + shift, 45);
        if (i === 15) return rectOf(164 - 630 - 75 + shift, 75);
        return rectOf(164 - 630 - 75 - 79 + shift, 79);
      }
      return rectOf(0, 0);
    };
    try {
      render(<ActivityGrid rows={[base]} dates={dates} hijriAdjustment={0} />);
      const scroller = document.querySelector<HTMLElement>('[data-overview-scroll]')!;
      const todayHead = scroller.querySelector<HTMLElement>('thead th[data-today]')!;
      const today = todayHead.getBoundingClientRect();
      // Today's column ends at the names' edge (164) and starts inside the scroller.
      expect(today.x + today.width).toBeLessThanOrEqual(164);
      expect(today.x).toBeGreaterThanOrEqual(0);
      expect(scroller.scrollLeft).toBe(-585);
    } finally {
      proto.getBoundingClientRect = original;
    }
  });

  it('leaves a wide screen alone when today already shows beside the names', async () => {
    const { ActivityGrid } = await import('@/components/overview/ActivityGrid');
    const proto = HTMLElement.prototype;
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement) {
      if (this.hasAttribute('data-overview-scroll')) return { x: 0, y: 0, width: 1200, height: 300 } as DOMRect;
      if (this.tagName === 'TH' && this.parentElement?.parentElement?.tagName === 'THEAD') {
        const i = [...this.parentElement.children].indexOf(this);
        return { x: i === 0 ? 960 : 960 - 50 * i, y: 0, width: i === 0 ? 240 : 50, height: 40 } as DOMRect;
      }
      return { x: 0, y: 0, width: 0, height: 0 } as DOMRect;
    };
    try {
      render(<ActivityGrid rows={[base]} dates={dates} hijriAdjustment={0} />);
      expect(document.querySelector<HTMLElement>('[data-overview-scroll]')!.scrollLeft).toBe(0);
    } finally {
      proto.getBoundingClientRect = original;
    }
  });
});
