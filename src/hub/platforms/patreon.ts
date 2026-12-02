import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';
import { readRetry } from '../core/readRetry';
import { Granularity, keysFor } from '../core/range';

// Patreon for the dashboard, read-only: the campaign, its tiers, members and posts, through the public API v2
// (docs/patreon-knowledge.md). Auth is the Creator's Access Token from patreon.com/portal, saved by hand as
// data/sessions/patreon.json: { "accessToken": "..." }. It is never written to git.
// The API cannot create or edit posts, so nothing here writes to Patreon.

const API = 'https://www.patreon.com/api/oauth2/v2';
export const PATREON_SESSION_FILE = path.join(__dirname, '..', '..', '..', 'data', 'sessions', 'patreon.json');
const SUMMARY_FILE = path.join(__dirname, '..', '..', '..', 'data', 'patreon-summary.json');
const USER_AGENT = 'elt-bot-dashboard/0.1';

export interface PatreonSession { accessToken: string }
export interface PatreonTier { id: string; title: string; amountCents: number; patronCount: number; published: boolean }
export interface PatreonCampaign { id: string; patronCount: number; currency: string; isMonthly: boolean; url: string; name?: string; avatarUrl?: string; tiers: PatreonTier[] }
export interface PatreonMember { id: string; name: string; status: string; entitledCents: number; lifetimeCents: number; lastChargeDate: string | null; lastChargeStatus: string | null; since: string | null }
export interface PatreonPost { id: string; title: string; isPublic: boolean; isPaid: boolean; publishedAt: string | null; url: string }

export function readPatreonSession(): PatreonSession | null {
  try {
    const file = JSON.parse(fs.readFileSync(PATREON_SESSION_FILE, 'utf8'));
    return typeof file.accessToken === 'string' && file.accessToken ? { accessToken: file.accessToken } : null;
  } catch { return null; }
}
export const hasPatreonSession = (): boolean => !!readPatreonSession();

// One GET to the API. Patreon answers 429 with retry_after_seconds; we report it instead of retrying here.
async function get(route: string, params: Record<string, string>, session: PatreonSession): Promise<any> {
  const url = new URL(API + route);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await readRetry(() => fetch(url, { headers: { Authorization: `Bearer ${session.accessToken}`, 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) }));
  if (response.status === 401 || response.status === 403) throw new Error("Patreon refused the token. Copy the Creator's Access Token from patreon.com/portal again.");
  if (response.status === 429) throw new Error('Patreon rate limit hit. Wait and try again.');
  if (!response.ok) throw new Error(`Patreon refused the request (${response.status})`);
  return response.json();
}

// Every page of a collection: follows meta.pagination.cursors.next until it is empty.
async function getAll(route: string, params: Record<string, string>, session: PatreonSession): Promise<{ data: any[]; included: any[] }> {
  const data: any[] = [];
  const included: any[] = [];
  let cursor: string | undefined;
  do {
    const page = await get(route, { ...params, 'page[count]': '500', ...(cursor ? { 'page[cursor]': cursor } : {}) }, session);
    data.push(...(page.data ?? []));
    included.push(...(page.included ?? []));
    cursor = page.meta?.pagination?.cursors?.next ?? undefined;
  } while (cursor);
  return { data, included };
}

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const text = (value: unknown): string => typeof value === 'string' ? value : '';

// The page's name for the post view: Patreon's creation_name is a tagline, so the page address is used ("karamelt" -> "Karamelt").
const creatorName = (attributes: any): string | undefined => {
  const slug = text(attributes.vanity) || text(attributes.url).split('/').filter(Boolean).pop() || '';
  return slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : undefined;
};

// The campaign document with its tiers included: { data: { id, attributes, relationships }, included: [tier...] }.
export function campaignFrom(page: any): PatreonCampaign {
  const campaign = page.data?.[0] ?? page.data;
  if (!campaign?.id) throw new Error('Patreon sent no campaign for this token');
  const tiers: PatreonTier[] = (page.included ?? [])
    .filter((item: any) => item.type === 'tier')
    .map((tier: any) => ({ id: tier.id, title: text(tier.attributes?.title), amountCents: num(tier.attributes?.amount_cents), patronCount: num(tier.attributes?.patron_count), published: tier.attributes?.published === true }))
    .sort((a: PatreonTier, b: PatreonTier) => a.amountCents - b.amountCents);
  const attributes = campaign.attributes ?? {};
  return { id: campaign.id, patronCount: num(attributes.patron_count), currency: text(attributes.currency), isMonthly: attributes.is_monthly === true, url: text(attributes.url), name: creatorName(attributes),  avatarUrl: text(attributes.image_small_url) || undefined, tiers };
}

export async function fetchPatreonCampaign(session: PatreonSession | null = readPatreonSession()): Promise<PatreonCampaign> {
  if (!session) throw new Error('Connect Patreon first: save the Creator\'s Access Token in data/sessions/patreon.json');
  const page = await get('/campaigns', {
    'fields[campaign]': 'patron_count,currency,is_monthly,url,vanity,image_small_url',
    'fields[tier]': 'amount_cents,title,patron_count,published',
    include: 'tiers',
  }, session);
  return campaignFrom(page);
}

export function membersFrom(page: { data: any[] }): PatreonMember[] {
  return page.data.map((member: any) => {
    const a = member.attributes ?? {};
    return { id: member.id, name: text(a.full_name), status: text(a.patron_status), entitledCents: num(a.currently_entitled_amount_cents), lifetimeCents: num(a.campaign_lifetime_support_cents), lastChargeDate: a.last_charge_date ?? null, lastChargeStatus: a.last_charge_status ?? null, since: a.pledge_relationship_start ?? null };
  });
}

export async function fetchPatreonMembers(campaignId: string): Promise<PatreonMember[]> {
  const session = readPatreonSession();
  if (!session) throw new Error('Connect Patreon first');
  const { data } = await getAll(`/campaigns/${encodeURIComponent(campaignId)}/members`, {
    'fields[member]': 'full_name,patron_status,currently_entitled_amount_cents,campaign_lifetime_support_cents,last_charge_date,last_charge_status,pledge_relationship_start',
  }, session);
  return membersFrom({ data });
}

export function postsFrom(page: { data: any[] }): PatreonPost[] {
  return page.data.map((post: any) => {
    const a = post.attributes ?? {};
    return { id: post.id, title: text(a.title), isPublic: a.is_public === true, isPaid: a.is_paid === true, publishedAt: a.published_at ?? null, url: text(a.url) };
  });
}

export async function fetchPatreonPosts(campaignId: string): Promise<PatreonPost[]> {
  const session = readPatreonSession();
  if (!session) throw new Error('Connect Patreon first');
  const { data } = await getAll(`/campaigns/${encodeURIComponent(campaignId)}/posts`, {
    'fields[post]': 'title,is_public,is_paid,published_at,url',
  }, session);
  return postsFrom({ data });
}

// What the Members page shows, kept so it opens at once and survives Patreon being slow.
export interface PatreonSummary { fetchedAt: string; campaign: PatreonCampaign }
export function readCachedPatreon(): PatreonSummary | null {
  try { return JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8')) as PatreonSummary; } catch { return null; }
}
export async function fetchPatreonSummary(session: PatreonSession | null = readPatreonSession()): Promise<PatreonSummary> {
  const summary = { fetchedAt: new Date().toISOString(), campaign: await fetchPatreonCampaign(session) };
  writeFileAtomic(SUMMARY_FILE, JSON.stringify(summary));
  return summary;
}

// Saves a Creator's Access Token typed into Settings, but only after Patreon accepts it, so a typo is never stored.
export const tokenLooksRight = (token: unknown): token is string => typeof token === 'string' && /^[\w-]{20,200}$/.test(token.trim());
export async function savePatreonToken(token: unknown): Promise<PatreonSummary> {
  if (!tokenLooksRight(token)) throw new Error("That does not look like a Patreon token. Copy the Creator's Access Token from patreon.com/portal.");
  const session = { accessToken: token.trim() };
  const summary = await fetchPatreonSummary(session);
  writeFileAtomic(PATREON_SESSION_FILE, JSON.stringify({ ...session, savedAt: new Date().toISOString() }));
  return summary;
}

// Patreon's API has no payments history. A member shows only the LAST charge (date, status, the amount of their pledge), so the money for a
// period is estimated from those: a paid patron counts once, on the day of their last charge, for what they pledge. That is exact for the
// current month, and for an earlier period it only sees patrons whose last charge happened then (an older charge that was followed by a newer
// one is not visible). Pay per post purchases and Patreon's fee are not in it. Amounts are dollars.
export interface PatreonEarnings { rows: { key: string; usd: number; parts: { membership: number } }[]; totals: { total: number; membership: number; ppv: number; products: number } }
export function earningsFrom(members: PatreonMember[], from: string, to: string, granularity: Granularity): PatreonEarnings {
  const byKey = new Map(keysFor(from, to, granularity).map(key => [key, 0]));
  for (const member of members) {
    const day = member.lastChargeDate?.slice(0, 10);
    if (member.status !== 'active_patron' || member.lastChargeStatus !== 'Paid' || !day || day < from || day > to || member.entitledCents <= 0) continue;
    const key = granularity === 'month' ? day.slice(0, 7) : day;
    if (byKey.has(key)) byKey.set(key, (byKey.get(key) ?? 0) + member.entitledCents);
  }
  const rows = [...byKey].map(([key, cents]) => ({ key, usd: cents / 100, parts: { membership: cents / 100 } }));
  const total = Math.round(rows.reduce((sum, row) => sum + row.usd * 100, 0)) / 100;
  return { rows, totals: { total, membership: total, ppv: 0, products: 0 } };
}

let memberCache: { at: number; members: PatreonMember[] } | null = null;
export async function fetchPatreonEarnings(from: string, to: string, granularity: Granularity): Promise<PatreonEarnings> {
  const campaign = readCachedPatreon()?.campaign;
  if (!campaign) throw new Error('Patreon has not been read yet');
  if (!memberCache || Date.now() - memberCache.at > 10 * 60_000) memberCache = { at: Date.now(), members: await fetchPatreonMembers(campaign.id) }; // a range change must not ask Patreon again every time
  return earningsFrom(memberCache.members, from, to, granularity);
}
