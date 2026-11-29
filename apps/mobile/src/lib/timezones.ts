/** Common IANA zones offered in Settings (BR-08). `null` (group default) is offered separately. */
export const TIMEZONES = [
  'Asia/Riyadh',
  'Asia/Amman',
  'Asia/Jerusalem',
  'Africa/Cairo',
  'Asia/Dubai',
  'Asia/Kuwait',
  'Asia/Qatar',
  'Asia/Bahrain',
  'Asia/Muscat',
  'Asia/Baghdad',
  'Asia/Beirut',
  'Asia/Damascus',
  'Europe/Istanbul',
  'Europe/London',
  'America/New_York',
] as const;

/** The zone's Arabic city name (QA-43), or its IANA id when it is not one of {@link TIMEZONES}. */
export function zoneName(zone: string, names: Record<string, string>): string {
  return names[zone] ?? zone;
}
