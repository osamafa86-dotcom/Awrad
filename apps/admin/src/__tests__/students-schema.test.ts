import { describe, expect, it } from 'vitest';

import { parseCreateAccountForm, parseStudentUpdate } from '@/lib/students';

const GROUP = '22222222-2222-4222-8222-222222222222';
const TODAY = '2026-11-26';
const asAdmin = { today: TODAY, callerRole: 'admin' } as const;
const asSupervisor = { today: TODAY, callerRole: 'supervisor' } as const;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const student = { full_name: 'أنس التجريبي', username: 'anas.t', group_id: GROUP };

describe('parseCreateAccountForm', () => {
  it('normalizes the typed username (trim, lowercase) and keeps the chosen values', () => {
    const result = parseCreateAccountForm(
      form({
        full_name: ' طالب جديد ',
        username: '  Anas.T ',
        role: 'student',
        group_id: GROUP,
        joined_at: '2026-11-01',
        is_tracked: 'false',
      }),
      asAdmin,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        full_name: 'طالب جديد',
        username: 'anas.t',
        role: 'student',
        group_id: GROUP,
        joined_at: '2026-11-01',
        is_tracked: false,
      },
    });
  });

  it('maps Arabic-Indic digits in the username to ASCII', () => {
    const result = parseCreateAccountForm(form({ ...student, username: 'anas١٢' }), asAdmin);
    expect(result.ok && result.value.username).toBe('anas12');
  });

  it('refuses a username that is not Latin letters, digits and . _ - (3 to 30)', () => {
    expect(parseCreateAccountForm(form({ ...student, username: 'أنس' }), asAdmin)).toEqual({
      ok: false,
      fields: ['username'],
    });
    expect(parseCreateAccountForm(form({ ...student, username: 'ab' }), asAdmin)).toEqual({
      ok: false,
      fields: ['username'],
    });
    expect(parseCreateAccountForm(form({ ...student, username: '' }), asAdmin)).toEqual({
      ok: false,
      fields: ['username'],
    });
  });

  it("parses a supervisor's form as a student whatever role it sends", () => {
    const result = parseCreateAccountForm(form({ ...student, role: 'admin' }), asSupervisor);
    expect(result.ok && result.value.role).toBe('student');
    expect(result.ok && result.value.group_id).toBe(GROUP);
  });

  it('lets an admin create a supervisor or an admin: no group, not tracked, joined today by default', () => {
    for (const role of ['supervisor', 'admin'] as const) {
      // A group or a tracking toggle left in the form is ignored for staff.
      const result = parseCreateAccountForm(form({ ...student, role, is_tracked: 'true' }), asAdmin);
      expect(result).toEqual({
        ok: true,
        value: { full_name: 'أنس التجريبي', username: 'anas.t', role, group_id: null, is_tracked: false },
      });
    }
  });

  it('defaults the role to student, joined_at to today and is_tracked to true', () => {
    const result = parseCreateAccountForm(form(student), asAdmin);
    expect(result.ok && result.value).toMatchObject({ role: 'student', joined_at: TODAY, is_tracked: true });
  });

  it('refuses a role it does not know', () => {
    expect(parseCreateAccountForm(form({ ...student, role: 'owner' }), asAdmin)).toEqual({ ok: false, fields: ['role'] });
  });

  it('refuses a student without a group', () => {
    expect(parseCreateAccountForm(form({ ...student, group_id: '' }), asAdmin)).toEqual({
      ok: false,
      fields: ['group_id'],
    });
    expect(parseCreateAccountForm(form({ ...student, group_id: '' }), asSupervisor)).toEqual({
      ok: false,
      fields: ['group_id'],
    });
  });

  it('names every invalid field, in the form order', () => {
    const result = parseCreateAccountForm(
      form({ full_name: '  ', username: 'x', group_id: 'g1', joined_at: '2026-02-30' }),
      asAdmin,
    );
    expect(result).toEqual({ ok: false, fields: ['full_name', 'username', 'group_id', 'joined_at'] });
  });

  it('rejects a joined_at after today', () => {
    expect(parseCreateAccountForm(form({ ...student, joined_at: '2026-11-27' }), asAdmin)).toEqual({
      ok: false,
      fields: ['joined_at'],
    });
  });
});

describe('parseStudentUpdate', () => {
  it('accepts the editable profile fields', () => {
    const value = { full_name: ' خالد ', group_id: GROUP, is_active: false, is_tracked: true, joined_at: '2026-10-01' };
    expect(parseStudentUpdate(value)).toEqual({ ok: true, value: { ...value, full_name: 'خالد' } });
  });

  it('allows no group and rejects a bad one', () => {
    const base = { full_name: 'خالد', is_active: true, is_tracked: true, joined_at: '2026-10-01' };
    expect(parseStudentUpdate({ ...base, group_id: null }).ok).toBe(true);
    expect(parseStudentUpdate({ ...base, group_id: 'x' })).toEqual({ ok: false, fields: ['group_id'] });
  });
});
