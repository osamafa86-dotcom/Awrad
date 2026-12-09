import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/actions/students', () => ({
  updateStudent: vi.fn(),
  deleteStudent: vi.fn(),
  resetPassword: vi.fn(),
  renameUser: vi.fn(),
}));

import { StudentDetail, type StudentDetailProps } from '@/components/students/StudentDetail';

const student = {
  id: 's1',
  fullName: 'أحمد محمد',
  username: 'ahmad.m',
  role: 'student' as const,
  groupId: 'g1',
  groupName: 'المجموعة الأولى',
  isActive: true,
  isTracked: true,
  joinedAt: '2025-09-01',
  timezone: null,
  weekStartsOn: 0,
};

// A daily note far past the old 140-character excerpt, with a line break.
const LONG_NOTE = `${'قرأتُ الورد كاملًا بعد الفجر وراجعتُ ما حفظتُ في الأسبوع الماضي، '.repeat(5)}\nوالسطر الثاني من الملاحظة.`;

const ROW = {
  period: 'daily' as const,
  periodStart: '2026-11-26',
  state: 'achieved' as const,
  completionPct: 100,
  text: LONG_NOTE,
  supportStatus: 'none' as const,
};

function props(overrides: Partial<StudentDetailProps> = {}): StudentDetailProps {
  return {
    student,
    today: '2026-11-27',
    month: '2026-10',
    hijriAdjustment: 0,
    summary: { ok: false },
    calendar: { ok: true, data: new Map() },
    logs: {
      ok: true,
      data: { rows: [ROW], hasMore: true },
    },
    attendance: { ok: true, data: [] },
    canEdit: false,
    account: null,
    groups: [],
    links: { prevMonth: '/students/s1?month=2026-09', nextMonth: '/students/s1?month=2026-11', olderLogs: '/students/s1?month=2026-10&logs=60' },
    ...overrides,
  };
}

describe('StudentDetail — the account (username sign-in)', () => {
  it('shows the username, left to right, to every viewer', () => {
    render(<StudentDetail {...props()} />);
    const username = screen.getByTestId('student-username');
    expect(username).toHaveTextContent('ahmad.m');
    expect(username).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('اسم المستخدم:')).toBeInTheDocument();
  });

  it('has no account tools for a viewer who may not manage this account', () => {
    render(<StudentDetail {...props()} />);
    expect(screen.queryByRole('button', { name: 'إعادة تعيين كلمة المرور' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تغيير اسم المستخدم' })).not.toBeInTheDocument();
  });

  it('offers the reset, the rename, the lock line and an open request to a viewer who manages it', () => {
    render(
      <StudentDetail
        {...props({
          account: {
            canReset: true,
            lockedUntil: '2026-11-30T12:34:00.000Z',
            resetRequestedAt: '2026-11-29T08:00:00.000Z',
            appUrl: 'https://app.awrad.example',
          },
        })}
      />,
    );
    expect(screen.getByText(/^طلب إعادة تعيين كلمة المرور منذ .*\d{2}:\d{2}\.$/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إعادة تعيين كلمة المرور' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تغيير اسم المستخدم' })).toBeInTheDocument();
    expect(screen.getByText(/^الدخول مقفل مؤقتًا حتى \d{2}:\d{2} بعد محاولات خاطئة كثيرة\./)).toBeInTheDocument();
  });
});

describe('StudentDetail — the full record (F-61, DESIGN.md §7 rule 9)', () => {
  it('shows a long note in full, as text a phone or keyboard user can read (no excerpt, no tooltip)', () => {
    render(<StudentDetail {...props()} />);
    const cell = screen.getByText((_, node) => node?.textContent === LONG_NOTE && node.tagName === 'TD');
    expect(cell).not.toHaveAttribute('title');
    expect(cell.textContent).not.toContain('…');
    expect(cell.className).toMatch(/whitespace-pre-wrap/);
  });

  it('navigates the calendar month by month with labelled links', () => {
    render(<StudentDetail {...props()} />);
    expect(screen.getByRole('link', { name: 'الشهر السابق' })).toHaveAttribute('href', '/students/s1?month=2026-09');
    expect(screen.getByRole('link', { name: 'الشهر التالي' })).toHaveAttribute('href', '/students/s1?month=2026-11');
  });

  it('has no next link on the current month, and no previous link at the joined month', () => {
    render(<StudentDetail {...props({ links: { prevMonth: null, nextMonth: null, olderLogs: null } })} />);
    expect(screen.queryByRole('link', { name: 'الشهر السابق' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'الشهر التالي' })).not.toBeInTheDocument();
  });

  it('offers the older logs while there are any', () => {
    render(<StudentDetail {...props()} />);
    const logs = screen.getByRole('region', { name: 'السجلّات' });
    expect(within(logs).getByRole('link', { name: 'عرض السجلّات الأقدم' })).toHaveAttribute(
      'href',
      '/students/s1?month=2026-10&logs=60',
    );
  });

  it('says the record is complete once the oldest log is shown', () => {
    render(
      <StudentDetail
        {...props({
          logs: { ok: true, data: { rows: [ROW], hasMore: false } },
          links: { prevMonth: null, nextMonth: null, olderLogs: null },
        })}
      />,
    );
    expect(screen.queryByRole('link', { name: 'عرض السجلّات الأقدم' })).not.toBeInTheDocument();
    expect(screen.getByText('هذه كل السجلّات.')).toBeInTheDocument();
  });
});

describe('StudentDetail — QA staging fixes', () => {
  it('QA-12: days before joined_at are plain numbers («قبل الانضمام»), not «غير مسجَّل»; QA-11: a legend under the calendar', () => {
    render(
      <StudentDetail
        {...props({
          student: { ...student, joinedAt: '2026-10-16' },
          month: '2026-10',
          calendar: { ok: true, data: new Map([['2026-10-20', { state: 'achieved', completionPct: 100 }]]) },
        })}
      />,
    );
    const before = screen.getByRole('img', { name: '15 أكتوبر: قبل الانضمام' });
    expect(before).toHaveAttribute('data-state', 'future');
    expect(screen.getByRole('img', { name: '16 أكتوبر: غير مسجَّل' })).toHaveAttribute('data-state', 'missing');
    expect(screen.getByRole('img', { name: '20 أكتوبر: مُنجَز' })).toHaveAttribute('data-state', 'achieved');
    const calendar = screen.getByRole('region', { name: 'التقويم' });
    const legend = within(calendar).getByTestId('day-state-legend');
    expect(legend).toHaveAttribute('aria-hidden', 'true');
    expect(legend).toHaveTextContent('مُنجَز');
    expect(legend).toHaveTextContent('غير مسجَّل');
  });

  it('QA-23: a weekly log shows its state and % like a day (as in the weekly CSV), not «مسجَّل»', () => {
    const week = { ...ROW, period: 'weekly' as const, periodStart: '2026-11-22', state: 'failed' as const, completionPct: 63, text: 'مراجعة' };
    render(<StudentDetail {...props({ logs: { ok: true, data: { rows: [week], hasMore: false } } })} />);
    const logs = screen.getByRole('region', { name: 'السجلّات' });
    const row = within(logs).getAllByRole('row').at(-1)!;
    expect(row).toHaveTextContent('غير مُنجَز');
    expect(row).toHaveTextContent('63%');
    expect(row).not.toHaveTextContent('مسجَّل');
  });

  it('QA-26: a long unbroken word wraps inside its cell (overflow-wrap: anywhere shrinks the column)', () => {
    const word = 'ب'.repeat(2000);
    render(<StudentDetail {...props({ logs: { ok: true, data: { rows: [{ ...ROW, text: word }], hasMore: false } } })} />);
    const cell = screen.getByText((_, node) => node?.textContent === word && node.tagName === 'TD');
    expect(cell.className).toMatch(/\bwrap-anywhere\b/);
    expect(cell.className).not.toMatch(/\bbreak-words\b/);
  });
});
