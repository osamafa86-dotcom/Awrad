import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const rpc = vi.fn();
const update = vi.fn();
const eq = vi.fn();
const from = vi.fn();
const getCurrentProfile = vi.fn();
const revalidatePath = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ functions: { invoke }, rpc, from }),
  getCurrentProfile: () => getCurrentProfile(),
}));
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => revalidatePath(path) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { createAccount, deleteStudent, renameUser, resetPassword, updateStudent } from '@/actions/students';
import { studentErrorText } from '@/lib/students';

const GROUP = '22222222-2222-4222-8222-222222222222';
const STUDENT = '33333333-3333-4333-8333-333333333333';
const PASSWORD = 'rk47-mz29';

const admin = { id: 'a1', role: 'admin', isActive: true, fullName: 'المدير', groupId: null };
const supervisor = { ...admin, id: 's1', role: 'supervisor' };
const student = { ...admin, id: 'p1', role: 'student' };

const accountForm = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  data.set('full_name', 'طالب جديد');
  data.set('username', ' Anas.T ');
  data.set('role', 'student');
  data.set('group_id', GROUP);
  data.set('joined_at', '2026-11-01');
  data.set('is_tracked', 'true');
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

/** A FunctionsHttpError as supabase-js returns it: the function's Response in `context`. */
const httpError = (status: number, body: unknown) => ({
  name: 'FunctionsHttpError',
  message: 'Edge Function returned a non-2xx status code',
  context: new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
});

beforeEach(() => {
  vi.resetAllMocks();
  getCurrentProfile.mockResolvedValue(admin);
  from.mockReturnValue({ update });
  update.mockReturnValue({ eq });
});

describe('createAccount', () => {
  it('posts {action: create, …} to manage-user and returns the credentials without redirecting', async () => {
    invoke.mockResolvedValue({ data: { profile_id: STUDENT, username: 'anas.t', password: PASSWORD }, error: null });
    expect(await createAccount(null, accountForm())).toEqual({
      ok: true,
      profileId: STUDENT,
      username: 'anas.t',
      password: PASSWORD,
    });
    expect(invoke).toHaveBeenCalledWith('manage-user', {
      body: {
        action: 'create',
        full_name: 'طالب جديد',
        username: 'anas.t',
        role: 'student',
        group_id: GROUP,
        joined_at: '2026-11-01',
        is_tracked: true,
      },
    });
    expect(revalidatePath).toHaveBeenCalledWith('/students');
  });

  it("sends a supervisor's account as a student whatever role the form carries", async () => {
    getCurrentProfile.mockResolvedValue(supervisor);
    invoke.mockResolvedValue({ data: { profile_id: STUDENT, username: 'anas.t', password: PASSWORD }, error: null });
    expect((await createAccount(null, accountForm({ role: 'admin' }))).ok).toBe(true);
    expect(invoke.mock.calls[0]![1].body).toMatchObject({ action: 'create', role: 'student', group_id: GROUP });
  });

  it('lets an admin create a supervisor: no group, not tracked', async () => {
    invoke.mockResolvedValue({
      data: { profile_id: STUDENT, username: 'sup.new', password: 'ab23-cd45-ef67' },
      error: null,
    });
    await createAccount(null, accountForm({ role: 'supervisor', username: 'sup.new' }));
    expect(invoke).toHaveBeenCalledWith('manage-user', {
      body: { action: 'create', full_name: 'طالب جديد', username: 'sup.new', role: 'supervisor', group_id: null, is_tracked: false },
    });
  });

  it('refuses a student or an inactive account without calling the function', async () => {
    getCurrentProfile.mockResolvedValue(student);
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FORBIDDEN' });
    getCurrentProfile.mockResolvedValue({ ...admin, isActive: false });
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FORBIDDEN' });
    getCurrentProfile.mockResolvedValue(null);
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reports invalid fields without calling the function', async () => {
    expect(await createAccount(null, accountForm({ username: 'أنس' }))).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
      fields: ['username'],
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('turns a 409 into the USERNAME_TAKEN error on the username field', async () => {
    invoke.mockResolvedValue({ data: null, error: httpError(409, { code: 'USERNAME_TAKEN' }) });
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'USERNAME_TAKEN', fields: ['username'] });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    [403, { code: 'FORBIDDEN' }, 'FORBIDDEN'],
    [400, { code: 'INVALID_INPUT' }, 'INVALID_INPUT'],
    [500, { code: 'FAILED' }, 'FAILED'],
    [500, { code: 'SOMETHING_NEW' }, 'FAILED'],
    [401, { msg: 'Invalid JWT' }, 'FAILED'],
  ])('maps a %i %j answer to %s', async (status, body, code) => {
    invoke.mockResolvedValue({ data: null, error: httpError(status, body) });
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code });
  });

  it('maps an unreachable function, or a 200 without credentials, to FAILED', async () => {
    invoke.mockResolvedValue({ data: null, error: { name: 'FunctionsFetchError', message: 'Failed to send a request' } });
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FAILED' });
    invoke.mockRejectedValue(new Error('fetch failed'));
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FAILED' });
    invoke.mockResolvedValue({ data: { profile_id: STUDENT }, error: null });
    expect(await createAccount(null, accountForm())).toEqual({ ok: false, code: 'FAILED' });
  });
});

describe('resetPassword', () => {
  it('posts {action: reset_password, user_id} and returns the new password', async () => {
    getCurrentProfile.mockResolvedValue(supervisor);
    invoke.mockResolvedValue({ data: { username: 'anas.t', password: PASSWORD }, error: null });
    expect(await resetPassword(STUDENT)).toEqual({ ok: true, username: 'anas.t', password: PASSWORD });
    expect(invoke).toHaveBeenCalledWith('manage-user', { body: { action: 'reset_password', user_id: STUDENT } });
    // The lock line goes with the reset, and so does the overview's «طلاب لا يستطيعون الدخول» row.
    expect(revalidatePath).toHaveBeenCalledWith(`/students/${STUDENT}`);
    expect(revalidatePath).toHaveBeenCalledWith('/');
  });

  it('refuses an admin resetting their own password, and a student, without calling the function', async () => {
    expect(await resetPassword(admin.id)).toEqual({ ok: false, code: 'FORBIDDEN' });
    getCurrentProfile.mockResolvedValue(student);
    expect(await resetPassword(STUDENT)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('maps the function errors', async () => {
    invoke.mockResolvedValue({ data: null, error: httpError(403, { code: 'FORBIDDEN' }) });
    expect(await resetPassword(STUDENT)).toEqual({ ok: false, code: 'FORBIDDEN' });
    invoke.mockResolvedValue({ data: null, error: httpError(404, { code: 'NOT_FOUND' }) });
    expect(await resetPassword(STUDENT)).toEqual({ ok: false, code: 'NOT_FOUND' });
    invoke.mockResolvedValue({ data: { username: 'anas.t' }, error: null });
    expect(await resetPassword(STUDENT)).toEqual({ ok: false, code: 'FAILED' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('renameUser', () => {
  it('posts {action: set_username, user_id, username} with the normalized username', async () => {
    invoke.mockResolvedValue({ data: { username: 'anas.new' }, error: null });
    expect(await renameUser(STUDENT, '  Anas.New ')).toEqual({ ok: true, username: 'anas.new' });
    expect(invoke).toHaveBeenCalledWith('manage-user', {
      body: { action: 'set_username', user_id: STUDENT, username: 'anas.new' },
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/students/${STUDENT}`);
    expect(revalidatePath).toHaveBeenCalledWith('/students');
  });

  it('refuses an invalid username before calling, and puts a taken one on the field', async () => {
    expect(await renameUser(STUDENT, 'أنس')).toEqual({ ok: false, code: 'INVALID_INPUT', fields: ['username'] });
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockResolvedValue({ data: null, error: httpError(409, { code: 'USERNAME_TAKEN' }) });
    expect(await renameUser(STUDENT, 'anas.taken')).toEqual({
      ok: false,
      code: 'USERNAME_TAKEN',
      fields: ['username'],
    });
  });

  it('refuses a student without calling the function', async () => {
    getCurrentProfile.mockResolvedValue(student);
    expect(await renameUser(STUDENT, 'anas.new')).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('updateStudent', () => {
  const values = { full_name: 'خالد', group_id: GROUP, is_active: false, is_tracked: true, joined_at: '2026-10-01' };

  it('refuses a supervisor without touching the database', async () => {
    getCurrentProfile.mockResolvedValue(supervisor);
    expect(await updateStudent(STUDENT, values)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(from).not.toHaveBeenCalled();
  });

  it('updates the profile row and refreshes the student pages', async () => {
    eq.mockResolvedValue({ error: null });
    expect(await updateStudent(STUDENT, values)).toEqual({ ok: true });
    expect(from).toHaveBeenCalledWith('profiles');
    expect(update).toHaveBeenCalledWith(values);
    expect(eq).toHaveBeenCalledWith('id', STUDENT);
    expect(revalidatePath).toHaveBeenCalledWith(`/students/${STUDENT}`);
    expect(revalidatePath).toHaveBeenCalledWith('/students');
  });

  it('refuses an admin deactivating their own account, but lets them edit it', async () => {
    expect(await updateStudent(admin.id, values)).toEqual({ ok: false, code: 'SELF_FORBIDDEN' });
    expect(from).not.toHaveBeenCalled();
    eq.mockResolvedValue({ error: null });
    expect(await updateStudent(admin.id, { ...values, is_active: true })).toEqual({ ok: true });
  });

  it('reports invalid input and failed saves', async () => {
    expect(await updateStudent(STUDENT, { ...values, full_name: ' ' })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
      fields: ['full_name'],
    });
    eq.mockResolvedValue({ error: { code: '42501', message: 'FORBIDDEN' } });
    expect(await updateStudent(STUDENT, values)).toEqual({ ok: false, code: 'FORBIDDEN' });
    eq.mockResolvedValue({ error: { code: '23503', message: 'fk' } });
    expect(await updateStudent(STUDENT, values)).toEqual({ ok: false, code: 'SAVE_FAILED' });
  });
});

describe('deleteStudent', () => {
  it('refuses a supervisor', async () => {
    getCurrentProfile.mockResolvedValue(supervisor);
    expect(await deleteStudent(STUDENT)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('calls admin_delete_user and returns to the list', async () => {
    rpc.mockResolvedValue({ error: null });
    await expect(deleteStudent(STUDENT)).rejects.toThrow('REDIRECT /students');
    expect(rpc).toHaveBeenCalledWith('admin_delete_user', { p_user_id: STUDENT });
    expect(revalidatePath).toHaveBeenCalledWith('/students');
  });

  it('from the support inbox: stays there, refreshing the inbox, the list and the overview', async () => {
    rpc.mockResolvedValue({ error: null });
    expect(await deleteStudent(STUDENT, 'support')).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('admin_delete_user', { p_user_id: STUDENT });
    expect(revalidatePath).toHaveBeenCalledWith('/support');
    expect(revalidatePath).toHaveBeenCalledWith('/students');
    expect(revalidatePath).toHaveBeenCalledWith('/');
  });

  it('maps the RPC errors', async () => {
    rpc.mockResolvedValue({ error: { code: '42501', message: 'FORBIDDEN' } });
    expect(await deleteStudent(STUDENT)).toEqual({ ok: false, code: 'FORBIDDEN' });
    rpc.mockResolvedValue({ error: { code: 'XX000', message: 'boom' } });
    expect(await deleteStudent(STUDENT)).toEqual({ ok: false, code: 'DELETE_FAILED' });
  });
});

describe('studentErrorText', () => {
  it('has a message for every code and nothing for success', () => {
    expect(studentErrorText({ ok: false, code: 'USERNAME_TAKEN' })).toBe('اسم المستخدم هذا لحساب آخر. اختر غيره.');
    expect(studentErrorText({ ok: false, code: 'NOT_FOUND' })).toBe('هذا الحساب غير موجود.');
    expect(studentErrorText({ ok: true })).toBeNull();
    expect(studentErrorText(null)).toBeNull();
  });
});
