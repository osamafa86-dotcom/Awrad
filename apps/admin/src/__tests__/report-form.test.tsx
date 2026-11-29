import { toHijri } from '@awrad/domain';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ReportForm } from '@/components/reports/ReportForm';
import { ar } from '@/messages/ar';

const t = ar.reports;
const groups = [{ id: '11111111-1111-4111-8111-111111111111', name: 'المجموعة الأولى' }];

function setup(props: Partial<Parameters<typeof ReportForm>[0]> = {}) {
  render(<ReportForm groups={groups} today="2026-11-27" hijriAdjustment={0} {...props} />);
}

function link() {
  return screen.getByRole('link', { name: t.download });
}

describe('ReportForm (a10)', () => {
  it('starts on the daily report for this month and all groups, linking to the export', () => {
    setup();
    expect(link()).toHaveAttribute('href', '/api/export?kind=daily&from=2026-11-01&to=2026-11-30&group=all');
    expect(link()).toHaveAttribute('download');
    expect(screen.getByRole('button', { name: t.presets.thisMonth })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(t.excelNote)).toBeInTheDocument();
  });

  it('a preset fills both dates', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: t.presets.last30 }));
    expect(screen.getByLabelText(t.from)).toHaveValue('2026-10-29');
    expect(screen.getByLabelText(t.to)).toHaveValue('2026-11-27');
    expect(link()).toHaveAttribute('href', expect.stringContaining('from=2026-10-29&to=2026-11-27'));
    expect(screen.getByRole('button', { name: t.presets.thisMonth })).toHaveAttribute('aria-pressed', 'false');
  });

  it('each date shows its Hijri equivalent next to the label, said as such (QA-39)', () => {
    setup({ hijriAdjustment: 1 });
    expect(screen.getByLabelText(t.from)).toHaveAccessibleDescription(
      t.hijriEquivalent(toHijri('2026-11-01', 1).formatted),
    );
  });

  it('a start after the end disables the download with one reason', () => {
    setup();
    fireEvent.change(screen.getByLabelText(t.from), { target: { value: '2026-12-15' } });
    expect(screen.queryByRole('link', { name: t.download })).toBeNull();
    const button = screen.getByRole('button', { name: t.download });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(t.invalid.order);
  });

  it('without groups it says the file will be empty', () => {
    setup({ groups: [] });
    expect(screen.getByText(t.noGroups)).toBeInTheDocument();
  });
});

// QA-38: an empty period downloaded a header-only file with no word of explanation.
describe('ReportForm — an empty period', () => {
  it('says «لا سجلّات في هذه الفترة» instead of downloading an empty file; a period with rows downloads', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const createObjectURL = vi.fn(() => 'blob:x');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      setup();
      fetchMock.mockResolvedValueOnce(
        new Response('\uFEFF"الطالب"\r\n', {
          headers: { 'X-Row-Count': '0', 'Content-Disposition': 'attachment; filename="awrad-daily.csv"' },
        }),
      );
      await userEvent.click(link());
      expect(await screen.findByText(t.emptyPeriod)).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith('/api/export?kind=daily&from=2026-11-01&to=2026-11-30&group=all');
      expect(clicks).not.toHaveBeenCalled();

      fetchMock.mockResolvedValueOnce(
        new Response('\uFEFF"الطالب"\r\n"أحمد"\r\n', {
          headers: { 'X-Row-Count': '1', 'Content-Disposition': 'attachment; filename="awrad-daily.csv"' },
        }),
      );
      await userEvent.click(link());
      await vi.waitFor(() => expect(clicks).toHaveBeenCalledTimes(1));
      expect(screen.queryByText(t.emptyPeriod)).toBeNull();
    } finally {
      clicks.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
