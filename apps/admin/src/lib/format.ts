// Dates as the dashboard shows them: Gregorian with Arabic month names and Western digits, and Hijri
// (Umm al-Qura, BR-09) from @awrad/domain, the same pairing as the student app.
import { addDays, todayIn, toHijri } from '@awrad/domain';

import { ar } from '@/messages/ar';

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
}

/** «26 نوفمبر 2026» for `YYYY-MM-DD`. */
export function formatGregorian(date: string): string {
  return ar.dates.gregorian(...parts(date));
}

/** «26 نوفمبر» for `YYYY-MM-DD`. */
export function formatDayMonth(date: string): string {
  const [, m, d] = parts(date);
  return `${d} ${ar.dates.gregorianMonths[m - 1] ?? ''}`;
}

/** «16 جمادى الآخرة 1448هـ» for `YYYY-MM-DD`, shifted by the hijri_adjustment_days setting. */
export function formatHijri(date: string, adjustmentDays = 0): string {
  return toHijri(date, adjustmentDays).formatted;
}

/** «نوفمبر 2026» for `YYYY-MM`. */
export function formatMonthYear(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return ar.dates.monthYear(y ?? 0, m ?? 1);
}

/** The Hijri month(s) a span covers: «جمادى الأولى – جمادى الآخرة 1448» (as the mobile calendar). */
export function formatHijriSpan(start: string, end: string, adjustmentDays = 0): string {
  const a = toHijri(start, adjustmentDays);
  const b = toHijri(end, adjustmentDays);
  if (a.year !== b.year) return `${a.monthName} ${a.year} – ${b.monthName} ${b.year}`;
  return `${a.month === b.month ? a.monthName : `${a.monthName} – ${b.monthName}`} ${b.year}`;
}

/** «13:05» (24-hour, Western digits) for an ISO timestamp, as the clock reads in `timeZone`. */
export function formatClock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(
    new Date(iso),
  );
}

/**
 * A moment as the viewer's clock and calendar give it (`timeZone`): «اليوم 13:05», «أمس 13:05», «20 نوفمبر 13:05»,
 * and with the year once it is not this year's.
 */
export function formatMoment(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = todayIn(timeZone, new Date(iso));
  const today = todayIn(timeZone, now);
  const clock = formatClock(iso, timeZone);
  if (day === today) return ar.dates.moment.today(clock);
  if (day === addDays(today, -1)) return ar.dates.moment.yesterday(clock);
  const date = day.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(day) : formatGregorian(day);
  return ar.dates.moment.day(date, clock);
}
