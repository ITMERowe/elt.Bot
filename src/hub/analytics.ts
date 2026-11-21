import * as fs from 'fs';
import * as path from 'path';
import { chromium } from 'playwright';
import { SESSION_FILE, hasYappSession } from './publishers/yapp';
import { Granularity, granularityFor, keyOf, keysFor } from './range';

// Revenue as Yapp's own Analytics page shows it (creators.yapp.ink/analytics), not the sum of per-post figures: that
// page also counts memberships, product sales and tips, which no post carries. Read with the saved session from
//   GET api.yapp.ink/api/v1/creator/analytics/summary?start_date&end_date          revenue by type for a date range
//   GET api.yapp.ink/api/v1/creator/analytics/earning/daily?start_date&end_date    daily earnings by type
// Both are internal and may change. The result is cached in data/yapp-analytics.json.

const API = 'https://api.yapp.ink/api/v1/creator/analytics';
const CACHE_FILE = path.join(__dirname, '..', '..', 'data', 'yapp-analytics.json');
const FIRST_DAY = '2020-01-01'; // what the page sends for "All time"

export interface Revenue { total: number; membership: number; products: number; ppv: number; tips: number; other: number }
export interface DailyEarning { date: string; amount: number }
export type Kind = 'membership' | 'products' | 'ppv' | 'tips' | 'other';
export type Daily = Record<Kind, DailyEarning[]>;
export interface MonthEarning { key: string; total: number; parts: Record<Kind, number> }
export interface Analytics { fetchedAt: string; allTime: Revenue; last30: Revenue; daily: Daily }

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function revenueOf(data: any): Revenue {
  const membership = num(data?.totalRevenueTierMembershipPurchase);
  const products = num(data?.totalRevenueProduct);
  const ppv = num(data?.totalRevenuePostPurchase);
  const tips = num(data?.totalRevenueTipping);
  const other = num(data?.totalRevenueCampaign) + num(data?.totalRevenuePostLifetimePurchase); // campaigns and lifetime access
  return { total: num(data?.totalRevenue), membership, products, ppv, tips, other };
}

const days = (list: any): DailyEarning[] => (Array.isArray(list) ? list.filter(day => typeof day?.date === 'string').map(day => ({ date: day.date, amount: num(day.amount) })) : []);
export function dailyOf(data: any): Daily {
  return {
    membership: days(data?.tierMembershipPurchaseDailyEarnings),
    products: days(data?.productDailyEarnings),
    ppv: days(data?.postPurchaseDailyEarnings),
    tips: days(data?.tipDailyEarnings),
    other: [...days(data?.campaignDailyEarnings), ...days(data?.postLifeTimePurchaseDailyEarnings)]
  };
}

// The last `count` months up to and including the month of `now`, oldest first. Dates are the day strings Yapp sends, so no time zone shifts them.
export function monthlyEarnings(daily: Daily, count: number, now = new Date()): MonthEarning[] {
  const months: MonthEarning[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, total: 0, parts: { membership: 0, products: 0, ppv: 0, tips: 0, other: 0 } });
  }
  for (const kind of Object.keys(daily) as Kind[]) {
    for (const day of daily[kind]) {
      const month = months.find(entry => entry.key === day.date.slice(0, 7));
      if (month) { month.parts[kind] += day.amount; month.total += day.amount; }
    }
  }
  return months;
}

// Every day of the month of `now`, from the 1st up to today, oldest first.
export interface DayEarning { key: string; total: number; parts: Record<Kind, number> }
export function dailyEarnings(daily: Daily, now = new Date()): DayEarning[] {
  const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const days: DayEarning[] = Array.from({ length: now.getDate() }, (_, i) => ({ key: `${prefix}-${String(i + 1).padStart(2, '0')}`, total: 0, parts: { membership: 0, products: 0, ppv: 0, tips: 0, other: 0 } }));
  const byKey = new Map(days.map(day => [day.key, day]));
  for (const kind of Object.keys(daily) as Kind[]) {
    for (const entry of daily[kind]) {
      const day = byKey.get(entry.date.slice(0, 10));
      if (day) { day.parts[kind] += entry.amount; day.total += entry.amount; }
    }
  }
  return days;
}

// Yapp's money for any range, from the cached daily history: one row per bar (day or month, see range.ts) with the sources, and the totals.
export interface RangeRows { granularity: Granularity; rows: RangeRow[]; totals: RangeRow }
export interface RangeRow { key: string; total: number; parts: Record<Kind, number> }
export function rangeRows(daily: Daily, from: string, to: string): RangeRows {
  const granularity = granularityFor(from, to);
  const zero = (): Record<Kind, number> => ({ membership: 0, products: 0, ppv: 0, tips: 0, other: 0 });
  const rows = new Map(keysFor(from, to, granularity).map(key => [key, { key, total: 0, parts: zero() } as RangeRow]));
  const totals: RangeRow = { key: 'total', total: 0, parts: zero() };
  for (const kind of Object.keys(daily) as Kind[]) {
    for (const entry of daily[kind]) {
      const date = entry.date.slice(0, 10);
      const row = date >= from && date <= to ? rows.get(keyOf(date, granularity)) : undefined;
      if (!row) continue;
      row.parts[kind] += entry.amount; row.total += entry.amount;
      totals.parts[kind] += entry.amount; totals.total += entry.amount;
    }
  }
  return { granularity, rows: [...rows.values()], totals };
}

export function readCachedAnalytics(): Analytics | null {
  try { return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as Analytics; } catch { return null; }
}

const dayString = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export async function fetchYappAnalytics(): Promise<Analytics> {
  if (!hasYappSession()) throw new Error('Connect Yapp first');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: SESSION_FILE });
    const page = await context.newPage();
    await page.goto('https://creators.yapp.ink/feeds', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (page.url().includes('/auth')) throw new Error('Your Yapp login expired. Connect Yapp again.');

    const get = async (route: string, from: string, to: string) => {
      const result = await page.evaluate(async ({ url }) => {
        const token = document.cookie.split('; ').find(cookie => cookie.startsWith('at='))?.slice(3);
        if (!token) return { status: 401 } as { status: number; data?: unknown };
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        return { status: res.status, data: res.ok ? (await res.json()).data : undefined };
      }, { url: `${API}/${route}?start_date=${from}&end_date=${to}` });
      if (result.status !== 200) throw new Error(result.status === 401 ? 'Your Yapp login expired. Connect Yapp again.' : `Yapp refused the request (${result.status})`);
      return result.data;
    };

    const now = new Date();
    const today = dayString(now);
    const monthAgo = dayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30));
    const analytics: Analytics = {
      fetchedAt: now.toISOString(),
      allTime: revenueOf(await get('summary', FIRST_DAY, today)),
      last30: revenueOf(await get('summary', monthAgo, today)),
      daily: dailyOf(await get('earning/daily', FIRST_DAY, today))
    };
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(analytics));
    return analytics;
  } finally {
    await browser.close();
  }
}
