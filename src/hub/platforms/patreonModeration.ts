import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';
import { addEvents } from '../core/notifications';
import { webCall } from './patreonWeb';
import { readPublished } from '../posting/queue';

// Finds posts the app made that Patreon has suspended. Patreon's published list leaves a suspended post out, so every post we recorded
// that is missing from the list is read on its own: moderation_status "suspended" or "suspended_in_review" is flagged. A 404 is a post
// deleted by hand and is not flagged. Two list calls plus one read per missing post, so it is cheap to run often.
export interface FlaggedPost { id: string; title: string; status: string; url: string }
export interface ModerationState { checkedAt: string; flagged: FlaggedPost[] }

const FILE = path.resolve('data/patreon-moderation.json');
export const isSuspended = (status: unknown): boolean => /^suspended/.test(String(status));
export const unlisted = (recorded: string[], live: Set<string>): string[] => [...new Set(recorded)].filter(id => !live.has(id));

export function readPatreonModeration(): ModerationState | null {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; }
}

// Patreon ids of every post the app made: the backfill records and the posts published from the composer.
export function recordedPatreonIds(): string[] {
  const fromRecord = (file: string): string[] => (fs.existsSync(file) ? Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).map(String) : []);
  const composed = Object.values(readPublished(path.resolve('data/published.json'))).map(record => record.patreon?.id).filter((id): id is string => !!id);
  return [...fromRecord(path.resolve('data/patreon-backfill.json')), ...fromRecord(path.resolve('data/patreon-products.json')), ...composed.map(String)];
}

export async function checkModeration(): Promise<ModerationState> {
  const me = await webCall('GET', '/api/current_user?include=campaign&json-api-version=1.0');
  const campaign = (me?.included ?? []).find((item: any) => item.type === 'campaign')?.id;
  if (!campaign) throw new Error('Patreon shows no campaign for this login.');
  const live = new Set<string>();
  for (let cursor = '', page = 0; page < 20; page++) {
    const answer = await webCall('GET', `/api/posts?filter[campaign_id]=${campaign}&filter[is_draft]=false&page[count]=100${cursor ? `&page[cursor]=${encodeURIComponent(cursor)}` : ''}&json-api-version=1.0`);
    for (const post of answer?.data ?? []) live.add(String(post.id));
    cursor = answer?.meta?.pagination?.cursors?.next ?? '';
    if (!cursor) break;
  }
  const flagged: FlaggedPost[] = [];
  for (const id of unlisted(recordedPatreonIds(), live)) {
    try {
      const post = (await webCall('GET', `/api/posts/${id}?json-api-version=1.0`))?.data?.attributes;
      if (isSuspended(post?.moderation_status)) flagged.push({ id, title: String(post.title ?? 'Untitled'), status: String(post.moderation_status), url: String(post.url ?? `https://www.patreon.com/posts/${id}`) });
    } catch (error) { if (!/\(404\)/.test((error as Error).message)) throw error; }
  }
  const state = { checkedAt: new Date().toISOString(), flagged };
  // a post that was flagged last time and is not now: approved if it is back in the published list, otherwise gone (removed, or deleted by hand)
  const now = new Set(flagged.map(post => post.id));
  addEvents((readPatreonModeration()?.flagged ?? []).filter(post => !now.has(post.id)).map(post => live.has(post.id)
    ? { id: `approved:${post.id}`, kind: 'status' as const, level: 'info' as const, title: `Patreon approved ${post.title}`, detail: 'It is live again.', url: post.url }
    : { id: `gone:${post.id}`, kind: 'status' as const, level: 'warn' as const, title: `${post.title} is gone from Patreon`, detail: 'Patreon removed it, or it was deleted.' }));
  writeFileAtomic(FILE, JSON.stringify(state, null, 1));
  return state;
}
