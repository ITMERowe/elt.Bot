import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../core/atomic';
import { LibraryItem } from '../library/library';
import { DiscordEmbed, DiscordExtras, sendDiscordEmbed } from './discord';

// Tells the Discord channel about new Gank posts (the old bot's main job, now from the saved library instead of scraping Ganknow).
// The checkpoint is the date of the newest post already announced or skipped, kept in data/discord-announced.json. Until it exists
// nothing is announced: the first step is "start from now", so the whole back catalogue is never posted.
export const ANNOUNCED_FILE = path.join(__dirname, '..', '..', '..', 'data', 'discord-announced.json');
export const MAX_PER_RUN = 10; // a run announces at most this many (oldest first); the rest stay pending for the next click

export const readCheckpoint = (file = ANNOUNCED_FILE): string | null => {
  try { const at = JSON.parse(fs.readFileSync(file, 'utf8')).lastAt; return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null; } catch { return null; }
};
const writeCheckpoint = (at: string, file = ANNOUNCED_FILE) => writeFileAtomic(file, JSON.stringify({ lastAt: at }));

// Posts that are live on Gank, not pinned (a pinned post is an old one kept on top), oldest first.
export const announceable = (items: LibraryItem[]): LibraryItem[] => items.filter(item => item.gank && item.gankId && !item.gankPinned).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
// Those newer than the checkpoint. With no checkpoint nothing is pending.
export const pendingPosts = (items: LibraryItem[], lastAt: string | null): LibraryItem[] => (lastAt ? announceable(items).filter(item => item.createdAt > lastAt) : []);

// Locked posts (members or pay per view) go out as a title and a link only: their pictures are what people pay for.
export function postMessage(item: LibraryItem, postsDir: string): { embed: DiscordEmbed; extras: DiscordExtras } {
  const url = `https://ganknow.com/post/${item.gankId}`;
  return {
    embed: { title: `New Post: ${item.heading || item.title}`, url },
    extras: { button: { label: 'View Post', url }, ...((item.gankAudience?.visibility ?? item.visibility) === 'public' && item.cover ? { image: path.join(postsDir, item.dir, item.cover) } : {}) }
  };
}

export const pendingState = (items: LibraryItem[]) => {
  const lastAt = readCheckpoint();
  return { started: lastAt !== null, items: pendingPosts(items, lastAt).map(item => ({ id: item.id, title: item.heading || item.title })) };
};

// "Start from now" and "skip them": everything up to the newest Gank post counts as announced.
export function skipPending(items: LibraryItem[]): void {
  const newest = announceable(items).pop();
  writeCheckpoint(newest?.createdAt ?? new Date().toISOString());
}

let running = false;
export async function announceNew(items: LibraryItem[], postsDir: string): Promise<{ sent: number; left: number }> {
  const lastAt = readCheckpoint();
  if (lastAt === null) throw new Error('Start from now first, so the old posts are not announced.');
  if (running) throw new Error('Already announcing, wait a moment.');
  running = true;
  try {
    const pending = pendingPosts(items, lastAt);
    let sent = 0;
    for (const item of pending.slice(0, MAX_PER_RUN)) {
      const { embed, extras } = postMessage(item, postsDir);
      await sendDiscordEmbed(embed, undefined, undefined, extras); // a failure stops here; the checkpoint only moves after a send
      writeCheckpoint(item.createdAt);
      sent++;
    }
    return { sent, left: pending.length - sent };
  } finally { running = false; }
}
