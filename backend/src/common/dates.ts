/**
 * "Today" for the institute is the date in Asia/Dhaka (UTC+6), computed in code.
 *
 * Never use new Date().toISOString().slice(0, 10): that is the UTC date, so between
 * 00:00 and 06:00 in Dhaka it returns YESTERDAY. Never use CURRENT_DATE in SQL either:
 * it depends on the database session's time zone (Neon's is GMT).
 */
const dhakaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}); // en-CA formats as YYYY-MM-DD

/** e.g. 2026-12-10 */
export function dhakaToday(now: Date = new Date()): string {
  return dhakaDate.format(now);
}

/** e.g. 2026-12-01 */
export function dhakaMonthStart(now: Date = new Date()): string {
  return `${dhakaToday(now).slice(0, 7)}-01`;
}
