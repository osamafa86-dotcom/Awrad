import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const changePassword = vi.fn();
vi.mock('@/actions/account', () => ({ changePassword: (...a: unknown[]) => changePassword(...a) }));

import { ChangePasswordForm } from '@/components/ChangePasswordForm';

const CURRENT = 'كلمة المرور الحالية';
const NEXT = 'كلمة المرور الجديدة';
const CONFIRM = 'تأكيد كلمة المرور الجديدة';
const SAVE = 'تغيير كلمة المرور';

async function fill(current: string, next: string, confirm = next) {
  await userEvent.type(screen.getByLabelText(CURRENT), current);
  await userEvent.type(screen.getByLabelText(NEXT), next);
  await userEvent.type(screen.getByLabelText(CONFIRM), confirm);
  await userEvent.click(screen.getByRole('button', { name: SAVE }));
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('ChangePasswordForm', () => {
  it('has the three password fields (LTR) and the button last; no generated password is offered for the new one', () => {
    render(<ChangePasswordForm username="sup1" />);
    expect(screen.getByLabelText(CURRENT)).toHaveAttribute('autocomplete', 'current-password');
    for (const label of [NEXT, CONFIRM]) {
      const field = screen.getByLabelText(label);
      expect(field).toHaveAttribute('type', 'password');
      expect(field).toHaveAttribute('autocomplete', 'off');
      expect(field).toHaveAttribute('dir', 'ltr');
    }
    // The minimum is said before the attempt, not only in the error.
    expect(screen.getByLabelText(NEXT)).toHaveAccessibleDescription('10 أحرف على الأقل.');
    expect(screen.getAllByRole('button').at(-1)).toHaveAccessibleName(SAVE);
  });

  it('a toggle shows and hides the new password: one accessible name, and the pressed state says it shows', async () => {
    render(<ChangePasswordForm username="sup1" />);
    const toggle = () => screen.getByRole('button', { name: 'إظهار كلمة المرور' });
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    expect(toggle()).toHaveAttribute('aria-controls', 'password-next');
    expect(toggle()).toHaveTextContent(/^إظهار$/);
    expect(toggle().className).toContain('aria-pressed:bg-action-tint');
    await userEvent.click(toggle());
    expect(screen.getByLabelText(NEXT)).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText(CONFIRM)).toHaveAttribute('type', 'password');
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(toggle()).toHaveTextContent(/^إظهار$/);
    expect(screen.queryByText(/إخفاء/)).toBeNull();
    await userEvent.click(toggle());
    expect(screen.getByLabelText(NEXT)).toHaveAttribute('type', 'password');
  });

  it('shows TOO_SHORT with the staff minimum on the new-password field, and keeps the fields', async () => {
    changePassword.mockResolvedValue({ ok: false, code: 'TOO_SHORT' });
    render(<ChangePasswordForm username="sup1" />);
    await fill('old-secret-1', '123456789');
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('كلمة المرور الجديدة قصيرة: اكتب 10 أحرف على الأقل.');
    expect(screen.getByLabelText(NEXT)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(CURRENT)).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText(NEXT)).toHaveValue('123456789');
    const sent = changePassword.mock.calls[0]![1] as FormData;
    expect([sent.get('current'), sent.get('next'), sent.get('confirm')]).toEqual(['old-secret-1', '123456789', '123456789']);
  });

  it('puts WRONG_CURRENT on the current-password field and MISMATCH on the confirmation', async () => {
    changePassword.mockResolvedValueOnce({ ok: false, code: 'WRONG_CURRENT' });
    render(<ChangePasswordForm username="sup1" />);
    await fill('old-secret-1', 'a-new-secret');
    expect(await screen.findByRole('alert')).toHaveTextContent('كلمة المرور الحالية غير صحيحة.');
    expect(screen.getByLabelText(CURRENT)).toHaveAttribute('aria-invalid', 'true');

    changePassword.mockResolvedValueOnce({ ok: false, code: 'MISMATCH' });
    await userEvent.click(screen.getByRole('button', { name: SAVE }));
    expect(await screen.findByText('تأكيد كلمة المرور لا يطابق الجديدة.')).toBeInTheDocument();
    expect(screen.getByLabelText(CONFIRM)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(CURRENT)).not.toHaveAttribute('aria-invalid');
  });

  it('on success says so and clears the three fields', async () => {
    changePassword.mockResolvedValue({ ok: true });
    render(<ChangePasswordForm username="sup1" />);
    await fill('old-secret-1', 'a-new-secret');
    expect(await screen.findByRole('status')).toHaveTextContent('تم تغيير كلمة المرور ✓');
    for (const label of [CURRENT, NEXT, CONFIRM]) expect(screen.getByLabelText(label)).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('disables the button while the change is pending', async () => {
    let settle: (value: unknown) => void = () => {};
    changePassword.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    render(<ChangePasswordForm username="sup1" />);
    await fill('old-secret-1', 'a-new-secret');
    expect(await screen.findByRole('button', { name: 'جارٍ الحفظ…' })).toBeDisabled();
    settle({ ok: true });
    expect(await screen.findByRole('button', { name: SAVE })).toBeEnabled();
  });
});
