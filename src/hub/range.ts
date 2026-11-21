// Date ranges for the earnings on Home. Dates are "YYYY-MM-DD" strings (days as Yapp and Gank count them); a range up to
// 62 days is shown one bar per day, a longer one one bar per month.

export type Granularity = 'day' | 'month';
export const MAX_DAY_BARS = 62;

export const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function addDays(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

// the number of days from `from` to `to`, both counted
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export const granularityFor = (from: string, to: string): Granularity => daysBetween(from, to) <= MAX_DAY_BARS ? 'day' : 'month';

export const keyOf = (date: string, granularity: Granularity): string => granularity === 'day' ? date : date.slice(0, 7);

// every bar key of a range: each day, or each month it touches, oldest first
export function keysFor(from: string, to: string, granularity: Granularity): string[] {
  if (granularity === 'day') return Array.from({ length: Math.max(0, daysBetween(from, to)) }, (_, i) => addDays(from, i));
  const keys: string[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  const last = to.slice(0, 7);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > last) break;
    keys.push(key);
    if (++month > 12) { month = 1; year++; }
  }
  return keys;
}

// the first and last day of a month key ("2026-11")
export function monthBounds(key: string): { from: string; to: string } {
  const from = `${key}-01`;
  const next = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 1));
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
}
