import { describe, expect, it } from 'vitest';

import { formatMoment } from '@/lib/format';
import { troubleFor, troubleReasons, type LoginTrouble } from '@/lib/loginTrouble';

const RIYADH = 'Asia/Riyadh'; // UTC+3, no DST
// 2026-11-26 14:00 in Riyadh.
const NOW = new Date('2026-11-26T11:00:00Z');

function row(overrides: Partial<LoginTrouble> = {}): LoginTrouble {
  return {
    userId: 'u1',
    fullName: 'أنس',
    username: 'anas.t',
    role: 'student',
    groupId: 'g1',
    requestedAt: null,
    failures: 0,
    lockedUntil: null,
    ...overrides,
  };
}

describe('formatMoment', () => {
  it('says «اليوم» with the clock for a moment earlier today, in the given zone', () => {
    expect(formatMoment('2026-11-26T06:05:00Z', RIYADH, NOW)).toBe('اليوم 09:05');
  });

  it('takes the day in the zone, not in UTC: 22:30 UTC on the 25th is already the 26th in Riyadh', () => {
    expect(formatMoment('2026-11-25T22:30:00Z', RIYADH, NOW)).toBe('اليوم 01:30');
    expect(formatMoment('2026-11-25T22:30:00Z', 'UTC', NOW)).toBe('أمس 22:30');
  });

  it('says «أمس» for the day before', () => {
    expect(formatMoment('2026-11-25T17:40:00Z', RIYADH, NOW)).toBe('أمس 20:40');
  });

  it('gives the day and month for an older day this year, and the year too for an earlier year', () => {
    expect(formatMoment('2026-11-20T10:00:00Z', RIYADH, NOW)).toBe('20 نوفمبر 13:00');
    expect(formatMoment('2025-12-31T10:00:00Z', RIYADH, NOW)).toBe('31 ديسمبر 2025 13:00');
  });
});

describe('troubleReasons', () => {
  it('words an open request with its moment', () => {
    expect(troubleReasons(row({ requestedAt: '2026-11-26T06:05:00Z' }), RIYADH, NOW)).toEqual([
      'طلب إعادة تعيين · اليوم 09:05',
    ]);
  });

  it('counts the wrong passwords', () => {
    expect(troubleReasons(row({ failures: 4 }), RIYADH, NOW)).toEqual(['محاولات خاطئة: ⁦4⁩']);
  });

  it('gives the end of a lock on the viewer’s clock', () => {
    expect(troubleReasons(row({ failures: 10, lockedUntil: '2026-11-26T11:12:00Z' }), RIYADH, NOW)).toEqual([
      'محاولات خاطئة: ⁦10⁩',
      'مقفل حتى 14:12',
    ]);
  });

  it('lists every reason, the request first', () => {
    const all = row({ requestedAt: '2026-11-25T17:40:00Z', failures: 10, lockedUntil: '2026-11-26T11:12:00Z' });
    expect(troubleReasons(all, RIYADH, NOW)).toEqual([
      'طلب إعادة تعيين · أمس 20:40',
      'محاولات خاطئة: ⁦10⁩',
      'مقفل حتى 14:12',
    ]);
  });

  it('leaves out a reason that does not apply (no failures, no lock)', () => {
    expect(troubleReasons(row({ requestedAt: '2026-11-26T06:05:00Z', failures: 0 }), RIYADH, NOW)).toHaveLength(1);
  });
});

describe('troubleFor', () => {
  const admin = { id: 'a1', role: 'admin' as const };
  const supervisor = { id: 's1', role: 'supervisor' as const };
  const rows = [
    row({ userId: 'u1', groupId: 'g1' }),
    row({ userId: 'u2', groupId: 'g2' }),
    row({ userId: 's2', role: 'supervisor', groupId: 'g1' }),
    row({ userId: 'a2', role: 'admin', groupId: null }),
    row({ userId: 'a1', role: 'admin', groupId: null }),
    row({ userId: 's1', role: 'supervisor', groupId: 'g1' }),
  ];
  const ids = (list: LoginTrouble[]) => list.map((r) => r.userId);

  it('gives an admin everyone else, whatever the role: they may reset any account but their own', () => {
    expect(ids(troubleFor(rows, admin, 'all'))).toEqual(['u1', 'u2', 's2', 'a2', 's1']);
  });

  it('gives a supervisor only students: manage-user resets nobody else for them', () => {
    expect(ids(troubleFor(rows, supervisor, 'all'))).toEqual(['u1', 'u2']);
  });

  it('narrows to the overview’s group filter, keeping the order', () => {
    expect(ids(troubleFor(rows, admin, 'g1'))).toEqual(['u1', 's2', 's1']);
    expect(ids(troubleFor(rows, supervisor, 'g2'))).toEqual(['u2']);
  });
});
