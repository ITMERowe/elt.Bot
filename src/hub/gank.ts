import * as fs from 'fs';
import * as path from 'path';
import { addDays, Granularity, granularityFor, keysFor, monthBounds } from './range';

// Gank (ganknow.com) for the dashboard: tiers with prices, earnings by type, daily earnings, followers and
// subscriptions. Read with the creator's own login token (the "auth._token.local" value of a signed-in Gank tab,
// exported to data/sessions/gank.json) from the same calls Gank's own dashboard makes:
//   api.ganknow.com/v1/users/me
//   api.ganknow.com/v1/users/membership-settings-v2/<user id>
//   api-v2.ganknow.com/payment/users/statistics/usecase-breakdown-revenue-count?start_date&end_date
//   api-v2.ganknow.com/payment/users/statistics/total-earnings?start_date&end_date          (one row per day)
//   api-v2.ganknow.com/payment/users/statistics/supporters-count?start_date&end_date       (followers, subscriptions)
//   api-v2.ganknow.com/payment/users/statistics/usecase-breakdown-tx-count?start_date&end_date   (transactions per country and type)
//   api-v2.ganknow.com/payment/users/statistics/top-supporters?start_date&end_date          (top 10 supporters with their income by type)
// They are internal and may change. Amounts are US dollars; Yapp's are rupiah, so the two are never added together.
// The documented Creator API (docs.ganknow.com) needs a separate Creator Token and has no posts or earnings.

const V1 = 'https://api.ganknow.com';
const V2 = 'https://api-v2.ganknow.com';
export const GANK_SESSION_FILE = path.join(__dirname, '..', '..', 'data', 'sessions', 'gank.json');
const SUMMARY_FILE = path.join(__dirname, '..', '..', 'data', 'gank-summary.json');
const FIRST_DAY = '2020-01-01T00:00:00.000Z';

export interface GankTier { id: string; name: string; active: boolean; prices: { months: number; usd: number }[] }
export interface GankRevenue { total: number; membership: number; ppv: number; products: number; tips: number; other: number }
export interface GankDay { date: string; usd: number; parts?: Omit<GankRevenue, 'total'> } // parts: where that day's money came from
// Where the money comes from, as on Gank's "Earning Analysis": per country and use case (DONATION, DIGITAL_GOODS,
// PAY_PER_VIEW, USER_MEMBERSHIP, SERVICE_COMPLETE, ...), plus the top supporters.
export type CountryMatrix = Record<string, Record<string, number>>;
export interface Supporter { name: string; total: number; byType: Record<string, number> }
export interface GankSources { income: CountryMatrix; transactions: CountryMatrix; supporters: Supporter[] }

export interface GankSummary {
  fetchedAt: string;
  user: { id: string; nickname: string };
  tiers: GankTier[];
  followers: number;
  subscriptions: number;
  allTime: GankRevenue;
  thisMonth: GankRevenue;
  days: GankDay[]; // the current month, 1st to today
  sources: { allTime: GankSources; thisMonth: GankSources };
}

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const cents = (value: number): number => Math.round(value * 100) / 100;

export interface GankSession { token: string; expiresAt: number | null }
export function readGankSession(): GankSession | null {
  try {
    const file = JSON.parse(fs.readFileSync(GANK_SESSION_FILE, 'utf8'));
    return typeof file.token === 'string' && file.token ? { token: file.token.startsWith('Bearer ') ? file.token : `Bearer ${file.token}`, expiresAt: typeof file.expiresAt === 'number' ? file.expiresAt : null } : null;
  } catch { return null; }
}
// The login token as Gank keeps it in the page (and as the console script exports it); null when it is not a token.
export function gankSessionFromStorage(token: unknown, expiresAt: unknown): GankSession | null {
  if (typeof token !== 'string' || !/^(Bearer )?[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const expires = Number(expiresAt);
  return { token, expiresAt: Number.isFinite(expires) && expires > 0 ? expires : null };
}
export const hasGankSession = (): boolean => !!readGankSession();

// Revenue per use case, summed over countries (the call returns { breakdown: { ID: { USER_MEMBERSHIP: "4302.50", ... }, MY: ... } }).
export function revenueFromBreakdown(data: any): GankRevenue {
  const sums: Record<string, number> = {};
  for (const country of Object.values((data?.breakdown ?? {}) as Record<string, Record<string, string>>)) {
    for (const [useCase, amount] of Object.entries(country || {})) sums[useCase] = (sums[useCase] ?? 0) + num(amount);
  }
  const membership = sums.USER_MEMBERSHIP ?? 0;
  const ppv = sums.PAY_PER_VIEW ?? 0;
  const products = sums.DIGITAL_GOODS ?? 0;
  const tips = sums.DONATION ?? 0;
  const known = new Set(['USER_MEMBERSHIP', 'PAY_PER_VIEW', 'DIGITAL_GOODS', 'DONATION']);
  const other = Object.entries(sums).filter(([key]) => !known.has(key)).reduce((sum, [, value]) => sum + value, 0); // services, merchandise, commissions
  return { total: cents(membership + ppv + products + tips + other), membership: cents(membership), ppv: cents(ppv), products: cents(products), tips: cents(tips), other: cents(other) };
}

// { breakdown: { ID: { DONATION: "186.14", ... }, MY: ... } } as numbers, leaving out zeros (amounts in dollars, or counts).
export function matrixFrom(data: any, round = true): CountryMatrix {
  const matrix: CountryMatrix = {};
  for (const [country, useCases] of Object.entries((data?.breakdown ?? {}) as Record<string, Record<string, unknown>>)) {
    for (const [useCase, value] of Object.entries(useCases || {})) {
      const amount = round ? cents(num(value)) : num(value);
      if (amount) (matrix[country] ??= {})[useCase] = amount;
    }
  }
  return matrix;
}

// The top supporters: { data: [{ supporter_user_nickname, breakdown_revenue_usd_major: { DONATION: ... }, breakdown_revenue_usd_major_total }] }
export function supportersFrom(data: any): Supporter[] {
  return ((data?.data ?? []) as any[]).filter(row => typeof row?.supporter_user_nickname === 'string' && row.supporter_user_nickname).map(row => ({
    name: String(row.supporter_user_nickname),
    total: cents(num(row.breakdown_revenue_usd_major_total)),
    byType: Object.fromEntries(Object.entries((row.breakdown_revenue_usd_major ?? {}) as Record<string, unknown>).map(([key, value]) => [key, cents(num(value))]).filter(([, value]) => value))
  }));
}

// A membership setting is one tier; its membershipDetails are the price options (monthPeriod 1, 3, 6, 12) and unused ones have price 0.
export function tierFromSetting(setting: any): GankTier {
  return {
    id: String(setting.id),
    name: String(setting.title ?? '').trim(),
    active: setting.isActive !== false,
    prices: (setting.membershipDetails ?? []).filter((detail: any) => detail?.isActive && num(detail.price) > 0).map((detail: any) => ({ months: num(detail.monthPeriod), usd: num(detail.price) })).sort((a: any, b: any) => a.months - b.months)
  };
}

// Daily earnings rows ({ date: "2026-11-17T00:00:00Z", count_usd_major: "10.00" }, newest first) as day strings, oldest first, from `from` on.
export function daysFromEarnings(data: any, from: string): GankDay[] {
  return ((data?.data ?? []) as any[]).filter(row => typeof row?.date === 'string' && row.date.slice(0, 10) >= from).map(row => ({ date: row.date.slice(0, 10), usd: num(row.count_usd_major) })).sort((a, b) => a.date.localeCompare(b.date));
}

// Every day of the month so far, with zero for days without earnings (the call omits nothing, but a gap must still show as a day).
export function fillMonth(days: GankDay[], now = new Date()): GankDay[] {
  const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const byDate = new Map(days.map(day => [day.date, day.usd]));
  return Array.from({ length: now.getDate() }, (_, i) => { const date = `${prefix}-${String(i + 1).padStart(2, '0')}`; return { date, usd: byDate.get(date) ?? 0 }; });
}

// total-earnings gives one number per day and cannot be split by type, but the by-type breakdown takes a date range and
// counts the whole of its end day (days are UTC), so a range of one day gives that day's money by source. Only days with
// earnings need the call; a day whose call fails stays a single total.
async function addDayParts(days: GankDay[], session: GankSession): Promise<void> {
  const busy = days.filter(day => day.usd > 0);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, busy.length) }, async () => {
    while (next < busy.length) {
      const day = busy[next++];
      try {
        const { total: _total, ...parts } = revenueFromBreakdown(await get(V2, `/payment/users/statistics/usecase-breakdown-revenue-count?start_date=${day.date}T00:00:00.000Z&end_date=${day.date}T23:59:59.999Z`, session));
        day.parts = parts;
      } catch { /* the day stays a single total */ }
    }
  }));
}

async function get(host: string, route: string, session: GankSession): Promise<any> {
  const response = await fetch(host + route, { headers: { Authorization: session.token }, signal: AbortSignal.timeout(30_000) });
  if (response.status === 401 || response.status === 403) throw new Error('Your Gank login expired. Connect Gank again.');
  if (!response.ok) throw new Error(`Gank refused the request (${response.status})`);
  return response.json();
}

// Every post of the creator (all pages), as Gank returns them: GET /v1/posts?author=<id>&perPage=50&page=N -> { data, metadata: { total } }.
// `author` and `authorNickname` filter to the creator's own posts; `userID`, `creatorID` and similar are ignored.
export async function fetchGankPosts(): Promise<any[]> {
  const session = readGankSession();
  if (!session) throw new Error('Connect Gank first');
  if (session.expiresAt && session.expiresAt < Date.now()) throw new Error('Your Gank login expired. Connect Gank again.');
  const me = (await get(V1, '/v1/users/me', session)).data;
  if (!me?.id) throw new Error('Gank did not return your account');
  const posts: any[] = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const result = await get(V1, `/v1/posts?author=${me.id}&perPage=50&page=${page}`, session);
    pages = Math.ceil(num(result?.metadata?.total) / 50);
    posts.push(...((result?.data ?? []) as any[]));
  }
  return posts;
}

export async function gankFileSize(url: string): Promise<number | undefined> {
  try {
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20_000) });
    const size = Number(response.headers.get('content-length'));
    return response.ok && size > 0 ? size : undefined;
  } catch { return undefined; }
}

// Gank's money for any range: its totals by source, and one row per bar (a day each up to 62 days, else a month each).
// Days and months that are settled (over 2 days old, whole) are kept in data/gank-cache.json so only recent ones are asked again.
export interface GankRangeRow { key: string; usd: number; parts: Partial<Omit<GankRevenue, 'total'>> }
export interface GankRange { granularity: Granularity; rows: GankRangeRow[]; totals: GankRevenue }
type Parts = Omit<GankRevenue, 'total'>
interface RangeCache { days: Record<string, Parts>; months: Record<string, Parts> }
const RANGE_CACHE_FILE = path.join(__dirname, '..', '..', 'data', 'gank-cache.json');
const readRangeCache = (): RangeCache => { try { const cache = JSON.parse(fs.readFileSync(RANGE_CACHE_FILE, 'utf8')); return { days: cache.days ?? {}, months: cache.months ?? {} }; } catch { return { days: {}, months: {} }; } };
const queryFor = (from: string, to: string) => `start_date=${from}T00:00:00.000Z&end_date=${to}T23:59:59.999Z`; // the end day counts whole

async function limited<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await task(items[next++]); }));
}

export async function fetchGankRange(from: string, to: string, now = new Date()): Promise<GankRange> {
  const session = readGankSession();
  if (!session) throw new Error('Connect Gank first');
  if (session.expiresAt && session.expiresAt < Date.now()) throw new Error('Your Gank login expired. Connect Gank again.');
  const granularity = granularityFor(from, to);
  const stats = '/payment/users/statistics';
  const settled = (day: string) => day <= addDays(now.toISOString().slice(0, 10), -2);
  const split = (revenue: GankRevenue): Parts => { const { total: _total, ...parts } = revenue; return parts; };
  const cache = readRangeCache();
  let changed = false;

  const totals = revenueFromBreakdown(await get(V2, `${stats}/usecase-breakdown-revenue-count?${queryFor(from, to)}`, session));
  const rows: GankRangeRow[] = [];
  if (granularity === 'day') {
    const earned = new Map(daysFromEarnings(await get(V2, `${stats}/total-earnings?${queryFor(from, to)}`, session), from).filter(day => day.date <= to).map(day => [day.date, day.usd]));
    const busy = [...earned].filter(([, usdAmount]) => usdAmount > 0).map(([day]) => day);
    await limited(busy.filter(day => !cache.days[day]), 4, async day => {
      try {
        const parts = split(revenueFromBreakdown(await get(V2, `${stats}/usecase-breakdown-revenue-count?${queryFor(day, day)}`, session)));
        if (settled(day)) { cache.days[day] = parts; changed = true; } else cache.days[`~${day}`] = parts; // today and yesterday are asked again next time
      } catch { /* the day stays a single total */ }
    });
    for (const key of keysFor(from, to, 'day')) rows.push({ key, usd: earned.get(key) ?? 0, parts: cache.days[key] ?? cache.days[`~${key}`] ?? {} });
  } else {
    const keys = keysFor(from, to, 'month');
    const results = new Map<string, Parts>();
    await limited(keys, 4, async key => {
      const bounds = monthBounds(key);
      const a = bounds.from < from ? from : bounds.from;
      const b = bounds.to > to ? to : bounds.to;
      const whole = a === bounds.from && b === bounds.to && settled(b);
      if (whole && cache.months[key]) { results.set(key, cache.months[key]); return; }
      try {
        const parts = split(revenueFromBreakdown(await get(V2, `${stats}/usecase-breakdown-revenue-count?${queryFor(a, b)}`, session)));
        results.set(key, parts);
        if (whole) { cache.months[key] = parts; changed = true; }
      } catch { /* the month stays empty */ }
    });
    for (const key of keys) { const parts = results.get(key); rows.push({ key, usd: parts ? cents(Object.values(parts).reduce((sum, value) => sum + value, 0)) : 0, parts: parts ?? {} }); }
  }
  for (const key of Object.keys(cache.days)) if (key.startsWith('~')) delete cache.days[key];
  if (changed) { fs.mkdirSync(path.dirname(RANGE_CACHE_FILE), { recursive: true }); fs.writeFileSync(RANGE_CACHE_FILE, JSON.stringify(cache)); }
  return { granularity, rows, totals };
}

export function readCachedGank(): GankSummary | null {
  try { return JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8')) as GankSummary; } catch { return null; }
}

export async function fetchGankSummary(now = new Date()): Promise<GankSummary> {
  const session = readGankSession();
  if (!session) throw new Error('Connect Gank first');
  if (session.expiresAt && session.expiresAt < Date.now()) throw new Error('Your Gank login expired. Connect Gank again.');

  const me = (await get(V1, '/v1/users/me', session)).data;
  if (!me?.id) throw new Error('Gank did not return your account');
  const end = now.toISOString();
  // Gank buckets days in UTC, and its own dashboard asks from the 1st at 00:00 UTC, so the month starts there too
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const stats = '/payment/users/statistics';
  const [settings, allTime, thisMonth, earnings, supporters, txAll, txMonth, topAll, topMonth] = await Promise.all([
    get(V1, `/v1/users/membership-settings-v2/${me.id}?order_by=createdAt%20asc`, session),
    get(V2, `${stats}/usecase-breakdown-revenue-count?start_date=${FIRST_DAY}&end_date=${end}`, session),
    get(V2, `${stats}/usecase-breakdown-revenue-count?start_date=${monthStart}&end_date=${end}`, session),
    get(V2, `${stats}/total-earnings?start_date=${monthStart}&end_date=${end}`, session),
    get(V2, `${stats}/supporters-count?start_date=${new Date(now.getTime() - 3 * 86_400_000).toISOString()}&end_date=${end}`, session),
    get(V2, `${stats}/usecase-breakdown-tx-count?start_date=${FIRST_DAY}&end_date=${end}`, session),
    get(V2, `${stats}/usecase-breakdown-tx-count?start_date=${monthStart}&end_date=${end}`, session),
    get(V2, `${stats}/top-supporters?start_date=${FIRST_DAY}&end_date=${end}`, session),
    get(V2, `${stats}/top-supporters?start_date=${monthStart}&end_date=${end}`, session)
  ]);
  const latest = ((supporters?.data ?? []) as any[]).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  const prefix = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
  const monthDays = fillMonth(daysFromEarnings(earnings, prefix), now);
  await addDayParts(monthDays, session);
  const summary: GankSummary = {
    fetchedAt: now.toISOString(),
    user: { id: String(me.id), nickname: String(me.nickname ?? '') },
    tiers: ((settings?.data ?? []) as any[]).map(tierFromSetting).filter(tier => tier.name),
    followers: num(latest?.followers),
    subscriptions: num(latest?.subscriptions),
    allTime: revenueFromBreakdown(allTime),
    thisMonth: revenueFromBreakdown(thisMonth),
    days: monthDays,
    sources: {
      allTime: { income: matrixFrom(allTime), transactions: matrixFrom(txAll, false), supporters: supportersFrom(topAll) },
      thisMonth: { income: matrixFrom(thisMonth), transactions: matrixFrom(txMonth, false), supporters: supportersFrom(topMonth) }
    }
  };
  fs.mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
  fs.writeFileSync(SUMMARY_FILE, JSON.stringify(summary));
  return summary;
}
