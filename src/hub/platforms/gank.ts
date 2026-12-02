import * as crypto from 'crypto';
import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import { readRetry } from '../core/readRetry';
import * as path from 'path';
import { addDays, Granularity, granularityFor, keysFor, monthBounds } from '../core/range';

// Gank (ganknow.com) for the dashboard: tiers with prices, earnings by type, daily earnings, followers and
// subscriptions. Read with the creator's own login token (the "auth._token.local" value of a signed-in Gank tab,
// exported to data/sessions/gank.json) from the same calls Gank's own dashboard makes:
//   api.ganknow.com/v1/users/me
//   api.ganknow.com/v1/users/membership-settings-v2/<user id>
//   api.ganknow.com/v2/payment/transactions?per_page=500&page=N                              (every purchase, newest first: members per tier)
//   api-v2.ganknow.com/payment/users/statistics/usecase-breakdown-revenue-count?start_date&end_date
//   api-v2.ganknow.com/payment/users/statistics/total-earnings?start_date&end_date          (one row per day)
//   api-v2.ganknow.com/payment/users/statistics/supporters-count?start_date&end_date       (followers, subscriptions)
//   api-v2.ganknow.com/payment/users/statistics/usecase-breakdown-tx-count?start_date&end_date   (transactions per country and type)
//   api-v2.ganknow.com/payment/users/statistics/top-supporters?start_date&end_date          (top 10 supporters with their income by type)
// They are internal and may change. Amounts are US dollars; Yapp's are rupiah, so the two are never added together.
// The documented Creator API (docs.ganknow.com) needs a separate Creator Token and has no posts or earnings.

export const V1 = 'https://api.ganknow.com';
export const V2 = 'https://api-v2.ganknow.com';
export const GANK_SESSION_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'gank.json');
const SUMMARY_FILE = path.join(__dirname, '..', '..', '..', 'data', 'gank-summary.json');
const FIRST_DAY = '2020-01-01T00:00:00.000Z';

// What a digital product has sold, worked out from the paid purchases (see addSales).
export interface GankSold { id: string; title: string; sales: number; revenue: number; price: number; firstSaleAt: string; lastSaleAt: string }
// A digital product as the Products page shows it: Gank's own listing joined with its sales. A product that sold but is no longer listed has listed false.
// What buyers get is a link (a Google Drive folder, on this account), read from the edit screen's product-asset call.
export interface GankLink { label: string; url: string }
export interface GankProduct extends GankSold { slug: string; listed: boolean; active: boolean; thumbUrl: string; createdAt: string; updatedAt: string; description: string; tags: string[]; links: GankLink[] }
// What the status feed carries for the page: the number of links, not the links, which are what buyers pay for.
export type GankProductCard = Omit<GankProduct, 'links'> & { linkCount: number }
export interface GankTier { id: string; name: string; active: boolean; prices: { months: number; usd: number }[]; members?: { active: number; all: number } }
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
  products?: GankProductCard[]; // digital products, newest listing first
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
export function requireSession(): GankSession {
  const session = readGankSession();
  if (!session) throw new Error('Connect Gank first');
  if (session.expiresAt && session.expiresAt < Date.now()) throw new Error('Your Gank login expired. Connect Gank again.');
  return session;
}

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
  const response = await readRetry(() => fetch(host + route, { headers: { Authorization: session.token }, signal: AbortSignal.timeout(30_000) }));
  if (response.status === 401 || response.status === 403) throw new Error('Your Gank login expired. Connect Gank again.');
  if (!response.ok) throw new Error(`Gank refused the request (${response.status})`);
  return response.json();
}

// Every post of the creator (all pages), as Gank returns them: GET /v1/posts?author=<id>&perPage=50&page=N -> { data, metadata: { total } }.
// `author` and `authorNickname` filter to the creator's own posts; `userID`, `creatorID` and similar are ignored.
export async function fetchGankPosts(): Promise<any[]> {
  const session = requireSession();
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

// The creator's post categories, which Gank stores as "tags" with source POST: GET api-v2/user-content/tags?source=POST&user_id=<id>
// -> { data: [{ id, name, count, deleted_at }] } (count is the number of posts in it).
export interface GankCategory { id: string; name: string; posts: number }
export function categoriesFrom(page: any): GankCategory[] {
  return ((page?.data ?? []) as any[]).filter(tag => tag?.name && !tag.deleted_at).map(tag => ({ id: String(tag.id), name: String(tag.name), posts: num(tag.count) }));
}
export async function fetchGankCategories(): Promise<GankCategory[]> {
  const session = requireSession();
  const me = (await get(V1, '/v1/users/me', session)).data;
  if (!me?.id) throw new Error('Gank did not return your account');
  return categoriesFrom(await get(V2, `/user-content/tags?source=POST&user_id=${encodeURIComponent(me.id)}`, session));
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
// shortcut: Gank's statistics start on 2024-01-01 and it refuses (400) any interval that ends before then, so those months are zero without asking; read the date from that error if it ever changes
const GANK_STATS_START = '2024-01-01';
const RANGE_CACHE_FILE = path.join(__dirname, '..', '..', '..', 'data', 'gank-cache.json');
const readRangeCache = (): RangeCache => { try { const cache = JSON.parse(fs.readFileSync(RANGE_CACHE_FILE, 'utf8')); return { days: cache.days ?? {}, months: cache.months ?? {} }; } catch { return { days: {}, months: {} }; } };
const queryFor = (from: string, to: string) => `start_date=${from}T00:00:00.000Z&end_date=${to}T23:59:59.999Z`; // the end day counts whole

export async function limited<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await task(items[next++]); }));
}

export async function fetchGankRange(from: string, to: string, now = new Date()): Promise<GankRange> {
  const session = requireSession();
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
      if (b < GANK_STATS_START) { results.set(key, split(revenueFromBreakdown(undefined))); return; }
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
  if (changed) writeFileAtomic(RANGE_CACHE_FILE, JSON.stringify(cache));
  return { granularity, rows, totals };
}

// Members per tier, from the creator's own purchases. Gank's tier data has no counts, but every paid membership purchase
// names its tier (membership_title), its buyer and the day it ends, so a buyer is an active member while the end of their
// latest purchase is in the future, and a member of the tier for good once they have paid for it. Gank's own "subscriptions"
// number is a daily snapshot, so it can be one or two ahead right after memberships end.
// Buyers are kept as a short hash: counting them needs to tell them apart, not to know who they are.
export type MemberBook = Record<string, Record<string, number>>; // tier title -> buyer -> end of their latest paid purchase (ms)
const MEMBERS_FILE = path.join(__dirname, '..', '..', '..', 'data', 'gank-members.json');
const MEMBERS_RESYNC_MS = 7 * 86_400_000;
const buyerKey = (id: string): string => crypto.createHash('sha1').update(id).digest('base64url').slice(0, 12);

export function addPurchases(book: MemberBook, rows: any[]): MemberBook {
  for (const row of rows) {
    const data = row?.usecase_data?.data;
    if (row?.payment_status !== 'SUCCEED' || !/^USER_(MEMBERSHIP|TIER)/.test(String(row.usecase)) || !data?.subscriber_user_id || typeof data.membership_title !== 'string') continue;
    // shortcut: an older recurring purchase has no end date (null), so its buyer counts as a member but never as active; upgrade if recurring subscriptions are used again
    const end = Number.isFinite(Date.parse(data.end_time)) ? Date.parse(data.end_time) : 0;
    const tier = (book[data.membership_title.trim()] ??= {});
    const buyer = buyerKey(String(data.subscriber_user_id));
    tier[buyer] = Math.max(tier[buyer] ?? 0, end);
  }
  return book;
}

export function membersOf(book: MemberBook, tierName: string, now = new Date()): { active: number; all: number } {
  const ends = Object.values(book[tierName.trim()] ?? {});
  return { active: ends.filter(end => end > now.getTime()).length, all: ends.length };
}

// Digital goods come from the same purchase list: a paid DIGITAL_GOODS purchase names the product (catalog_id, catalog_title) and
// its price in dollars. They are kept by purchase id, so reading the same page again never counts a sale twice. Gank's own list
// of products is not available (its catalog routes are for services), so a product that has never sold does not show.
// Their sum matches Gank's "Digital goods" revenue exactly (80 sales, $805.91 on this account).
export interface GankSale { id: string; title: string; price: number; at: string }
export type SalesBook = Record<string, GankSale>; // purchase id -> what was bought

export function addSales(sales: SalesBook, rows: any[]): SalesBook {
  for (const row of rows) {
    const data = row?.usecase_data?.data;
    if (row?.payment_status !== 'SUCCEED' || row?.usecase !== 'DIGITAL_GOODS' || row?.currency !== 'USD' || !row?.human_id || !data?.catalog_id || typeof data.catalog_title !== 'string') continue;
    sales[String(row.human_id)] = { id: String(data.catalog_id), title: data.catalog_title.trim(), price: num(row.price), at: String(row.created_at ?? '') };
  }
  return sales;
}

export function productsFrom(sales: SalesBook): GankSold[] {
  const byId = new Map<string, GankSold>();
  for (const sale of Object.values(sales)) {
    const product = byId.get(sale.id) ?? { id: sale.id, title: sale.title, sales: 0, revenue: 0, price: sale.price, firstSaleAt: sale.at, lastSaleAt: sale.at };
    product.sales++;
    product.revenue = cents(product.revenue + sale.price);
    if (sale.at < product.firstSaleAt) product.firstSaleAt = sale.at;
    if (sale.at >= product.lastSaleAt) { product.lastSaleAt = sale.at; product.price = sale.price; product.title = sale.title; } // the latest sale sets the name and the price
    byId.set(sale.id, product);
  }
  return [...byId.values()].sort((a, b) => b.lastSaleAt.localeCompare(a.lastSaleAt));
}

// Gank's "My listings" page reads every listing with GET /v1/catalogs/services?userId=<id> (all of them in one answer; page and
// perPage change nothing). A digital product has catalog "product"; the creator's commission requests are catalog "service" and
// are left out here. A product that sold but is no longer listed is kept, so its sales still show.
// The links among a product's deliverables (GET /v1/catalogs/services/<id>/product-asset): only active ones with a web address.
export function linksFrom(assets: any[]): GankLink[] {
  return (Array.isArray(assets) ? assets : []).filter(asset => asset?.isActive !== false && typeof asset?.url === 'string' && /^https?:\/\//.test(asset.url)).map(asset => ({ label: String(asset.name ?? '').trim(), url: String(asset.url) }));
}

export function mergeProducts(rows: any[], sold: GankSold[], links: Map<string, GankLink[]> = new Map()): GankProduct[] {
  const soldById = new Map(sold.map(item => [item.id, item]));
  const products: GankProduct[] = [];
  const listed = new Set<string>();
  for (const row of rows) {
    if (row?.catalog !== 'product' || !row.id) continue;
    const id = String(row.id);
    listed.add(id);
    const prices: any[] = Array.isArray(row.servicePrices) ? row.servicePrices : [];
    const main = prices.find(price => price?.value === 1) ?? prices[0];
    const media: any[] = Array.isArray(row.media) ? row.media : [];
    const picture = (media.find(item => item?.isPrimary) ?? media[0])?.thumbUrl;
    const made = soldById.get(id);
    products.push({
      id,
      title: String(row.name ?? '').trim() || 'Untitled',
      slug: String(row.slug ?? ''),
      price: num(main?.rate_usd),
      active: row.isActive !== false && row.isDisabled !== true,
      listed: true,
      thumbUrl: typeof picture === 'string' && picture.startsWith('https://') ? picture : '',
      createdAt: String(row.createdAt ?? ''),
      updatedAt: String(row.updatedAt ?? ''),
      description: String(row.description ?? '').trim(),
      tags: (Array.isArray(row.tags) ? row.tags : []).map((tag: any) => String(tag?.name ?? '').trim()).filter(Boolean),
      links: links.get(id) ?? [],
      sales: made?.sales ?? 0,
      revenue: made?.revenue ?? 0,
      firstSaleAt: made?.firstSaleAt ?? '',
      lastSaleAt: made?.lastSaleAt ?? ''
    });
  }
  for (const made of sold) if (!listed.has(made.id)) products.push({ ...made, slug: '', listed: false, active: false, thumbUrl: '', createdAt: '', updatedAt: '', description: '', tags: [], links: [] });
  return products.sort((a, b) => (b.createdAt || b.firstSaleAt).localeCompare(a.createdAt || a.firstSaleAt));
}

// The links of every product: one call each, so they are kept in data/gank-product-links.json and read again when the listing
// changed or after a day (the backup always reads them fresh). If Gank does not answer for a product, its last known links stay.
const LINKS_FILE = path.join(__dirname, '..', '..', '..', 'data', 'gank-product-links.json');
const LINKS_MAX_AGE_MS = 86_400_000;
async function fetchProductLinks(session: GankSession, rows: any[], fresh: boolean): Promise<Map<string, GankLink[]>> {
  let saved: Record<string, { updatedAt: string; at: number; links: GankLink[] }> = {};
  try { saved = JSON.parse(fs.readFileSync(LINKS_FILE, 'utf8')); } catch { /* first run */ }
  const links = new Map<string, GankLink[]>();
  const next: typeof saved = {};
  await limited(rows.filter(row => row?.catalog === 'product' && row.id), 4, async row => {
    const id = String(row.id);
    const updatedAt = String(row.updatedAt ?? '');
    const hit = saved[id];
    if (!fresh && hit && hit.updatedAt === updatedAt && Date.now() - hit.at < LINKS_MAX_AGE_MS) { links.set(id, hit.links); next[id] = hit; return; }
    try {
      const found = linksFrom((await get(V1, `/v1/catalogs/services/${id}/product-asset`, session))?.data);
      links.set(id, found);
      next[id] = { updatedAt, at: Date.now(), links: found };
    } catch { if (hit) { links.set(id, hit.links); next[id] = hit; } }
  });
  writeFileAtomic(LINKS_FILE, JSON.stringify(next));
  return links;
}

// Every digital product with what it has sold, from Gank's own listing; `sold` is undefined when the purchases could not be read.
async function fetchProductList(session: GankSession, userId: string, sold: GankSold[] | undefined, fresh = false): Promise<GankProduct[] | undefined> {
  let listings: any[] | undefined;
  try { listings = (await get(V1, `/v1/catalogs/services?userId=${encodeURIComponent(userId)}`, session))?.data; } catch (error) { if (fresh) throw error; /* the dashboard falls back to the ones that sold */ }
  if (fresh && !Array.isArray(listings)) throw new Error('Gank did not return your product list');
  const rows = Array.isArray(listings) ? listings : [];
  let links = new Map<string, GankLink[]>();
  if (rows.length) try { links = await fetchProductLinks(session, rows, fresh); } catch { /* products without their links */ }
  return listings || sold ? mergeProducts(rows, sold ?? [], links) : undefined;
}

// For the backup: every product with its description, tags and links, read fresh.
export async function fetchGankProducts(): Promise<GankProduct[]> {
  const session = requireSession();
  const me = (await get(V1, '/v1/users/me', session)).data;
  if (!me?.id) throw new Error('Gank did not return your account');
  let sold: GankSold[] | undefined;
  try { sold = productsFrom((await fetchPurchases(session)).sales); } catch { /* products without their sales */ }
  return (await fetchProductList(session, String(me.id), sold, true)) ?? [];
}

// The whole history on the first run and once a week, then only the newest 500 purchases (the first page) merged into what is saved.
async function fetchPurchases(session: GankSession): Promise<{ book: MemberBook; sales: SalesBook }> {
  let saved: { fetchedAt?: string; book?: MemberBook; sales?: SalesBook } = {};
  try { saved = JSON.parse(fs.readFileSync(MEMBERS_FILE, 'utf8')); } catch { /* first run */ }
  const resync = !saved.book || !saved.sales || !(Date.now() - Date.parse(String(saved.fetchedAt)) < MEMBERS_RESYNC_MS);
  const book: MemberBook = resync ? {} : saved.book!;
  const sales: SalesBook = resync ? {} : saved.sales!;
  const add = (rows: any[]) => { addPurchases(book, rows); addSales(sales, rows); };
  const page = (number: number) => get(V1, `/v2/payment/transactions?per_page=500&page=${number}`, session);
  const first = await page(1);
  add(first?.data ?? []);
  if (resync) for (let number = 2; number <= Math.ceil(num(first?.total) / 500); number++) add((await page(number))?.data ?? []);
  writeFileAtomic(MEMBERS_FILE, JSON.stringify({ fetchedAt: new Date().toISOString(), book, sales }));
  return { book, sales };
}

export function readCachedGank(): GankSummary | null {
  try { return JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8')) as GankSummary; } catch { return null; }
}

export async function fetchGankSummary(now = new Date()): Promise<GankSummary> {
  const session = requireSession();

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
  const tiers = ((settings?.data ?? []) as any[]).map(tierFromSetting).filter(tier => tier.name);
  let sold: GankSold[] | undefined;
  try {
    const { book, sales } = await fetchPurchases(session);
    for (const tier of tiers) tier.members = membersOf(book, tier.name, now);
    sold = productsFrom(sales);
  } catch { /* the tiers are shown without member counts, and products without their sales */ }
  const products = (await fetchProductList(session, String(me.id), sold))?.map(({ links, ...rest }) => ({ ...rest, linkCount: links.length }));
  const summary: GankSummary = {
    fetchedAt: now.toISOString(),
    user: { id: String(me.id), nickname: String(me.nickname ?? '') },
    tiers,
    products,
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
  writeFileAtomic(SUMMARY_FILE, JSON.stringify(summary));
  return summary;
}
