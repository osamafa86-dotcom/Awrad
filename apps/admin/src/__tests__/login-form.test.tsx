import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const signIn = vi.fn();
vi.mock('@/actions/auth', () => ({ signIn: (...a: unknown[]) => signIn(...a) }));
const replaceLocation = vi.fn();
vi.mock('@/lib/navigate', () => ({ replaceLocation: (to: string) => replaceLocation(to) }));

import { LoginForm } from '@/components/LoginForm';

const INVALID = 'اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.';
const RATE_LIMITED = 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('LoginForm', () => {
  it('has a username field (LTR, no autocorrect or capitals) and a password field, then «دخول»', () => {
    render(<LoginForm next={null} />);
    const username = screen.getByLabelText('اسم المستخدم');
    expect(username).toHaveAttribute('dir', 'ltr');
    expect(username).toHaveAttribute('name', 'username');
    expect(username).toHaveAttribute('autocomplete', 'username');
    expect(username).toHaveAttribute('autocapitalize', 'none');
    expect(username).toHaveAttribute('autocorrect', 'off');
    expect(username).toHaveAttribute('spellcheck', 'false');
    const password = screen.getByLabelText('كلمة المرور');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('dir', 'ltr');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getAllByRole('button').at(-1)).toHaveAccessibleName('دخول');
    expect(screen.getByText('نسيت كلمة المرور؟ اطلب من مدير اللوحة إعادة تعيينها.')).toBeInTheDocument();
    // No email anywhere.
    expect(screen.queryByText(/البريد/)).toBeNull();
  });

  it('shows and hides the password with a toggle: one accessible name, and the pressed state says it shows', async () => {
    render(<LoginForm next={null} />);
    const password = screen.getByLabelText('كلمة المرور');
    const toggle = () => screen.getByRole('button', { name: 'إظهار كلمة المرور' });
    // A toggle button: the constant label «إظهار» sits inside the constant name (WCAG 2.5.3); aria-pressed (drawn as a
    // tint) says the password shows.
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    expect(toggle()).toHaveTextContent(/^إظهار$/);
    expect(toggle().className).toContain('aria-pressed:bg-action-tint');
    await userEvent.click(toggle());
    expect(password).toHaveAttribute('type', 'text');
    expect(toggle()).toHaveAttribute('aria-pressed', 'true');
    expect(toggle()).toHaveTextContent(/^إظهار$/);
    expect(screen.queryByText(/إخفاء/)).toBeNull();
    await userEvent.click(toggle());
    expect(password).toHaveAttribute('type', 'password');
    expect(toggle()).toHaveAttribute('aria-pressed', 'false');
  });

  it('sends the typed fields and next, shows the exact INVALID copy, and keeps what was typed', async () => {
    signIn.mockResolvedValue({ ok: false, code: 'INVALID' });
    render(<LoginForm next="/reports" />);
    await userEvent.type(screen.getByLabelText('اسم المستخدم'), 'sup1');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'wrong-pass');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(INVALID);
    const sent = signIn.mock.calls[0]![1] as FormData;
    expect(sent.get('username')).toBe('sup1');
    expect(sent.get('password')).toBe('wrong-pass');
    expect(sent.get('next')).toBe('/reports');
    expect(screen.getByLabelText('اسم المستخدم')).toHaveValue('sup1');
    expect(screen.getByLabelText('كلمة المرور')).toHaveValue('wrong-pass');
    expect(screen.getByLabelText('كلمة المرور')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('كلمة المرور')).toHaveAccessibleDescription(INVALID);
  });

  it('shows the exact RATE_LIMITED copy for a 429, and clears a message once the fields change', async () => {
    signIn.mockResolvedValue({ ok: false, code: 'RATE_LIMITED' });
    render(<LoginForm next={null} />);
    await userEvent.type(screen.getByLabelText('اسم المستخدم'), 'sup1');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(RATE_LIMITED);
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'x');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // Findings r1 F1: the student app is not this Next app, so the action returns its address instead of redirect()ing,
  // and the form leaves with a full navigation that takes the login page's place in the history.
  it('a sign-in that lands in the student app leaves with location.replace, «دخول» staying busy', async () => {
    signIn.mockResolvedValue({ ok: true, to: '/app/today' });
    render(<LoginForm next={null} />);
    await userEvent.type(screen.getByLabelText('اسم المستخدم'), 'p1');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    await vi.waitFor(() => expect(replaceLocation).toHaveBeenCalledWith('/app/today'));
    expect(replaceLocation).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'جارٍ الدخول…' })).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('disables «دخول» while the sign-in is pending', async () => {
    let settle: (value: unknown) => void = () => {};
    signIn.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    render(<LoginForm next={null} />);
    await userEvent.type(screen.getByLabelText('اسم المستخدم'), 'sup1');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'secret-pass');
    await userEvent.click(screen.getByRole('button', { name: 'دخول' }));
    const busy = await screen.findByRole('button', { name: 'جارٍ الدخول…' });
    expect(busy).toBeDisabled();
    settle({ ok: false, code: 'INVALID' });
    expect(await screen.findByRole('button', { name: 'دخول' })).toBeEnabled();
  });
});
