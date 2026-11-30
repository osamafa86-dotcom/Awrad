import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CredentialsDialog, type Credentials } from '@/components/students/CredentialsDialog';
import { credentialsMessage } from '@/lib/credentialsMessage';

const APP_URL = 'https://app.awrad.example';
const student: Credentials = { role: 'student', username: 'anas.t', password: 'rk47-mz29' };
const supervisor: Credentials = { role: 'supervisor', username: 'sup.one', password: 'rk47-mz29-qe83' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CredentialsDialog', () => {
  it('shows the username and the password large and left to right, and says it is the only time', () => {
    render(<CredentialsDialog credentials={student} kind="created" appUrl={APP_URL} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'الحساب جاهز' });
    for (const value of ['anas.t', 'rk47-mz29']) {
      const shown = within(dialog).getByText(value);
      expect(shown).toHaveAttribute('dir', 'ltr');
      expect(shown.className).toMatch(/t-number-lg|t-title-lg/);
    }
    expect(dialog).toHaveTextContent('لن تظهر كلمة المرور مرة أخرى بعد إغلاق هذه النافذة');
  });

  it('copies the password, and the message for a student with the student app link', async () => {
    const user = userEvent.setup();
    render(<CredentialsDialog credentials={student} kind="created" appUrl={APP_URL} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'نسخ كلمة المرور' }));
    expect(await navigator.clipboard.readText()).toBe('rk47-mz29');
    expect(within(dialog).getByRole('status')).toHaveTextContent('نُسخت كلمة المرور ✓');

    await user.click(within(dialog).getByRole('button', { name: 'نسخ رسالة للطالب' }));
    expect(await navigator.clipboard.readText()).toBe(
      credentialsMessage({ ...student, appUrl: APP_URL, dashboardUrl: window.location.origin }),
    );
    expect(await navigator.clipboard.readText()).toContain(`الرابط: ${APP_URL}`);
    expect(within(dialog).getByRole('status')).toHaveTextContent('نُسخت الرسالة ✓');
  });

  it('for staff the button reads «نسخ رسالة» and the message links the dashboard this page is on', async () => {
    const user = userEvent.setup();
    render(<CredentialsDialog credentials={supervisor} kind="reset" appUrl={APP_URL} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'كلمة المرور الجديدة' });
    expect(within(dialog).queryByRole('button', { name: 'نسخ رسالة للطالب' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'نسخ رسالة' }));
    const copied = await navigator.clipboard.readText();
    expect(copied).toContain(`الرابط: ${window.location.origin}`);
    expect(copied).not.toContain(APP_URL);
  });

  it('says so when the clipboard refuses, and the password stays on screen to copy by hand', async () => {
    const user = userEvent.setup();
    render(<CredentialsDialog credentials={student} kind="created" appUrl={APP_URL} onClose={() => {}} />);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'نسخ كلمة المرور' }));
    expect(await screen.findByRole('status')).toHaveTextContent('تعذّر النسخ. انسخها يدويًا.');
    expect(screen.getByText('rk47-mz29')).toBeVisible();
  });

  it('closes only through «تم» (not an outside tap), and never puts the password in storage, the URL or the console', async () => {
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const onClose = vi.fn();
    render(<CredentialsDialog credentials={student} kind="created" appUrl={APP_URL} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'نسخ رسالة للطالب' }));
    // A tap outside: the modal makes the page inert (pointer-events: none), so the event is dispatched directly.
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'تم' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const seen = [
      ...setItem.mock.calls.flat(),
      ...logs.flatMap((spy) => spy.mock.calls.flat()),
      window.location.href,
    ].map(String);
    expect(seen.some((text) => text.includes('rk47-mz29'))).toBe(false);
  });

  it('renders nothing without credentials', () => {
    render(<CredentialsDialog credentials={null} kind="created" appUrl={APP_URL} onClose={() => {}} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
