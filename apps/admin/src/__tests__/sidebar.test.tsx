import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

import { Sidebar } from '@/components/Sidebar';

const ALL = ['نظرة عامة', 'الطلاب', 'الحضور', 'طلبات الدعم', 'العادات', 'التقارير', 'الإعدادات'];

function renderSidebar(role: 'admin' | 'supervisor', isTracked = false) {
  render(<Sidebar role={role} isTracked={isTracked} fullName="عبد الله المدير" signOut={vi.fn()} />);
  return within(screen.getByRole('navigation'));
}

describe('Sidebar', () => {
  beforeEach(() => {
    pathname = '/';
  });

  it('shows the seven sections in order to an admin', () => {
    const nav = renderSidebar('admin');
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(ALL);
  });

  it('hides habits and settings from a supervisor (five sections)', () => {
    const nav = renderSidebar('supervisor');
    const names = nav.getAllByRole('link').map((link) => link.textContent);
    expect(names).toEqual(['نظرة عامة', 'الطلاب', 'الحضور', 'طلبات الدعم', 'التقارير']);
    expect(names).not.toContain('العادات');
    expect(names).not.toContain('الإعدادات');
  });

  it('links every section to its route', () => {
    const nav = renderSidebar('admin');
    expect(nav.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/',
      '/students',
      '/attendance',
      '/support',
      '/habits',
      '/reports',
      '/settings',
    ]);
  });

  it('marks only the current section with aria-current="page"', () => {
    pathname = '/students';
    const nav = renderSidebar('admin');
    expect(nav.getByRole('link', { name: 'الطلاب' })).toHaveAttribute('aria-current', 'page');
    const current = nav.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
  });

  it('keeps a section current on its nested routes, and the overview only on "/"', () => {
    pathname = '/students/123';
    const nav = renderSidebar('admin');
    expect(nav.getByRole('link', { name: 'الطلاب' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'نظرة عامة' })).not.toHaveAttribute('aria-current');
  });

  it('marks the overview on "/"', () => {
    const nav = renderSidebar('supervisor');
    expect(nav.getByRole('link', { name: 'نظرة عامة' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the user name and a sign-out button', () => {
    renderSidebar('admin');
    expect(screen.getByText('عبد الله المدير')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument();
  });

  it.each(['admin', 'supervisor'] as const)('links «حسابي» to /account for a %s, beside the name, not among the sections', (role) => {
    const nav = renderSidebar(role);
    const account = screen.getByRole('link', { name: 'حسابي' });
    expect(account).toHaveAttribute('href', '/account');
    expect(account).not.toHaveAttribute('aria-current');
    expect(nav.queryByRole('link', { name: 'حسابي' })).toBeNull();
  });

  it('marks «حسابي» current on /account', () => {
    pathname = '/account';
    const nav = renderSidebar('supervisor');
    expect(screen.getByRole('link', { name: 'حسابي' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getAllByRole('link').filter((link) => link.getAttribute('aria-current') === 'page')).toHaveLength(0);
  });

  it('closes the phone drawer when «حسابي» is followed', async () => {
    const onNavigate = vi.fn();
    render(<Sidebar role="admin" isTracked={false} fullName="عبد الله المدير" signOut={vi.fn()} onNavigate={onNavigate} />);
    screen.getByRole('link', { name: 'حسابي' }).click();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  // Spec §7.4: staff who record their own awrad switch to the student app from here, without signing in again.
  it.each(['admin', 'supervisor'] as const)('links «أورادي» to /app/today for a tracked %s, beside the name, not among the sections', (role) => {
    const nav = renderSidebar(role, true);
    const mine = screen.getByRole('link', { name: 'أورادي' });
    expect(mine).toHaveAttribute('href', '/app/today');
    expect(nav.queryByRole('link', { name: 'أورادي' })).toBeNull();
  });

  it.each(['admin', 'supervisor'] as const)('shows no «أورادي» to an untracked %s', (role) => {
    renderSidebar(role, false);
    expect(screen.queryByRole('link', { name: 'أورادي' })).toBeNull();
  });

  it('«أورادي» is a full navigation (the student app is not a page of this app): the click is left to the browser', () => {
    renderSidebar('supervisor', true);
    let prevented: boolean | null = null;
    // Runs after React's handlers: records whether anything took the click over, then stops jsdom's own navigation.
    const probe = (event: Event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener('click', probe);
    try {
      screen.getByRole('link', { name: 'أورادي' }).click();
    } finally {
      document.removeEventListener('click', probe);
    }
    expect(prevented).toBe(false);
  });
});
