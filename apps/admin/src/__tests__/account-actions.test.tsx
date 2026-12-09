import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resetPassword = vi.fn();
const renameUser = vi.fn();
vi.mock('@/actions/students', () => ({
  resetPassword: (...a: unknown[]) => resetPassword(...a),
  renameUser: (...a: unknown[]) => renameUser(...a),
}));

import { AccountActions, type AccountActionsProps } from '@/components/students/AccountActions';
import { formatMoment } from '@/lib/format';

const ID = '33333333-3333-4333-8333-333333333333';
const LOCKED_UNTIL = '2026-11-30T12:34:00.000Z';

function setup(overrides: Partial<AccountActionsProps> = {}) {
  const props: AccountActionsProps = {
    userId: ID,
    fullName: 'أنس التجريبي',
    username: 'anas.t',
    role: 'student',
    canReset: true,
    lockedUntil: null,
    resetRequestedAt: null,
    appUrl: 'https://app.awrad.example',
    ...overrides,
  };
  return render(<AccountActions {...props} />);
}

/** HH:MM of the instant on this machine's clock: the viewer's own time zone. */
function localClock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('AccountActions — the lock line', () => {
  it('says until when sign-in is locked, in the viewer’s time zone, word for word', () => {
    setup({ lockedUntil: LOCKED_UNTIL });
    expect(screen.getByRole('status')).toHaveTextContent(
      `الدخول مقفل مؤقتًا حتى ${localClock(LOCKED_UNTIL)} بعد محاولات خاطئة كثيرة. إعادة تعيين كلمة المرور تفتحه.`,
    );
  });

  it('is absent when the account is not locked', () => {
    setup();
    expect(screen.queryByText(/الدخول مقفل/)).not.toBeInTheDocument();
  });
});

describe('AccountActions — an open «نسيت كلمة المرور» request', () => {
  it('says since when the student has asked, on the viewer’s clock', () => {
    // Ten minutes ago: «اليوم HH:MM» (or «أمس» just after midnight), as formatMoment words it on this machine.
    const asked = new Date(Date.now() - 10 * 60_000).toISOString();
    setup({ resetRequestedAt: asked });
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(
      `طلب إعادة تعيين كلمة المرور منذ ${formatMoment(asked, Intl.DateTimeFormat().resolvedOptions().timeZone)}.`,
    );
    expect(notice).toHaveTextContent(new RegExp(`(اليوم|أمس) ${localClock(asked)}`));
  });

  it('stands beside the lock line when both apply, the request first', () => {
    setup({ resetRequestedAt: '2026-11-30T12:00:00.000Z', lockedUntil: LOCKED_UNTIL });
    const lines = screen.getAllByRole('status');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent(/^طلب إعادة تعيين كلمة المرور منذ /);
    expect(lines[1]).toHaveTextContent(/^الدخول مقفل مؤقتًا/);
  });

  it('is absent without a request', () => {
    setup();
    expect(screen.queryByText(/طلب إعادة تعيين/)).not.toBeInTheDocument();
  });
});

describe('AccountActions — reset the password', () => {
  it('confirms first, then shows the new password once in the credentials dialog', async () => {
    resetPassword.mockResolvedValue({ ok: true, username: 'anas.t', password: 'rk47-mz29' });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'إعادة تعيين كلمة المرور' }));
    const confirm = screen.getByRole('dialog', { name: 'إعادة تعيين كلمة مرور «أنس التجريبي»؟' });
    expect(resetPassword).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole('button', { name: 'إعادة التعيين' }));
    expect(resetPassword).toHaveBeenCalledWith(ID);

    const shown = await screen.findByRole('dialog', { name: 'كلمة المرور الجديدة' });
    expect(within(shown).getByText('rk47-mz29')).toHaveAttribute('dir', 'ltr');
    expect(within(shown).getByRole('button', { name: 'نسخ رسالة للطالب' })).toBeInTheDocument();
    await userEvent.click(within(shown).getByRole('button', { name: 'تم' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('rk47-mz29')).not.toBeInTheDocument();
  });

  it('keeps the confirmation open with the reason when the reset is refused', async () => {
    resetPassword.mockResolvedValue({ ok: false, code: 'FORBIDDEN' });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'إعادة تعيين كلمة المرور' }));
    await userEvent.click(screen.getByRole('button', { name: 'إعادة التعيين' }));
    const confirm = screen.getByRole('dialog');
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('لا تملك صلاحية هذا الإجراء.');
  });

  it('labels the message button «نسخ رسالة» for a staff account', async () => {
    resetPassword.mockResolvedValue({ ok: true, username: 'sup.one', password: 'rk47-mz29-qe83' });
    setup({ role: 'supervisor', username: 'sup.one' });
    await userEvent.click(screen.getByRole('button', { name: 'إعادة تعيين كلمة المرور' }));
    await userEvent.click(screen.getByRole('button', { name: 'إعادة التعيين' }));
    const shown = await screen.findByRole('dialog', { name: 'كلمة المرور الجديدة' });
    expect(within(shown).getByRole('button', { name: 'نسخ رسالة' })).toBeInTheDocument();
  });

  it('has no reset button where a reset is not allowed (an admin’s own account), but keeps the rename', () => {
    setup({ canReset: false });
    expect(screen.queryByRole('button', { name: 'إعادة تعيين كلمة المرور' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تغيير اسم المستخدم' })).toBeInTheDocument();
  });
});

describe('AccountActions — change the username', () => {
  it('opens a small dialog with the current username (LTR) and sends the new one', async () => {
    renameUser.mockResolvedValue({ ok: true, username: 'anas.new' });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'تغيير اسم المستخدم' }));
    const dialog = screen.getByRole('dialog', { name: 'تغيير اسم المستخدم' });
    const field = within(dialog).getByLabelText('اسم المستخدم الجديد');
    expect(field).toHaveValue('anas.t');
    expect(field).toHaveAttribute('dir', 'ltr');
    await userEvent.clear(field);
    await userEvent.type(field, 'Anas.New');
    await userEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(renameUser).toHaveBeenCalledWith(ID, 'Anas.New');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('checks the form of the username before sending it', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'تغيير اسم المستخدم' }));
    const field = screen.getByLabelText('اسم المستخدم الجديد');
    await userEvent.clear(field);
    await userEvent.type(field, 'أنس');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(renameUser).not.toHaveBeenCalled();
    expect(field).toHaveAttribute('aria-invalid', 'true');
  });

  it('puts a taken username on the field and stays open', async () => {
    renameUser.mockResolvedValue({ ok: false, code: 'USERNAME_TAKEN', fields: ['username'] });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'تغيير اسم المستخدم' }));
    const field = screen.getByLabelText('اسم المستخدم الجديد');
    await userEvent.clear(field);
    await userEvent.type(field, 'e2e.p1');
    await userEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(await screen.findByText('اسم المستخدم هذا لحساب آخر. اختر غيره.')).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveValue('e2e.p1');
  });
});
