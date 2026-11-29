import { describe, expect, test } from 'vitest';
import { activeHabitsOn, computeDayStatus, computeWeekStatus, isActiveOn } from '../dayStatus';
import type { HabitDef } from '../types';
import { catalogue, loadFixture, toEntries, type FixtureEntry } from './helpers';

interface DayCase {
  name: string;
  date: string;
  thresholdPct: number;
  entries: FixtureEntry[];
  expect: { state: 'achieved' | 'failed' | 'neutral'; completionPct: number | null };
}

const cases = loadFixture<DayCase[]>('day-status.json');

describe('computeDayStatus matches the shared fixture', () => {
  test.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(computeDayStatus(catalogue, toEntries(c.entries), c.date, c.thresholdPct)).toEqual(c.expect);
  });
});

describe('active windows', () => {
  test('isActiveOn is inclusive on both ends', () => {
    const d = { activeFrom: '2026-11-01', activeTo: '2026-11-10' };
    expect(isActiveOn(d, '2026-10-31')).toBe(false);
    expect(isActiveOn(d, '2026-11-01')).toBe(true);
    expect(isActiveOn(d, '2026-11-10')).toBe(true);
    expect(isActiveOn(d, '2026-11-11')).toBe(false);
    expect(isActiveOn({ activeFrom: '2026-11-01', activeTo: null }, '2030-01-01')).toBe(true);
  });
  test('activeHabitsOn filters by date and frequency', () => {
    const [first, ...rest] = catalogue;
    if (!first) throw new Error('empty catalogue');
    const habits = [{ ...first, activeTo: '2026-01-01' }, ...rest, { ...first, id: 'w', frequency: 'weekly' as const }];
    const ids = activeHabitsOn(habits, '2026-11-26', 'daily').map((h) => h.slug);
    expect(ids).toEqual(['adhkar', 'qiyam', 'tafsir_ibn_juzayy', 'sahihayn']);
  });
  test('entries of habits inactive on the date are ignored', () => {
    const [first, ...rest] = catalogue;
    if (!first) throw new Error('empty catalogue');
    const ended = { ...first, activeTo: '2026-01-01' };
    const entries = toEntries([{ slug: 'quran_wird', status: 'not_done' }, { slug: 'qiyam', status: 'done' }]);
    expect(computeDayStatus([ended, ...rest], entries, '2026-11-26', 100)).toEqual({
      state: 'achieved',
      completionPct: 100,
    });
  });

  test('checklist items that ended before the date leave the denominator; their checked ids are ignored', () => {
    const adhkar = catalogue.find((h) => h.slug === 'adhkar');
    if (!adhkar) throw new Error('no adhkar');
    const items = adhkar.items.map((i, idx) => (idx < 3 ? { ...i, activeTo: '2026-01-01' } : i));
    const habit = { ...adhkar, items };
    const checked = items.slice(0, 8).map((i) => i.id); // 3 inactive + 5 active
    const entries = [{ habitId: habit.id, status: 'not_done' as const, checkedItemIds: checked }];
    expect(computeDayStatus([habit], entries, '2026-11-26', 100)).toEqual({ state: 'failed', completionPct: 50 });
  });
  test('checklist with zero active items counts 1/1 (parity with SQL)', () => {
    const adhkar = catalogue.find((h) => h.slug === 'adhkar');
    if (!adhkar) throw new Error('no adhkar');
    const habit = { ...adhkar, items: adhkar.items.map((i) => ({ ...i, activeTo: '2026-01-01' })) };
    const entries = [{ habitId: habit.id, status: 'not_done' as const }];
    expect(computeDayStatus([habit], entries, '2026-11-26', 100)).toEqual({ state: 'achieved', completionPct: 100 });
  });
  test('rounds half up like Postgres round(numeric): 29/200 -> 15', () => {
    const [first] = catalogue;
    if (!first) throw new Error('empty catalogue');
    const habits = Array.from({ length: 200 }, (_, i) => ({ ...first, id: `h${i}` }));
    const entries = habits.map((h, i) => ({ habitId: h.id, status: i < 29 ? ('done' as const) : ('not_done' as const) }));
    expect(computeDayStatus(habits, entries, '2026-11-26', 100).completionPct).toBe(15);
  });
});

// QA-23: the student page and the weekly CSV call a week the same thing; both read computeWeekStatus.
describe('computeWeekStatus', () => {
  const weekly = (id: string, kind: 'tristate' | 'checklist', itemIds: string[] = []): HabitDef => ({
    id,
    slug: id,
    name: id,
    targetText: null,
    frequency: 'weekly',
    kind,
    sortOrder: 1,
    activeFrom: '2026-01-01',
    activeTo: null,
    items: itemIds.map((i, n) => ({ id: i, name: i, sortOrder: n + 1, activeFrom: '2026-01-01', activeTo: null })),
  });
  const habits = [weekly('w1', 'tristate'), weekly('w2', 'checklist', ['i1', 'i2']), { ...weekly('d1', 'tristate'), frequency: 'daily' as const }];

  test('weighs the weekly habits active on the week start, like a day', () => {
    expect(
      computeWeekStatus(habits, [{ habitId: 'w1', status: 'done' }, { habitId: 'w2', status: 'done', checkedItemIds: ['i1', 'i2'] }], '2026-11-22', 100),
    ).toEqual({ state: 'achieved', completionPct: 100 });
    expect(
      computeWeekStatus(habits, [{ habitId: 'w1', status: 'done' }, { habitId: 'w2', status: 'not_done', checkedItemIds: ['i1'] }], '2026-11-22', 100),
    ).toEqual({ state: 'failed', completionPct: 75 });
  });

  test('daily habits never count; nothing required is neutral', () => {
    expect(computeWeekStatus(habits, [{ habitId: 'd1', status: 'done' }], '2026-11-22', 100)).toEqual({
      state: 'neutral',
      completionPct: null,
    });
  });
});
