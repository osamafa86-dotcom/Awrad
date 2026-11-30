import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/students',
  useSearchParams: () => new URLSearchParams(),
}));

import { StudentsTable } from '@/components/students/StudentsTable';
import type { StudentRow } from '@/lib/students';

const groups = [
  { id: 'g1', name: 'مجموعة الفجر' },
  { id: 'g2', name: 'مجموعة العصر' },
];

const rows: StudentRow[] = [
  { id: 's1', fullName: 'أحمد محمد', username: 'ahmad.m', role: 'student', groupId: 'g1', groupName: 'مجموعة الفجر', isActive: true, isTracked: true, joinedAt: '2026-11-26' },
  { id: 's2', fullName: 'خالد سعيد', username: 'anas.k', role: 'student', groupId: 'g2', groupName: 'مجموعة العصر', isActive: false, isTracked: true, joinedAt: '2026-10-01' },
  { id: 's3', fullName: 'أحمد علي', username: 'sup.ahmad', role: 'supervisor', groupId: 'g1', groupName: 'مجموعة الفجر', isActive: true, isTracked: false, joinedAt: '2026-09-15' },
];

const SEARCH = 'ابحث بالاسم أو اسم المستخدم';

function names() {
  return screen.getAllByRole('row').slice(1).map((row) => within(row).getByRole('link').textContent);
}

describe('StudentsTable', () => {
  it('lists every student with a link to their page, group, status and joined date', () => {
    render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    expect(names()).toEqual(['أحمد محمد', 'خالد سعيد', 'أحمد علي']);
    expect(screen.getByRole('link', { name: 'أحمد محمد' })).toHaveAttribute('href', '/students/s1');
    const row = screen.getByRole('row', { name: /خالد سعيد/ });
    expect(within(row).getByText('مجموعة العصر')).toBeInTheDocument();
    expect(within(row).getByText('معطَّل')).toBeInTheDocument();
    expect(within(row).getByText('1 أكتوبر 2026')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /أحمد محمد/ })).getByText('نشط')).toBeInTheDocument();
  });

  it('shows each username, left to right, in the column after the name', () => {
    render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(headers.slice(0, 2)).toEqual(['الاسم', 'اسم المستخدم']);
    const row = screen.getByRole('row', { name: /أحمد محمد/ });
    const username = within(row).getByText('ahmad.m');
    expect(username).toHaveAttribute('dir', 'ltr');
    expect(within(row).getAllByRole('cell')[1]).toContainElement(username);
  });

  it('filters by name as the user types', async () => {
    const user = userEvent.setup();
    render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'أحمد');
    expect(names()).toEqual(['أحمد محمد', 'أحمد علي']);
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), ' علي');
    expect(names()).toEqual(['أحمد علي']);
  });

  it('also matches the username, whatever case the user types it in', async () => {
    const user = userEvent.setup();
    render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'anas');
    expect(names()).toEqual(['خالد سعيد']);
    await user.clear(screen.getByRole('searchbox', { name: SEARCH }));
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'AHMAD');
    expect(names()).toEqual(['أحمد محمد', 'أحمد علي']);
  });

  it('says so when nothing matches the search', async () => {
    const user = userEvent.setup();
    render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    await user.type(screen.getByRole('searchbox', { name: SEARCH }), 'زيد');
    expect(screen.getByText('لا أحد يطابق هذا البحث.')).toBeInTheDocument();
  });

  it('shows «حساب جديد» to whoever may create accounts, and not to others', () => {
    const { unmount } = render(<StudentsTable rows={rows} groups={groups} canCreate filters={{}} />);
    expect(screen.getByRole('link', { name: 'حساب جديد' })).toHaveAttribute('href', '/students/new');
    unmount();
    render(<StudentsTable rows={rows} groups={groups} canCreate={false} filters={{}} />);
    expect(screen.queryByRole('link', { name: 'حساب جديد' })).not.toBeInTheDocument();
  });

  it('marks staff with their role next to the name (an admin sees every admin); students carry no marker', () => {
    const sheikh: StudentRow = { id: 'a1', fullName: 'الشيخ', username: 'admin', role: 'admin', groupId: null, groupName: null, isActive: true, isTracked: false, joinedAt: '2026-09-01' };
    render(<StudentsTable rows={[...rows, sheikh]} groups={groups} canCreate filters={{}} />);
    const nameCell = (name: RegExp) => within(screen.getByRole('row', { name })).getAllByRole('cell')[0]!;
    expect(within(nameCell(/الشيخ/)).getByText('مدير')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'الشيخ' })).toHaveAttribute('href', '/students/a1');
    expect(within(nameCell(/أحمد علي/)).getByText('مشرف')).toBeInTheDocument();
    for (const student of [/أحمد محمد/, /خالد سعيد/]) {
      expect(within(nameCell(student)).queryByText(/^(طالب|مشرف|مدير)$/)).not.toBeInTheDocument();
    }
  });

  it('shows the empty state when there are no students at all', () => {
    render(<StudentsTable rows={[]} groups={groups} canCreate filters={{}} />);
    expect(screen.getByText('لا طلاب بعد')).toBeInTheDocument();
  });
});
