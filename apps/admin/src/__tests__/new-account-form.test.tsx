import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom has no ResizeObserver; Radix Switch measures its thumb with one.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const createAccount = vi.fn();
const push = vi.fn();
vi.mock('@/actions/students', () => ({ createAccount: (...a: unknown[]) => createAccount(...a) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }));

import { NewAccountForm, type NewAccountFormProps } from '@/components/students/NewAccountForm';

const GROUP = '22222222-2222-4222-8222-222222222222';
const PROFILE = '33333333-3333-4333-8333-333333333333';
const OTHER_GROUP = '44444444-4444-4444-8444-444444444444';

const NAME = 'الاسم';
const USERNAME = 'اسم المستخدم';
const SUBMIT = 'إنشاء الحساب';

function setup(overrides: Partial<NewAccountFormProps> = {}) {
  const props: NewAccountFormProps = {
    groups: [{ id: GROUP, name: 'مجموعة الفجر' }],
    today: '2026-11-30',
    viewerRole: 'admin',
    appUrl: 'https://app.awrad.example',
    ...overrides,
  };
  return render(<NewAccountForm {...props} />);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('NewAccountForm', () => {
  it('suggests the username from the name when the name field loses focus', async () => {
    setup();
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.tab();
    const username = screen.getByLabelText(USERNAME);
    expect(username).toHaveValue('ans.altjryby');
    expect(username).toHaveAttribute('dir', 'ltr');
    expect(username).toHaveAttribute('autocapitalize', 'none');
    expect(username).toHaveAttribute('spellcheck', 'false');
  });

  it('follows a changed name while the suggestion is untouched, and never overwrites an edited username', async () => {
    setup();
    const name = screen.getByLabelText(NAME);
    const username = screen.getByLabelText(USERNAME);
    await userEvent.type(name, 'أنس');
    await userEvent.tab();
    expect(username).toHaveValue('ans');

    await userEvent.type(name, ' التجريبي');
    await userEvent.tab();
    expect(username).toHaveValue('ans.altjryby');

    await userEvent.clear(username);
    await userEvent.type(username, 'anas.t');
    await userEvent.clear(name);
    await userEvent.type(name, 'خالد سعيد');
    await userEvent.tab();
    expect(username).toHaveValue('anas.t');
  });

  it('offers the role to an admin (student by default) and not to a supervisor', () => {
    const { unmount } = setup({ viewerRole: 'admin' });
    expect(screen.getByRole('combobox', { name: 'الدور' })).toHaveTextContent('طالب');
    unmount();
    setup({ viewerRole: 'supervisor' });
    expect(screen.queryByRole('combobox', { name: 'الدور' })).not.toBeInTheDocument();
    expect(screen.queryByText('الدور')).not.toBeInTheDocument();
  });

  it('asks a student for the group, the joined date and tracking; preselects the only group there is', () => {
    setup({ viewerRole: 'supervisor' });
    expect(screen.getByRole('combobox', { name: 'المجموعة' })).toHaveTextContent('مجموعة الفجر');
    expect(screen.getByLabelText('تاريخ الانضمام')).toHaveValue('2026-11-30');
    expect(screen.getByRole('switch', { name: 'يُتابَع' })).toBeChecked();
    expect(screen.queryByLabelText(/البريد/)).not.toBeInTheDocument();
  });

  it('has no email field and puts «إنشاء الحساب» last', () => {
    setup();
    expect(screen.queryByRole('textbox', { name: /البريد/ })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="email"]')).toBeNull();
    expect(screen.getAllByRole('button').at(-1)).toHaveAccessibleName(SUBMIT);
  });

  it('sends the typed fields to createAccount', async () => {
    createAccount.mockResolvedValue({ ok: false, code: 'FAILED' });
    setup({ viewerRole: 'supervisor' });
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّرت العملية. تحقّق من الاتصال وحاول مرة أخرى.');
    const [previous, sent] = createAccount.mock.calls[0]! as [unknown, FormData];
    // Nothing from an earlier attempt travels back to the server.
    expect(previous).toBeNull();
    expect(sent.get('full_name')).toBe('أنس التجريبي');
    expect(sent.get('username')).toBe('ans.altjryby');
    expect(sent.get('group_id')).toBe(GROUP);
    expect(sent.get('joined_at')).toBe('2026-11-30');
    expect(sent.get('is_tracked')).toBe('true');
  });

  it('disables the submit button while the account is being created', async () => {
    let settle: (value: unknown) => void = () => {};
    createAccount.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    setup();
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    const busy = await screen.findByRole('button', { name: 'جارٍ الإنشاء…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(busy);
    expect(createAccount).toHaveBeenCalledTimes(1);
    // Settled, so React's pending async action does not hold back the next tests' transitions.
    settle({ ok: false, code: 'FAILED' });
    expect(await screen.findByRole('button', { name: SUBMIT })).toBeEnabled();
  });

  it('answers a second submission after a success with the same account, without calling the server again', async () => {
    createAccount.mockResolvedValue({ ok: true, profileId: PROFILE, username: 'ans.altjryby', password: 'rk47-mz29' });
    setup();
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    const form = screen.getByRole('button', { name: SUBMIT }).closest('form')!;
    // Two submissions queued before the first one answers (a double tap on a slow phone).
    form.requestSubmit();
    form.requestSubmit();
    expect(await screen.findByRole('dialog')).toHaveTextContent('rk47-mz29');
    expect(createAccount).toHaveBeenCalledTimes(1);
  });

  it('does not reset the form after an attempt (Radix selects would snap back to their first value)', async () => {
    createAccount.mockResolvedValue({ ok: false, code: 'USERNAME_TAKEN', fields: ['username'] });
    setup({ groups: [{ id: GROUP, name: 'مجموعة الفجر' }, { id: OTHER_GROUP, name: 'مجموعة العصر' }] });
    const form = screen.getByRole('button', { name: SUBMIT }).closest('form')!;
    const resets = vi.fn();
    form.addEventListener('reset', resets);
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    expect(await screen.findByText('اسم المستخدم هذا لحساب آخر. اختر غيره.')).toBeInTheDocument();
    expect(resets).not.toHaveBeenCalled();
  });

  it('puts USERNAME_TAKEN on the username field and keeps what was typed', async () => {
    createAccount.mockResolvedValue({ ok: false, code: 'USERNAME_TAKEN', fields: ['username'] });
    setup();
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    const error = await screen.findByText('اسم المستخدم هذا لحساب آخر. اختر غيره.');
    const username = screen.getByLabelText(USERNAME);
    expect(username).toHaveAttribute('aria-invalid', 'true');
    expect(username).toHaveAccessibleDescription(expect.stringContaining('اسم المستخدم هذا لحساب آخر. اختر غيره.'));
    expect(error).toHaveAttribute('role', 'alert');
    expect(username).toHaveValue('ans.altjryby');
    expect(screen.getByLabelText(NAME)).toHaveValue('أنس التجريبي');
  });

  it('on success shows the credentials once, and closing them opens the new account', async () => {
    createAccount.mockResolvedValue({ ok: true, profileId: PROFILE, username: 'ans.altjryby', password: 'rk47-mz29' });
    setup();
    await userEvent.type(screen.getByLabelText(NAME), 'أنس التجريبي');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('rk47-mz29')).toHaveAttribute('dir', 'ltr');
    expect(within(dialog).getByText('ans.altjryby')).toHaveAttribute('dir', 'ltr');
    expect(within(dialog).getByRole('button', { name: 'نسخ رسالة للطالب' })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'تم' }));
    expect(push).toHaveBeenCalledWith(`/students/${PROFILE}`);
    expect(screen.queryByText('rk47-mz29')).not.toBeInTheDocument();
  });
});
