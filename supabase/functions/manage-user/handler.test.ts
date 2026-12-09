import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleManage, type Caller, type ManageDeps, type Target } from './handler';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN2_ID = '12121212-1212-4121-8121-121212121212';
const SUP_ID = '22222222-2222-4222-8222-222222222222';
const SUP2_ID = '23232323-2323-4232-8232-232323232323';
const STU_G1 = '44444444-4444-4444-8444-444444444444';
const STU_G2 = '45454545-4545-4454-8454-454545454545';
const STU_NO_GROUP = '46464646-4646-4464-8464-464646464646';
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';
const NEW_ID = '33333333-3333-4333-8333-333333333333';
const G1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const G2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// What the fake generatePassword hands out, per kind.
const STUDENT_PASSWORD = 'rk47-mz29';
const STAFF_PASSWORD = 'rk47-mz29-qe83';

const admin: Caller = { id: ADMIN_ID, role: 'admin', isActive: true, supervisedGroupIds: [] };
const supervisor: Caller = {
  id: SUP_ID,
  role: 'supervisor',
  isActive: true,
  supervisedGroupIds: [G1],
};
const student: Caller = { id: STU_G1, role: 'student', isActive: true, supervisedGroupIds: [] };

const TARGETS: Target[] = [
  { id: ADMIN_ID, role: 'admin', groupId: null, username: 'sheikh' },
  { id: ADMIN2_ID, role: 'admin', groupId: null, username: 'admin2' },
  { id: SUP_ID, role: 'supervisor', groupId: null, username: 'sup1' },
  // a supervisor whose own profile sits in the caller's group: the role rule, not the group, refuses it
  { id: SUP2_ID, role: 'supervisor', groupId: G1, username: 'sup2' },
  { id: STU_G1, role: 'student', groupId: G1, username: 'anas.t' },
  { id: STU_G2, role: 'student', groupId: G2, username: 'sara' },
  { id: STU_NO_GROUP, role: 'student', groupId: null, username: 'legacy-3' },
];

const createBody = (role: string, groupId: string | null, extra: Record<string, unknown> = {}) => ({
  action: 'create',
  full_name: ' طالب جديد ',
  username: 'new.student',
  role,
  group_id: groupId,
  ...extra,
});
const resetBody = (userId: string) => ({ action: 'reset_password', user_id: userId });
const renameBody = (userId: string, username = 'new.name') => ({
  action: 'set_username',
  user_id: userId,
  username,
});

function fakeDeps() {
  return {
    caller: vi.fn<ManageDeps['caller']>().mockResolvedValue(admin),
    target: vi
      .fn<ManageDeps['target']>()
      .mockImplementation(async (id) => TARGETS.find((t) => t.id === id) ?? null),
    usernameTaken: vi.fn<ManageDeps['usernameTaken']>().mockResolvedValue(false),
    insertInvitation: vi.fn<ManageDeps['insertInvitation']>().mockResolvedValue('inv-1'),
    deleteInvitation: vi.fn<ManageDeps['deleteInvitation']>().mockResolvedValue(undefined),
    createAuthUser: vi
      .fn<ManageDeps['createAuthUser']>()
      .mockResolvedValue({ ok: true, id: NEW_ID }),
    updateAuthUser: vi.fn<ManageDeps['updateAuthUser']>().mockResolvedValue(true),
    setProfileUsername: vi.fn<ManageDeps['setProfileUsername']>().mockResolvedValue(true),
    revokeSessions: vi.fn<ManageDeps['revokeSessions']>().mockResolvedValue(undefined),
    clearLoginFailures: vi.fn<ManageDeps['clearLoginFailures']>().mockResolvedValue(undefined),
    resolveResetRequests: vi.fn<ManageDeps['resolveResetRequests']>().mockResolvedValue(undefined),
    audit: vi.fn<ManageDeps['audit']>().mockResolvedValue(undefined),
    generatePassword: vi
      .fn<ManageDeps['generatePassword']>()
      .mockImplementation((kind) => (kind === 'student' ? STUDENT_PASSWORD : STAFF_PASSWORD)),
  };
}

let deps: ReturnType<typeof fakeDeps>;
beforeEach(() => {
  deps = fakeDeps();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function expectNoWrites() {
  expect(deps.insertInvitation).not.toHaveBeenCalled();
  expect(deps.createAuthUser).not.toHaveBeenCalled();
  expect(deps.updateAuthUser).not.toHaveBeenCalled();
  expect(deps.setProfileUsername).not.toHaveBeenCalled();
  expect(deps.revokeSessions).not.toHaveBeenCalled();
  expect(deps.clearLoginFailures).not.toHaveBeenCalled();
  expect(deps.resolveResetRequests).not.toHaveBeenCalled();
  expect(deps.audit).not.toHaveBeenCalled();
}

/** Every argument any audit call received, serialized: what would land in audit_log. */
const auditText = () => JSON.stringify(deps.audit.mock.calls);

const CODE: Record<number, string> = {
  400: 'INVALID_INPUT',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'USERNAME_TAKEN',
  500: 'FAILED',
};

describe('handleManage — rights (spec §7.3)', () => {
  it.each([
    ['an admin creates a student in any group', admin, createBody('student', G2), 200],
    ['an admin creates a supervisor', admin, createBody('supervisor', null), 200],
    ['an admin creates an admin', admin, createBody('admin', null), 200],
    ['a supervisor creates a student in their group', supervisor, createBody('student', G1), 200],
    ['a supervisor creates a student in another group', supervisor, createBody('student', G2), 403],
    ['a supervisor creates a supervisor', supervisor, createBody('supervisor', G1), 403],
    ['a supervisor creates an admin', supervisor, createBody('admin', null), 403],
    ['a student creates a student', student, createBody('student', G1), 403],
    ['an inactive admin creates', { ...admin, isActive: false }, createBody('student', G1), 403],
    ['a caller without a session creates', null, createBody('student', G1), 403],

    ['a supervisor resets a student in their group', supervisor, resetBody(STU_G1), 200],
    ['a supervisor resets a student in another group', supervisor, resetBody(STU_G2), 403],
    ['a supervisor resets a student without a group', supervisor, resetBody(STU_NO_GROUP), 403],
    ['a supervisor resets a supervisor', supervisor, resetBody(SUP2_ID), 403],
    ['a supervisor resets themself', supervisor, resetBody(SUP_ID), 403],
    ['a supervisor resets an admin', supervisor, resetBody(ADMIN_ID), 403],
    [
      'an inactive supervisor resets a student in their group',
      { ...supervisor, isActive: false },
      resetBody(STU_G1),
      403,
    ],
    ['an admin resets themself', admin, resetBody(ADMIN_ID), 403],
    ['an admin resets a student', admin, resetBody(STU_G2), 200],
    ['an admin resets a supervisor', admin, resetBody(SUP2_ID), 200],
    ['an admin resets another admin', admin, resetBody(ADMIN2_ID), 200],
    ['a student resets themself', student, resetBody(STU_G1), 403],
    ['an admin resets an unknown user', admin, resetBody(UNKNOWN_ID), 404],

    ['a supervisor renames a student in their group', supervisor, renameBody(STU_G1), 200],
    ['a supervisor renames a student in another group', supervisor, renameBody(STU_G2), 403],
    ['a supervisor renames a supervisor', supervisor, renameBody(SUP2_ID), 403],
    ['a supervisor renames themself', supervisor, renameBody(SUP_ID), 403],
    ['an admin renames themself', admin, renameBody(ADMIN_ID), 200],
    ['an admin renames a supervisor', admin, renameBody(SUP2_ID), 200],
    ['a student renames themself', student, renameBody(STU_G1), 403],
    ['an admin renames an unknown user', admin, renameBody(UNKNOWN_ID), 404],
  ] as const)('%s → %i', async (_name, caller, body, status) => {
    deps.caller.mockResolvedValue(caller);
    const res = await handleManage(body, deps);
    expect(res.status).toBe(status);
    if (status !== 200) {
      expect(res.body).toEqual({ code: CODE[status] });
      expectNoWrites();
    }
  });

  it.each([
    ['a caller without a session', null],
    ['an inactive admin', { ...admin, isActive: false }],
    ['a student', student],
  ] as const)('refuses %s before reading the body: 403, not 400', async (_name, caller) => {
    deps.caller.mockResolvedValue(caller);
    expect(await handleManage({ action: 'nonsense' }, deps)).toEqual({
      status: 403,
      body: { code: 'FORBIDDEN' },
    });
    expect(deps.target).not.toHaveBeenCalled();
    expect(deps.usernameTaken).not.toHaveBeenCalled();
  });
});

describe('handleManage — input', () => {
  it('normalizes the typed username: "  Anas.T " is anas.t', async () => {
    const res = await handleManage(createBody('student', G1, { username: '  Anas.T ' }), deps);
    expect(res).toEqual({
      status: 200,
      body: { profile_id: NEW_ID, username: 'anas.t', password: STUDENT_PASSWORD },
    });
    expect(deps.usernameTaken).toHaveBeenCalledWith('anas.t');
    expect(deps.createAuthUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'anas.t@users.awrad.local' }),
    );
  });

  it('maps Arabic-Indic digits in the username to ASCII: anas١٢ is anas12', async () => {
    const res = await handleManage(renameBody(STU_G1, 'anas١٢'), deps);
    expect(res).toEqual({ status: 200, body: { username: 'anas12' } });
    expect(deps.setProfileUsername).toHaveBeenCalledWith(STU_G1, 'anas12');
  });

  it.each([
    ['no body', null],
    ['an array', [resetBody(STU_G1)]],
    ['no action', { user_id: STU_G1 }],
    ['an unknown action', { action: 'delete', user_id: STU_G1 }],
    ['an Arabic username', createBody('student', G1, { username: 'أنس' })],
    ['a username of two characters', createBody('student', G1, { username: 'ab' })],
    ['a username with a space inside', createBody('student', G1, { username: 'anas t' })],
    ['a username that starts with a dot', createBody('student', G1, { username: '.anas' })],
    ['a username that is not a string', createBody('student', G1, { username: 42 })],
    ['a student without group_id', createBody('student', null)],
    ['a student with group_id missing', { ...createBody('student', G1), group_id: undefined }],
    ['an empty name', createBody('student', G1, { full_name: '   ' })],
    ['an unknown role', createBody('owner', null)],
    ['a group that is not a uuid', createBody('student', 'g1')],
    ['an impossible joined_at', createBody('student', G1, { joined_at: '2026-02-30' })],
    ['a joined_at in another format', createBody('student', G1, { joined_at: '01/11/2026' })],
    ['a non-boolean is_tracked', createBody('student', G1, { is_tracked: 'yes' })],
    ['a reset without user_id', { action: 'reset_password' }],
    ['a reset whose user_id is not a uuid', resetBody('anas.t')],
    ['a rename without user_id', { action: 'set_username', username: 'new.name' }],
    ['a rename to an invalid username', renameBody(STU_G1, 'أنس')],
  ])('rejects %s (400 INVALID_INPUT)', async (_name, body) => {
    expect(await handleManage(body, deps)).toEqual({
      status: 400,
      body: { code: 'INVALID_INPUT' },
    });
    expect(deps.usernameTaken).not.toHaveBeenCalled();
    expect(deps.target).not.toHaveBeenCalled();
    expectNoWrites();
  });
});

describe('handleManage — create', () => {
  const body = createBody('student', G1, {
    username: 'Anas.T',
    joined_at: '2026-11-01',
    is_tracked: true,
  });

  it('creates the account: the invitation first, then the auth user with the generated password, then the audit row', async () => {
    expect(await handleManage(body, deps)).toEqual({
      status: 200,
      body: { profile_id: NEW_ID, username: 'anas.t', password: STUDENT_PASSWORD },
    });
    expect(deps.insertInvitation).toHaveBeenCalledWith({
      email: 'anas.t@users.awrad.local',
      full_name: 'طالب جديد',
      role: 'student',
      group_id: G1,
      joined_at: '2026-11-01',
      is_tracked: true,
      invited_by: ADMIN_ID,
    });
    expect(deps.createAuthUser).toHaveBeenCalledWith({
      email: 'anas.t@users.awrad.local',
      password: STUDENT_PASSWORD,
      full_name: 'طالب جديد',
      invitationId: 'inv-1',
    });
    expect(deps.audit).toHaveBeenCalledWith({
      actorId: ADMIN_ID,
      action: 'user.create',
      targetId: NEW_ID,
      diff: { username: 'anas.t', role: 'student', group_id: G1 },
    });
    // the invitation exists before the user, so the handle_new_user trigger builds the profile from it
    expect(deps.insertInvitation.mock.invocationCallOrder[0]!).toBeLessThan(
      deps.createAuthUser.mock.invocationCallOrder[0]!,
    );
    expect(deps.deleteInvitation).not.toHaveBeenCalled();
  });

  it('binds the auth user to the invitation it just wrote, not to whichever is newest for the address', async () => {
    deps.insertInvitation.mockResolvedValue('inv-42');
    await handleManage(body, deps);
    expect(deps.createAuthUser).toHaveBeenCalledTimes(1);
    expect(deps.createAuthUser.mock.calls[0]![0].invitationId).toBe('inv-42');
  });

  it('keeps the password out of the audit row', async () => {
    await handleManage(body, deps);
    expect(deps.audit).toHaveBeenCalledTimes(1);
    expect(auditText()).not.toContain(STUDENT_PASSWORD);
  });

  it('leaves joined_at and is_tracked to the column defaults when they are omitted', async () => {
    await handleManage(createBody('supervisor', null), deps);
    const row = deps.insertInvitation.mock.calls[0]![0];
    expect(row).not.toHaveProperty('joined_at');
    expect(row).not.toHaveProperty('is_tracked');
  });

  it.each([
    ['student', createBody('student', G1), 'student', STUDENT_PASSWORD],
    ['supervisor', createBody('supervisor', null), 'staff', STAFF_PASSWORD],
    ['admin', createBody('admin', null), 'staff', STAFF_PASSWORD],
  ] as const)(
    'generates a %s account the %s-length password',
    async (_role, req, kind, password) => {
      const res = await handleManage(req, deps);
      expect(deps.generatePassword).toHaveBeenCalledTimes(1);
      expect(deps.generatePassword).toHaveBeenCalledWith(kind);
      expect(res.body).toMatchObject({ password });
    },
  );

  it('answers 409 USERNAME_TAKEN for a taken username without writing anything', async () => {
    deps.usernameTaken.mockResolvedValue(true);
    expect(await handleManage(body, deps)).toEqual({
      status: 409,
      body: { code: 'USERNAME_TAKEN' },
    });
    expect(deps.insertInvitation).not.toHaveBeenCalled();
    expect(deps.createAuthUser).not.toHaveBeenCalled();
  });

  it('answers 409 USERNAME_TAKEN when the auth user turns out taken, and withdraws the invitation', async () => {
    deps.createAuthUser.mockResolvedValue({ ok: false, reason: 'TAKEN' });
    expect(await handleManage(body, deps)).toEqual({
      status: 409,
      body: { code: 'USERNAME_TAKEN' },
    });
    expect(deps.deleteInvitation).toHaveBeenCalledWith('inv-1');
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('answers 500 FAILED when the auth user cannot be created, and withdraws the invitation', async () => {
    deps.createAuthUser.mockResolvedValue({ ok: false, reason: 'FAILED' });
    expect(await handleManage(body, deps)).toEqual({ status: 500, body: { code: 'FAILED' } });
    expect(deps.deleteInvitation).toHaveBeenCalledWith('inv-1');
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('treats a thrown auth-user creation as FAILED and still withdraws the invitation', async () => {
    deps.createAuthUser.mockRejectedValue(new Error('network down'));
    deps.deleteInvitation.mockRejectedValue(new Error('db down'));
    expect(await handleManage(body, deps)).toEqual({ status: 500, body: { code: 'FAILED' } });
    expect(deps.deleteInvitation).toHaveBeenCalledWith('inv-1');
  });

  it('answers 500 FAILED when the invitation cannot be recorded, before any auth user exists', async () => {
    deps.insertInvitation.mockRejectedValue(new Error('db down'));
    expect(await handleManage(body, deps)).toEqual({ status: 500, body: { code: 'FAILED' } });
    expect(deps.createAuthUser).not.toHaveBeenCalled();
  });

  it('still hands over the password when only the audit row fails: the account exists either way', async () => {
    deps.audit.mockRejectedValue(new Error('db down'));
    expect(await handleManage(body, deps)).toEqual({
      status: 200,
      body: { profile_id: NEW_ID, username: 'anas.t', password: STUDENT_PASSWORD },
    });
  });

  it('records the supervisor as the inviter of a student in their group', async () => {
    deps.caller.mockResolvedValue(supervisor);
    await handleManage(createBody('student', G1), deps);
    expect(deps.insertInvitation).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'student', group_id: G1, invited_by: SUP_ID }),
    );
    expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ actorId: SUP_ID }));
  });
});

describe('handleManage — reset_password', () => {
  it('sets the new password and the internal address, then ends the sessions, clears the lock, and closes the request', async () => {
    deps.caller.mockResolvedValue(supervisor);
    expect(await handleManage(resetBody(STU_G1), deps)).toEqual({
      status: 200,
      body: { username: 'anas.t', password: STUDENT_PASSWORD },
    });
    expect(deps.updateAuthUser).toHaveBeenCalledTimes(1);
    expect(deps.updateAuthUser).toHaveBeenCalledWith(STU_G1, {
      password: STUDENT_PASSWORD,
      email: 'anas.t@users.awrad.local',
    });
    expect(deps.revokeSessions).toHaveBeenCalledTimes(1);
    expect(deps.revokeSessions).toHaveBeenCalledWith(STU_G1);
    expect(deps.clearLoginFailures).toHaveBeenCalledTimes(1);
    expect(deps.clearLoginFailures).toHaveBeenCalledWith(STU_G1);
    const update = deps.updateAuthUser.mock.invocationCallOrder[0]!;
    const revoke = deps.revokeSessions.mock.invocationCallOrder[0]!;
    const clear = deps.clearLoginFailures.mock.invocationCallOrder[0]!;
    expect(deps.resolveResetRequests).toHaveBeenCalledTimes(1);
    expect(deps.resolveResetRequests).toHaveBeenCalledWith(STU_G1);
    const resolve = deps.resolveResetRequests.mock.invocationCallOrder[0]!;
    expect(update).toBeLessThan(revoke);
    expect(revoke).toBeLessThan(clear);
    expect(clear).toBeLessThan(resolve);
  });

  it('moves a legacy address to the internal one for the stored username', async () => {
    await handleManage(resetBody(STU_NO_GROUP), deps);
    expect(deps.updateAuthUser).toHaveBeenCalledWith(STU_NO_GROUP, {
      password: STUDENT_PASSWORD,
      email: 'legacy-3@users.awrad.local',
    });
  });

  it('gives staff the staff-length password', async () => {
    const res = await handleManage(resetBody(SUP2_ID), deps);
    expect(deps.generatePassword).toHaveBeenCalledWith('staff');
    expect(res.body).toEqual({ username: 'sup2', password: STAFF_PASSWORD });
  });

  it('audits the reset without the password', async () => {
    await handleManage(resetBody(STU_G2), deps);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: ADMIN_ID,
        action: 'user.password_reset',
        targetId: STU_G2,
      }),
    );
    expect(auditText()).not.toContain(STUDENT_PASSWORD);
  });

  it('answers 500 FAILED when the password cannot be set, and neither ends sessions nor clears the lock', async () => {
    deps.updateAuthUser.mockResolvedValue(false);
    expect(await handleManage(resetBody(STU_G1), deps)).toEqual({
      status: 500,
      body: { code: 'FAILED' },
    });
    expect(deps.revokeSessions).not.toHaveBeenCalled();
    expect(deps.clearLoginFailures).not.toHaveBeenCalled();
    expect(deps.resolveResetRequests).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('answers 500 FAILED, without the password, when the sessions cannot be ended', async () => {
    deps.revokeSessions.mockRejectedValue(new Error('permission denied for table sessions'));
    expect(await handleManage(resetBody(STU_G1), deps)).toEqual({
      status: 500,
      body: { code: 'FAILED' },
    });
    expect(deps.clearLoginFailures).not.toHaveBeenCalled();
    expect(deps.resolveResetRequests).not.toHaveBeenCalled();
  });

  it('still hands over the password, and audits, when only closing the request fails', async () => {
    deps.resolveResetRequests.mockRejectedValue(new Error('password_reset_requests delete failed'));
    expect(await handleManage(resetBody(STU_G1), deps)).toEqual({
      status: 200,
      body: { username: 'anas.t', password: STUDENT_PASSWORD },
    });
    expect(deps.revokeSessions).toHaveBeenCalledWith(STU_G1);
    expect(deps.clearLoginFailures).toHaveBeenCalledWith(STU_G1);
    expect(deps.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.password_reset', targetId: STU_G1 }));
  });

  it('still hands over the password when only the audit row fails', async () => {
    deps.audit.mockRejectedValue(new Error('db down'));
    expect(await handleManage(resetBody(STU_G1), deps)).toEqual({
      status: 200,
      body: { username: 'anas.t', password: STUDENT_PASSWORD },
    });
  });
});

describe('handleManage — set_username', () => {
  it('moves the auth address first, then the profile, and audits from/to', async () => {
    expect(await handleManage(renameBody(STU_G1, ' Anas.Taha '), deps)).toEqual({
      status: 200,
      body: { username: 'anas.taha' },
    });
    expect(deps.usernameTaken).toHaveBeenCalledWith('anas.taha', STU_G1);
    expect(deps.updateAuthUser).toHaveBeenCalledTimes(1);
    expect(deps.updateAuthUser).toHaveBeenCalledWith(STU_G1, {
      email: 'anas.taha@users.awrad.local',
    });
    expect(deps.setProfileUsername).toHaveBeenCalledWith(STU_G1, 'anas.taha');
    expect(deps.updateAuthUser.mock.invocationCallOrder[0]!).toBeLessThan(
      deps.setProfileUsername.mock.invocationCallOrder[0]!,
    );
    expect(deps.audit).toHaveBeenCalledWith({
      actorId: ADMIN_ID,
      action: 'user.username_change',
      targetId: STU_G1,
      diff: { from: 'anas.t', to: 'anas.taha' },
    });
    // a rename does not touch the password or the sessions
    expect(deps.generatePassword).not.toHaveBeenCalled();
    expect(deps.revokeSessions).not.toHaveBeenCalled();
  });

  it('answers 409 USERNAME_TAKEN for a username another account holds, and changes nothing', async () => {
    deps.usernameTaken.mockResolvedValue(true);
    expect(await handleManage(renameBody(STU_G1), deps)).toEqual({
      status: 409,
      body: { code: 'USERNAME_TAKEN' },
    });
    expectNoWrites();
  });

  it('restores the old address and answers 500 FAILED when the profile cannot be renamed', async () => {
    deps.setProfileUsername.mockResolvedValue(false);
    expect(await handleManage(renameBody(STU_G1), deps)).toEqual({
      status: 500,
      body: { code: 'FAILED' },
    });
    expect(deps.updateAuthUser).toHaveBeenCalledTimes(2);
    expect(deps.updateAuthUser).toHaveBeenNthCalledWith(1, STU_G1, {
      email: 'new.name@users.awrad.local',
    });
    expect(deps.updateAuthUser).toHaveBeenNthCalledWith(2, STU_G1, {
      email: 'anas.t@users.awrad.local',
    });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('answers 500 FAILED and leaves the profile alone when the auth address cannot be moved', async () => {
    deps.updateAuthUser.mockResolvedValue(false);
    expect(await handleManage(renameBody(STU_G1), deps)).toEqual({
      status: 500,
      body: { code: 'FAILED' },
    });
    expect(deps.setProfileUsername).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('answers 200 without writing anything when the username is unchanged', async () => {
    expect(await handleManage(renameBody(STU_G1, 'ANAS.T'), deps)).toEqual({
      status: 200,
      body: { username: 'anas.t' },
    });
    expectNoWrites();
  });
});

describe('handleManage — failures', () => {
  it.each([
    ['the caller lookup', 'caller'],
    ['the target lookup', 'target'],
    ['the username check', 'usernameTaken'],
  ] as const)('answers 500 FAILED, and does not throw, when %s fails', async (_name, dep) => {
    deps[dep].mockRejectedValue(new Error('db down'));
    const body = dep === 'usernameTaken' ? createBody('student', G1) : resetBody(STU_G1);
    expect(await handleManage(body, deps)).toEqual({ status: 500, body: { code: 'FAILED' } });
    expectNoWrites();
  });

  it('writes nothing to the console: not the body, not the password', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    await handleManage(createBody('student', G1), deps);
    await handleManage(resetBody(STU_G1), deps);
    deps.createAuthUser.mockResolvedValue({ ok: false, reason: 'FAILED' });
    await handleManage(createBody('student', G1), deps);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
