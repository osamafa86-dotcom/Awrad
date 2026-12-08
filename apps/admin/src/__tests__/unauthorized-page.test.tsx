import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentProfile = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ getCurrentProfile: () => getCurrentProfile() }));
vi.mock('@/actions/auth', () => ({ signOut: vi.fn() }));

import UnauthorizedPage from '../../app/unauthorized/page';
import { ar } from '@/messages/ar';

// a30 on the one site (spec §7.3): a student goes to the student app, so /unauthorized is left with two cases, an
// inactive account and a profile that could not be read (findings r1 F4) — each with its own words.
describe('/unauthorized', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('a profile that could not be read: the load-failure copy, a retry link to the overview, and sign-out', async () => {
    expect(ar.unauthorized.loadFailedTitle).toBe('تعذّر تحميل حسابك');
    expect(ar.unauthorized.loadFailedBody).toBe('تحقّق من اتصالك ثم أعد المحاولة.');
    getCurrentProfile.mockResolvedValue(null);
    render(await UnauthorizedPage());
    expect(screen.getByRole('heading', { level: 1, name: ar.unauthorized.loadFailedTitle })).toBeInTheDocument();
    expect(screen.getByText(ar.unauthorized.loadFailedBody)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ar.unauthorized.retry })).toHaveAttribute('href', '/');
    expect(screen.getByRole('button', { name: ar.auth.signOut })).toBeInTheDocument();
    // Never the old staff-only words that told a web student to use the phone app.
    expect(screen.queryByText(/تطبيق أوراد على جوالك/)).toBeNull();
  });

  it('an inactive account: the inactive copy and sign-out, no retry', async () => {
    getCurrentProfile.mockResolvedValue({ role: 'supervisor', isActive: false, isTracked: false });
    render(await UnauthorizedPage());
    expect(screen.getByRole('heading', { level: 1, name: ar.unauthorized.inactiveTitle })).toBeInTheDocument();
    expect(screen.getByText(ar.unauthorized.inactiveBody)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: ar.unauthorized.retry })).toBeNull();
    expect(screen.getByRole('button', { name: ar.auth.signOut })).toBeInTheDocument();
  });
});
