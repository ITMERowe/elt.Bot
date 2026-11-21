import * as fs from 'fs';
import * as path from 'path';
import { describeAudience, readPackage } from './outbox';

// The queue is the Outbox folder plus data/published.json. Yapp holds the actual schedule, so a scheduled post is one
// we handed to Yapp with a future time; cancelling or moving it is done in Yapp's Scheduled tab.
export interface PublishRecord {
  at: string; // when we posted or scheduled it
  scheduledFor?: string; // set when the platform will publish it later
}
export type QueueState = 'draft' | 'scheduled' | 'posted';

export interface QueueItem {
  name: string;
  title: string;
  audience: string;
  publishAt?: string;
  state: QueueState;
  platforms: Record<string, PublishRecord>;
}

export const readPublished = (file: string): Record<string, Record<string, PublishRecord>> =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};

export function queueState(records: Record<string, PublishRecord> = {}, now = new Date()): QueueState {
  const list = Object.values(records);
  if (!list.length) return 'draft';
  return list.some(record => record.scheduledFor && new Date(record.scheduledFor) > now) ? 'scheduled' : 'posted';
}

const RANK: Record<QueueState, number> = { scheduled: 0, draft: 1, posted: 2 };

export function listQueue(outboxDir: string, published: Record<string, Record<string, PublishRecord>>, now = new Date()): QueueItem[] {
  if (!fs.existsSync(outboxDir)) return [];
  const items = fs.readdirSync(outboxDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(entry => {
    try {
      const pkg = readPackage(path.join(outboxDir, entry.name));
      const platforms = published[pkg.name] ?? {};
      return [{ name: pkg.name, title: pkg.title, audience: describeAudience(pkg), publishAt: pkg.publishAt, state: queueState(platforms, now), platforms }];
    } catch {
      return []; // a folder that is not a valid post is not part of the queue
    }
  });
  const when = (item: QueueItem) => Object.values(item.platforms).map(r => r.scheduledFor).find(Boolean) ?? item.publishAt ?? '';
  // Scheduled soonest first, then drafts and posted newest first (folder names start with a timestamp).
  return items.sort((a, b) => RANK[a.state] - RANK[b.state] || (a.state === 'scheduled' ? when(a).localeCompare(when(b)) : b.name.localeCompare(a.name)));
}
