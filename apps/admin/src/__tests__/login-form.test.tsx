import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const signIn = vi.fn();
const requestPasswordReset = vi.fn();
vi.mock('@/actions/auth', () => ({
  signIn: (...a: unknown[]) => signIn(...a),
  requestPasswordReset: (...a: unknown[]) => requestPasswordReset(...a),
}));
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
    // «دخول», the primary action, is the sign-in form's last button; «نسيت كلمة المرور؟» comes under the form.
    const form = username.closest('form')!;
    expect(within(form).getAllByRole('button').at(-1)).toHaveAccessibleName('دخول');
    const forgot = screen.getByRole('button', { name: 'نسيت كلمة المرور؟' });
    expect(form).not.toContainElement(forgot);
    expect(forgot).toHaveAttribute('aria-expanded', 'false');
    // The old wording sent everyone to «مدير اللوحة».
    expect(screen.queryByText(/مدير اللوحة/)).toBeNull();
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

const SENT = 'وصل طلبك إلى مشرفك، وسيرسل لك كلمة مرور جديدة. إن تأخّر فتواصل معه مباشرة.';

describe('LoginForm — «نسيت كلمة المرور؟»', () => {
  const openPanel = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'نسيت كلمة المرور؟' }));
    return screen.getByRole('form', { name: 'نسيت كلمة المرور؟' });
  };

  it('opens a small panel: a short explanation, a username field like the login one, and «أرسل الطلب إلى مشرفي» last', async () => {
    render(<LoginForm next={null} />);
    expect(screen.queryByRole('form', { name: 'نسيت كلمة المرور؟' })).toBeNull();
    const panel = await openPanel();
    expect(screen.getByRole('button', { name: 'نسيت كلمة المرور؟' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByText('اكتب اسم المستخدم، فيصل طلبك إلى مشرفك ليعطيك كلمة مرور جديدة.')).toBeInTheDocument();
    const field = within(panel).getByLabelText('اسم المستخدم');
    expect(field).toHaveAttribute('dir', 'ltr');
    expect(field).toHaveAttribute('name', 'username');
    expect(field).toHaveAttribute('autocomplete', 'username');
    expect(field).toHaveAttribute('autocapitalize', 'none');
    expect(field).toHaveAttribute('autocorrect', 'off');
    expect(field).toHaveAttribute('spellcheck', 'false');
    expect(within(panel).getAllByRole('button').at(-1)).toHaveAccessibleName('أرسل الطلب إلى مشرفي');
    // A second press closes it.
    await userEvent.click(screen.getByRole('button', { name: 'نسيت كلمة المرور؟' }));
    expect(screen.queryByRole('form', { name: 'نسيت كلمة المرور؟' })).toBeNull();
  });

  it('starts from the username typed in the login form', async () => {
    render(<LoginForm next={null} />);
    await userEvent.type(screen.getByLabelText('اسم المستخدم'), 'anas.t');
    const panel = await openPanel();
    expect(within(panel).getByLabelText('اسم المستخدم')).toHaveValue('anas.t');
  });

  it('sends the username and shows the same status, word for word, for any username', async () => {
    requestPasswordReset.mockResolvedValue({ ok: true });
    render(<LoginForm next={null} />);
    const panel = await openPanel();
    const field = within(panel).getByLabelText('اسم المستخدم');
    await userEvent.type(field, 'Anas.T');
    await userEvent.click(within(panel).getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent(SENT);
    const sent = requestPasswordReset.mock.calls[0]![1] as FormData;
    expect(sent.get('username')).toBe('Anas.T');
    // The sign-in form was not submitted, and no error shows.
    expect(signIn).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the INVALID copy for a username that cannot exist, on the field, and clears it once the field changes', async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, code: 'INVALID' });
    render(<LoginForm next={null} />);
    const panel = await openPanel();
    const field = within(panel).getByLabelText('اسم المستخدم');
    await userEvent.type(field, 'أنس');
    await userEvent.click(within(panel).getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }));
    const INVALID_USERNAME = 'اسم المستخدم غير صحيح. اكتبه كما أعطاك إياه مشرفك.';
    expect(await within(panel).findByRole('alert')).toHaveTextContent(INVALID_USERNAME);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(INVALID_USERNAME);
    expect(within(panel).getByRole('status')).toBeEmptyDOMElement();
    await userEvent.type(field, 'x');
    expect(within(panel).queryByRole('alert')).toBeNull();
    expect(field).not.toHaveAttribute('aria-invalid');
  });

  it('shows the network failure, and «أرسل الطلب إلى مشرفي» is busy while the request is pending', async () => {
    let settle: (value: unknown) => void = () => {};
    requestPasswordReset.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    render(<LoginForm next={null} />);
    const panel = await openPanel();
    await userEvent.type(within(panel).getByLabelText('اسم المستخدم'), 'anas.t');
    await userEvent.click(within(panel).getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }));
    expect(await within(panel).findByRole('button', { name: 'جارٍ الإرسال…' })).toBeDisabled();
    settle({ ok: false, code: 'NETWORK' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent('تعذّر الاتصال. تحقّق من اتصالك وحاول مرة أخرى.');
    expect(within(panel).getByRole('button', { name: 'أرسل الطلب إلى مشرفي' })).toBeEnabled();
    // Sent again: the old message goes while the new request is on its way.
    requestPasswordReset.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    await userEvent.click(within(panel).getByRole('button', { name: 'أرسل الطلب إلى مشرفي' }));
    expect(await within(panel).findByRole('button', { name: 'جارٍ الإرسال…' })).toBeDisabled();
    expect(within(panel).queryByRole('alert')).toBeNull();
    settle({ ok: true });
    expect(await within(panel).findByRole('status')).toHaveTextContent(SENT);
  });
});
