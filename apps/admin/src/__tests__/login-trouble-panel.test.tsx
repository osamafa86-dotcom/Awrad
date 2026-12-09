import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const resetPassword = vi.fn();
vi.mock('@/actions/students', () => ({
  resetPassword: (...a: unknown[]) => resetPassword(...a),
}));

import { LoginTroublePanel, type LoginTroublePanelProps } from '@/components/overview/LoginTroublePanel';
import type { LoginTrouble } from '@/lib/loginTrouble';

const APP_URL = 'https://app.awrad.example';
const ANAS = '11111111-1111-4111-8111-111111111111';
const BILAL = '22222222-2222-4222-8222-222222222222';

const anas: LoginTrouble = {
  userId: ANAS,
  fullName: 'أنس التجريبي',
  username: 'anas.t',
  role: 'student',
  groupId: 'g1',
  requestedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  failures: 0,
  lockedUntil: null,
};
const bilal: LoginTrouble = {
  userId: BILAL,
  fullName: 'بلال',
  username: 'bilal.k',
  role: 'student',
  groupId: 'g1',
  requestedAt: null,
  failures: 10,
  lockedUntil: new Date(Date.now() + 10 * 60_000).toISOString(),
};

const TITLE = /^طلاب لا يستطيعون الدخول/;

beforeEach(() => {
  vi.resetAllMocks();
});

describe('LoginTroublePanel', () => {
  it('shows nothing while nobody is listed', () => {
    const { container } = render(<LoginTroublePanel rows={[]} appUrl={APP_URL} />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });

  it('says so in its place when the list could not be read', () => {
    render(<LoginTroublePanel rows={null} appUrl={APP_URL} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'تعذّر تحميل قائمة الطلاب الذين لا يستطيعون الدخول. أعد تحميل الصفحة.',
    );
  });

  it('is a region titled with the count, one row per person in the given order', () => {
    render(<LoginTroublePanel rows={[anas, bilal]} appUrl={APP_URL} />);
    const panel = screen.getByRole('region', { name: TITLE });
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('طلاب لا يستطيعون الدخول ⁦(2)⁩');
    expect(panel).toHaveTextContent(
      'تأكّد أن الطالب هو من طلب (اتصل به أو راسله)، ثم أعد تعيين كلمة المرور وأرسل له الرسالة الجاهزة.',
    );
    const rows = within(panel)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement?.parentElement === panel);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('أنس التجريبي');
    expect(rows[1]).toHaveTextContent('بلال');
  });

  it('links the name to the student page and shows the username left to right', () => {
    render(<LoginTroublePanel rows={[anas]} appUrl={APP_URL} />);
    expect(screen.getByRole('link', { name: 'أنس التجريبي' })).toHaveAttribute('href', `/students/${ANAS}`);
    expect(screen.getByText('anas.t')).toHaveAttribute('dir', 'ltr');
  });

  it('lists the reasons: the request with its moment, the wrong passwords, the lock’s end', () => {
    render(<LoginTroublePanel rows={[anas, bilal]} appUrl={APP_URL} />);
    const [first, second] = screen.getAllByRole('list', { name: 'السبب' });
    expect(
      within(first!)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringMatching(/^طلب إعادة تعيين · (اليوم|أمس) \d{2}:\d{2}$/)]);
    expect(
      within(second!)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['محاولات خاطئة: ⁦10⁩', expect.stringMatching(/^مقفل حتى \d{2}:\d{2}$/)]);
  });

  it('gives each row the reset, told apart by the name it is described by', () => {
    render(<LoginTroublePanel rows={[anas, bilal]} appUrl={APP_URL} />);
    const buttons = screen.getAllByRole('button', { name: 'إعادة تعيين كلمة المرور' });
    expect(buttons.map((button) => button.getAttribute('aria-describedby'))).toEqual([
      screen.getByRole('link', { name: 'أنس التجريبي' }).id,
      screen.getByRole('link', { name: 'بلال' }).id,
    ]);
    expect(buttons[0]).toHaveAccessibleDescription('أنس التجريبي');
  });

  it('resets through the same confirmation, and keeps the new password and its link when the row goes', async () => {
    const user = userEvent.setup();
    resetPassword.mockResolvedValue({ ok: true, username: 'anas.t', password: 'rk47-mz29' });
    const { rerender } = render(<LoginTroublePanel rows={[anas]} appUrl={APP_URL} />);
    await resetFromRow(user, 'أنس التجريبي');
    expect(resetPassword).toHaveBeenCalledWith(ANAS);

    // revalidatePath('/') re-renders the overview without the row (and without the panel, the row being the last);
    // with nobody listed the page no longer reads the student app's address.
    rerender(<LoginTroublePanel rows={[]} appUrl={null} />);
    expect(screen.queryByRole('region', { name: TITLE })).not.toBeInTheDocument();
    const shown = screen.getByRole('dialog', { name: 'كلمة المرور الجديدة' });
    expect(within(shown).getByText('rk47-mz29')).toBeInTheDocument();
    await user.click(within(shown).getByRole('button', { name: 'نسخ رسالة للطالب' }));
    expect(await navigator.clipboard.readText()).toContain(`الرابط: ${APP_URL}`);
    await user.click(within(shown).getByRole('button', { name: 'تم' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('rk47-mz29')).not.toBeInTheDocument();
  });

  it('after the dialog, focus goes to the panel’s heading while others are still listed', async () => {
    const user = userEvent.setup();
    resetPassword.mockResolvedValue({ ok: true, username: 'anas.t', password: 'rk47-mz29' });
    const { rerender } = render(<Overview rows={[anas, bilal]} appUrl={APP_URL} />);
    await resetFromRow(user, 'أنس التجريبي');
    rerender(<Overview rows={[bilal]} appUrl={APP_URL} />);
    await user.click(screen.getByRole('button', { name: 'تم' }));
    const heading = screen.getByRole('heading', { level: 2, name: TITLE });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveTextContent('⁦(1)⁩');
  });

  it('after the dialog, focus goes to the page’s h1 once the panel is gone: never to <body>', async () => {
    const user = userEvent.setup();
    resetPassword.mockResolvedValue({ ok: true, username: 'anas.t', password: 'rk47-mz29' });
    const { rerender } = render(<Overview rows={[anas]} appUrl={APP_URL} />);
    await resetFromRow(user, 'أنس التجريبي');
    rerender(<Overview rows={[]} appUrl={null} />);
    await user.click(screen.getByRole('button', { name: 'تم' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(document.body).not.toHaveFocus();
  });
});

/** The overview's frame as the page draws it: its focusable h1 above the panel. */
function Overview(props: LoginTroublePanelProps) {
  return (
    <main>
      <h1 tabIndex={-1}>نظرة عامة</h1>
      <LoginTroublePanel {...props} />
    </main>
  );
}

/** «إعادة تعيين كلمة المرور» in `name`'s row, confirmed; waits for the new password. */
async function resetFromRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  const row = screen
    .getAllByRole('listitem')
    .find((item) => within(item).queryByRole('link', { name }) !== null)!;
  await user.click(within(row).getByRole('button', { name: 'إعادة تعيين كلمة المرور' }));
  const confirm = screen.getByRole('dialog', { name: `إعادة تعيين كلمة مرور «${name}»؟` });
  await user.click(within(confirm).getByRole('button', { name: 'إعادة التعيين' }));
  await screen.findByRole('dialog', { name: 'كلمة المرور الجديدة' });
}
