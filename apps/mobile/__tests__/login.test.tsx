import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import { Platform, StyleSheet } from 'react-native';

import Login from '../app/(auth)/login';
import { ar } from '../src/messages/ar';

const mockSignInWithPassword = jest.fn();
jest.mock('../src/lib/supabase', () => ({
  supabase: { auth: { signInWithPassword: (...a: unknown[]) => mockSignInWithPassword(...a) } },
}));
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), replace: (...a: unknown[]) => mockReplace(...a) },
}));

const INVALID = 'اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.';
const RATE_LIMITED = 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.';

async function fill(username: string, password: string) {
  await render(<Login />);
  await fireEvent.changeText(screen.getByLabelText(ar.auth.usernameLabel), username);
  await fireEvent.changeText(screen.getByLabelText(ar.auth.passwordLabel), password);
}
const press = () => fireEvent.press(screen.getByRole('button', { name: ar.auth.signIn }));

describe('login screen', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the app name with the system name under it (LOGIN-1, spec §11.1 m01)', async () => {
    await render(<Login />);
    expect(screen.getByText(ar.app.name)).toBeTruthy();
    expect(screen.getByText(ar.app.tagline)).toBeTruthy();
  });

  it('labels the two fields in Arabic', async () => {
    await render(<Login />);
    expect(ar.auth.usernameLabel).toBe('اسم المستخدم');
    expect(ar.auth.passwordLabel).toBe('كلمة المرور');
    expect(screen.getByLabelText('اسم المستخدم')).toBeTruthy();
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy();
  });

  it('keeps the username as typed: no capitalization, no autocorrect, username autofill, LTR', async () => {
    await render(<Login />);
    const field = screen.getByLabelText(ar.auth.usernameLabel);
    expect(field.props.autoCapitalize).toBe('none');
    expect(field.props.autoCorrect).toBe(false);
    expect(field.props.autoComplete).toBe('username');
    expect(field.props.textContentType).toBe('username');
    expect(JSON.stringify(field.props.style)).toContain('"writingDirection":"ltr"');
  });

  it('hides the password, and the toggle shows then hides it again', async () => {
    await render(<Login />);
    const field = () => screen.getByLabelText(ar.auth.passwordLabel);
    expect(field().props.secureTextEntry).toBe(true);
    expect(field().props.autoComplete).toBe('current-password');
    expect(field().props.textContentType).toBe('password');
    expect(JSON.stringify(field().props.style)).toContain('"writingDirection":"ltr"');
    // A toggle button: a constant label «إظهار» inside the constant name «إظهار كلمة المرور» (WCAG 2.5.3); the
    // checked state, also drawn as a tint, says the password shows.
    const toggle = () => screen.getByRole('button', { name: 'إظهار كلمة المرور' });
    const tint = () => StyleSheet.flatten(toggle().props.style).backgroundColor;
    expect(toggle().props.accessibilityState).toMatchObject({ checked: false });
    expect(within(toggle()).getByText('إظهار')).toBeTruthy();
    expect(tint()).toBe('transparent');
    await fireEvent.press(toggle());
    expect(field().props.secureTextEntry).toBe(false);
    expect(toggle().props.accessibilityState).toMatchObject({ checked: true });
    expect(within(toggle()).getByText('إظهار')).toBeTruthy();
    expect(tint()).not.toBe('transparent');
    expect(screen.queryByText(/إخفاء/)).toBeNull();
    await fireEvent.press(toggle());
    expect(field().props.secureTextEntry).toBe(true);
    expect(toggle().props.accessibilityState).toMatchObject({ checked: false });
    expect(tint()).toBe('transparent');
  });

  it('signs in with the typed username and password and leaves navigation to the session guard', async () => {
    mockSignInWithPassword.mockResolvedValue({ data: {}, error: null });
    await fill('  Anas.T ', ' rk47-mz29 ');
    await press();
    await waitFor(() => expect(mockSignInWithPassword).toHaveBeenCalled());
    expect(mockSignInWithPassword).toHaveBeenCalledWith({ email: 'anas.t@users.awrad.local', password: 'rk47-mz29' });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('signs in a username typed with Arabic-Indic digits', async () => {
    mockSignInWithPassword.mockResolvedValue({ data: {}, error: null });
    await fill('anas١٢', 'rk47-mz29');
    await press();
    await waitFor(() => expect(mockSignInWithPassword).toHaveBeenCalled());
    expect(mockSignInWithPassword.mock.calls[0]![0].email).toBe('anas12@users.awrad.local');
  });

  it('shows the exact wrong-credentials message', async () => {
    mockSignInWithPassword.mockResolvedValue({ data: {}, error: { name: 'AuthApiError', status: 400 } });
    await fill('anas.t', 'wrong-pass');
    await press();
    expect(await screen.findByText(INVALID)).toBeTruthy();
    expect(ar.auth.errors.INVALID).toBe(INVALID);
  });

  it('shows the same message for an invalid username without calling the server', async () => {
    await fill('أنس', 'rk47-mz29');
    await press();
    expect(await screen.findByText(INVALID)).toBeTruthy();
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  it('shows the exact rate-limit message for 429', async () => {
    mockSignInWithPassword.mockResolvedValue({ data: {}, error: { name: 'AuthApiError', status: 429 } });
    await fill('anas.t', 'rk47-mz29');
    await press();
    expect(await screen.findByText(RATE_LIMITED)).toBeTruthy();
    expect(ar.auth.errors.RATE_LIMITED).toBe(RATE_LIMITED);
  });

  it('shows the network and generic failures', async () => {
    mockSignInWithPassword.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await fill('anas.t', 'rk47-mz29');
    await press();
    expect(await screen.findByText(ar.auth.errors.NETWORK)).toBeTruthy();
    mockSignInWithPassword.mockResolvedValueOnce({ data: {}, error: { name: 'AuthApiError', status: 500 } });
    await press();
    expect(await screen.findByText(ar.auth.errors.FAILED)).toBeTruthy();
  });

  it('disables the button while the request is pending', async () => {
    let resolve!: (v: unknown) => void;
    mockSignInWithPassword.mockReturnValue(new Promise((r) => (resolve = r)));
    await fill('anas.t', 'rk47-mz29');
    await press();
    const button = await screen.findByRole('button', { name: ar.auth.signIn });
    expect(button.props['aria-disabled'] ?? button.props.accessibilityState?.disabled).toBeTruthy();
    await press();
    expect(mockSignInWithPassword).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ data: {}, error: null }));
  });

  it('shows the contact-the-supervisor footer', async () => {
    await render(<Login />);
    expect(screen.getByText(ar.auth.forgot)).toBeTruthy();
  });
});

/** The one site (spec §7.1): on web the dashboard's /login is the only sign-in page; native keeps this screen. */
describe('login screen on the one-site web', () => {
  type Win = { location?: unknown };
  const win = (globalThis as unknown as { window: Win }).window;
  const savedLocation = Object.getOwnPropertyDescriptor(win, 'location');
  const savedPreview = process.env.EXPO_PUBLIC_PREVIEW;
  let assign: jest.Mock;
  let replace: jest.Mock;
  const at = (search: string) =>
    Object.defineProperty(win, 'location', {
      configurable: true,
      value: { pathname: '/app/login', search, assign, replace },
    });

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.EXPO_PUBLIC_PREVIEW;
    jest.replaceProperty(Platform, 'OS', 'web');
    assign = jest.fn();
    replace = jest.fn();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (savedLocation) Object.defineProperty(win, 'location', savedLocation);
    else delete win.location;
    if (savedPreview === undefined) delete process.env.EXPO_PUBLIC_PREVIEW;
    else process.env.EXPO_PUBLIC_PREVIEW = savedPreview;
  });

  it('renders nothing and goes to the one sign-in page, keeping next, in this page\'s place in the history', async () => {
    at('?next=%2Fapp%2Fweekly');
    await render(<Login />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/login?next=%2Fapp%2Fweekly');
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByText(ar.auth.loginTitle)).toBeNull();
    expect(screen.queryByLabelText(ar.auth.usernameLabel)).toBeNull();
  });

  it('without a next it goes to /login', async () => {
    at('');
    await render(<Login />);
    expect(replace).toHaveBeenCalledWith('/login');
  });

  it('preview mode keeps the form (its screenshots), and goes nowhere', async () => {
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    at('');
    await render(<Login />);
    expect(screen.getByLabelText(ar.auth.usernameLabel)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
