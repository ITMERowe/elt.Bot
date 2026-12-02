import { sidecar } from '../library/sidecar';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from './atomic';
import { fullSizeFiles } from '../library/library';
import { sizeOfImage } from '../library/imageSize';

// What the dashboard's bell lists. Two kinds of entries:
//   state: true while the cause is there and gone when it is fixed (a connection error, a failed send, a suspended post, housekeeping)
//   event: something that happened, kept for a week (a post approved, a new member, a sale)
export interface Notification {
  id: string; kind: 'connection' | 'post' | 'status' | 'sales' | 'members' | 'housekeeping'; level: 'warn' | 'info'; title: string; detail: string; url?: string; at?: string
  dismissible?: boolean; // news or a note: it can be cleared. A problem that is still there cannot.
  resolve?: { name: string; target: string }; // an unconfirmed send, answered with "posted" or "not posted"
}
export interface FlaggedLike { id: string; title: string; status: string; url: string }

const STORE = path.resolve('data/notifications.json'); // written by the dashboard server only: events, last snapshot, housekeeping
const FAILURES = path.resolve('data/publish-failures.json'); // written by the posting command, which is a separate process
const WEEK_MS = 7 * 24 * 3600_000;
const PENDING_MS = 15 * 60_000;

interface Store { events: Notification[]; snapshot: Snapshot | null; housekeeping: Notification[]; dismissed: string[] }
const load = (): Store => {
  const empty: Store = { events: [], snapshot: null, housekeeping: [], dismissed: [] };
  try { return { ...empty, ...JSON.parse(fs.readFileSync(STORE, 'utf8')) }; } catch { return empty; }
};
const save = (store: Store) => writeFileAtomic(STORE, JSON.stringify(store, null, 1));

// ---- events ----
export function addEvents(events: Notification[], now = new Date()): void {
  if (!events.length) return;
  const store = load();
  const known = new Set(store.events.map(event => event.id));
  store.events = [...events.filter(event => !known.has(event.id)).map(event => ({ ...event, at: event.at ?? now.toISOString() })), ...store.events]
    .filter(event => now.getTime() - new Date(event.at as string).getTime() < WEEK_MS).slice(0, 50);
  save(store);
}

export function dismiss(id: string): void {
  if (id.startsWith('fail:')) { const [name, target] = id.slice(5).split('|'); return clearFailure(name, target); } // a later failure shows again
  const store = load();
  store.dismissed = [...store.dismissed.filter(known => known !== id), id].slice(-200);
  save(store);
}

// ---- members and sales: the numbers the platforms report, compared with the last time we looked ----
export interface Snapshot {
  gank?: { members: number; membership: number; ppv: number; products: number; tips: number };
  patreon?: { members: number };
  yapp?: { membership: number; ppv: number; products: number; tips: number };
}
const usd = (n: number) => `$${n.toFixed(2)}`;
const rp = (n: number) => `Rp${Math.round(n).toLocaleString('en-US')}`;
const REVENUE: Record<string, string> = { membership: 'Memberships', ppv: 'Pay per view', products: 'Products', tips: 'Tips' };

export function changesBetween(prev: Snapshot, next: Snapshot, at: string): Notification[] {
  const out: Notification[] = [];
  const members = (platform: string, before: number, after: number) => {
    if (after === before) return;
    const n = Math.abs(after - before);
    out.push({ id: `${platform}:members:${at}`, kind: 'members', level: after > before ? 'info' : 'warn', title: `${platform}: ${n} ${after > before ? `new member${n === 1 ? '' : 's'}` : `member${n === 1 ? '' : 's'} left`}`, detail: `${before} to ${after} active members`, at });
  };
  const revenue = (platform: string, before: Record<string, number>, after: Record<string, number>, money: (n: number) => string) => {
    for (const key of Object.keys(REVENUE)) {
      const gained = (after[key] ?? 0) - (before[key] ?? 0);
      if (gained > 0.004) out.push({ id: `${platform}:${key}:${at}`, kind: 'sales', level: 'info', title: `${platform}: ${REVENUE[key]} +${money(gained)}`, detail: `${money(after[key])} in total`, at });
    }
  };
  if (prev.gank && next.gank) { members('Gank', prev.gank.members, next.gank.members); revenue('Gank', prev.gank, next.gank, usd); }
  if (prev.patreon && next.patreon) members('Patreon', prev.patreon.members, next.patreon.members);
  if (prev.yapp && next.yapp) revenue('Yapp', prev.yapp, next.yapp, rp);
  return out;
}

// the cached platform summaries, as the numbers we compare
export function snapshotFrom(sources: { gank?: any; patreon?: any; yapp?: any }): Snapshot {
  const snapshot: Snapshot = {};
  const g = sources.gank;
  if (g?.allTime) snapshot.gank = { members: Number(g.subscriptions) || 0, membership: g.allTime.membership, ppv: g.allTime.ppv, products: g.allTime.products, tips: g.allTime.tips };
  if (sources.patreon?.campaign) snapshot.patreon = { members: Number(sources.patreon.campaign.patronCount) || 0 };
  const y = sources.yapp?.allTime;
  if (y) snapshot.yapp = { membership: y.membership, ppv: y.ppv, products: y.products, tips: y.tips };
  return snapshot;
}

// Compares with the last snapshot (the first run only remembers), keeps the changes as events, and remembers the new numbers.
export function detectChanges(next: Snapshot, now = new Date()): void {
  const store = load();
  const events = store.snapshot ? changesBetween(store.snapshot, next, now.toISOString()) : [];
  store.snapshot = { ...store.snapshot, ...next };
  save(store);
  addEvents(events, now);
}

// ---- sends that did not go out ----
const readFailures = (): Record<string, { at: string; error: string }> => { try { return JSON.parse(fs.readFileSync(FAILURES, 'utf8')); } catch { return {}; } };
export function recordFailure(name: string, target: string, error: string): void {
  writeFileAtomic(FAILURES, JSON.stringify({ ...readFailures(), [`${name}|${target}`]: { at: new Date().toISOString(), error } }, null, 1));
}
export function clearFailure(name: string, target: string): void {
  const all = readFailures();
  if (all[`${name}|${target}`]) { delete all[`${name}|${target}`]; writeFileAtomic(FAILURES, JSON.stringify(all, null, 1)); }
}
const PLATFORM = (target: string) => ({ yapp: 'Yapp', ganknow: 'Gank', patreon: 'Patreon' } as Record<string, string>)[target] ?? target;

export function sendProblems(published: Record<string, Record<string, { at: string; pending?: boolean }>>, now = new Date()): Notification[] {
  const out: Notification[] = [];
  const failures = readFailures();
  for (const [key, failure] of Object.entries(failures)) {
    const [name, target] = key.split('|');
    if (published[name]?.[target]?.pending) continue; // listed once, below, as unconfirmed
    out.push({ id: `fail:${key}`, kind: 'post', level: 'warn', title: `Not posted to ${PLATFORM(target)}: ${name}`, detail: failure.error, at: failure.at, dismissible: true });
  }
  for (const [name, targets] of Object.entries(published)) {
    for (const [target, record] of Object.entries(targets)) {
      const failure = failures[`${name}|${target}`]; // the send said it could not be confirmed: no need to wait
      if (record.pending && (failure || now.getTime() - new Date(record.at).getTime() > PENDING_MS)) {
        out.push({ id: `pending:${name}|${target}`, kind: 'post', level: 'warn', title: `Check ${PLATFORM(target)}: ${name}`, detail: failure?.error.startsWith('may have gone out') ? 'The send was not confirmed. Look on the platform, then say what you found.' : 'A send started and never finished. Look on the platform, then say what you found.', at: record.at, resolve: { name, target } });
      }
    }
  }
  return out;
}

// ---- housekeeping: found by looking at the saved posts, so it is worked out now and then, not on every poll ----
const MIN_SIDE = 900;
function longSide(file: string): number | null {
  const fd = fs.openSync(file, 'r');
  try { const buffer = Buffer.alloc(262_144); const size = sizeOfImage(buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0))); return size ? Math.max(size.w, size.h) : null; } finally { fs.closeSync(fd); }
}
export function housekeepingFor(postsDir: string, now = new Date()): Notification[] {
  const noLink: string[] = []; const small: string[] = [];
  for (const dir of fs.existsSync(postsDir) ? fs.readdirSync(postsDir) : []) {
    let meta: any; try { meta = JSON.parse(fs.readFileSync(sidecar(postsDir, dir, 'meta.json'), 'utf8')); } catch { continue; }
    if (meta.type !== 'published') continue;
    const files: string[] = Array.isArray(meta.files) ? meta.files : [];
    // turbo.cr is only for Patreon, which takes no videos: a post already there has its link in the post itself
    if (!meta.platforms?.patreon && files.some(file => /\.(mp4|mov|m4v|mpg)$/i.test(file) && !meta.turbo?.[file])) noLink.push(dir);
    const pictures = fullSizeFiles(path.join(postsDir, dir), files).filter(file => /\.(jpe?g|jfif|png|webp)$/i.test(file)); // .jfif is a JPEG too
    if (pictures.some(file => { try { return (longSide(path.join(postsDir, dir, file)) ?? MIN_SIDE) < MIN_SIDE; } catch { return false; } })) small.push(dir);
  }
  const names = (list: string[]) => list.slice(0, 3).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '');
  const at = now.toISOString(); const out: Notification[] = [];
  if (noLink.length) out.push({ id: `house:nolink:${noLink.length}`, kind: 'housekeeping', level: 'info', title: `${noLink.length} video post${noLink.length === 1 ? ' has' : 's have'} no turbo.cr link`, detail: names(noLink), at });
  if (small.length) out.push({ id: `house:small:${small.length}`, kind: 'housekeeping', level: 'info', title: `${small.length} post${small.length === 1 ? ' has' : 's have'} a picture under ${MIN_SIDE} px`, detail: names(small), at });
  return out;
}
export function refreshHousekeeping(postsDir: string): void {
  const store = load();
  store.housekeeping = housekeepingFor(postsDir);
  save(store);
}

// ---- everything the bell shows, most urgent first ----
export function collectNotifications(input: { errors: { platform: string; message: string }[]; flagged: FlaggedLike[]; published: Record<string, Record<string, { at: string; pending?: boolean }>>; now?: Date }): Notification[] {
  const now = input.now ?? new Date();
  const store = load();
  const connection: Notification[] = input.errors.filter(error => error.message).map(error => ({ id: `conn:${error.platform}`, kind: 'connection', level: 'warn', title: `${error.platform} needs attention`, detail: error.message, url: '#settings' }));
  const status: Notification[] = input.flagged.map(post => ({ id: `flag:${post.id}:${post.status}`, kind: 'status', level: 'warn', title: post.title, detail: post.status === 'suspended_in_review' ? 'Patreon has this post in review' : 'Patreon suspended this post', url: post.url }));
  const events = store.events.filter(event => now.getTime() - new Date(event.at as string).getTime() < WEEK_MS);
  const news = [...events, ...store.housekeeping].map(item => ({ ...item, dismissible: true })).filter(item => !store.dismissed.includes(item.id));
  return [...connection, ...sendProblems(input.published, now), ...status, ...news];
}
