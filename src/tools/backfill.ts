import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { PostPackage } from '../hub/posting/outbox';
import { fullSizeFiles, readPost } from '../hub/library/library';
import { writeFileAtomic } from '../hub/core/atomic';
import { readCachedRate } from '../hub/core/rates';
import { UnclearSend } from '../hub/posting/unclearSend';
import { stopRequested } from '../hub/posting/backfillRun';
import { gankReady, publishToGank } from '../hub/publishers/gank';
import { hasYappSession, publishToYapp, readCachedTiers, tierKey } from '../hub/publishers/yapp';

// Copies saved posts to the platform that does not have them yet, oldest first (the same idea as patreonBackfill.ts):
//   npx ts-node src/tools/backfill.ts yapp [count]          posts that are only on Gank, to Yapp
//   npx ts-node src/tools/backfill.ts gank [count]          posts that are only on Yapp, to Gank
// Without --live it only prints what it would post. With --live the posts go out for real, one platform call at a time; a
// failure stops the run. Done posts are remembered in data/backfill-<target>.json, so a rerun carries on where it stopped.
// Rupiah and dollars are converted at the cached rate (nearest 1,000 rupiah, or cents), so the price is an estimate of the original.
export type Target = 'yapp' | 'gank';
export interface Saved { caption: string; files: string[] }
export type Built = { pkg: PostPackage } | { skip: string };

const postedOn = (meta: any): string => meta.platforms?.gank?.createdAt || meta.createdAt || '';
const liveOnGank = (meta: any): boolean => !!meta.platforms?.gank && !meta.platforms.gank.removedAt;
const liveOnYapp = (meta: any): boolean => (meta.platforms ? !!meta.platforms.yapp : true) && !meta.removedFromYapp;

// A published post that is live on the other platform and has no record at all on this one (a post deleted on this platform on
// purpose is not posted back).
export function needsBackfill(target: Target, meta: any): boolean {
  if (meta.type !== 'published') return false;
  return target === 'yapp' ? liveOnGank(meta) && !meta.platforms?.yapp && !meta.removedFromYapp : liveOnYapp(meta) && !meta.platforms?.gank;
}

// Yapp keeps one caption, "title - text"; Gank keeps the title apart.
// Posts made before 2026-11-24 join them with " - ", newer ones with a blank line; both (and a single line break) are read.
export const splitYappCaption = (title: string, caption: string): string => (caption.startsWith(`${title} - `) ? caption.slice(title.length + 3) : caption.startsWith(`${title}\n`) ? caption.slice(title.length + 1).trim() : caption === title ? '' : caption);

export function buildPackage(target: Target, dir: string, meta: any, saved: Saved, postsDir: string, idrPerUsd: number | undefined, yappTiers: string[]): Built {
  const listed: string[] = Array.isArray(meta.files) ? meta.files : [];
  if (saved.files.length !== listed.length) return { skip: 'some of its files are missing' };
  const media = fullSizeFiles(path.join(postsDir, dir), saved.files).map(file => path.join(postsDir, dir, file)); // the full size picture when a small copy is listed
  const base = { name: dir, media };
  if (target === 'yapp') {
    const gank = meta.platforms.gank;
    const title = String(gank.title || meta.title || 'Untitled').trim();
    const pkg: PostPackage = { ...base, title, caption: saved.caption, yappCaption: saved.caption ? `${title}\n\n${saved.caption}` : title, visibility: gank.visibility, tiers: gank.tiers ?? [] };
    if (pkg.visibility === 'members') {
      const known = new Set(yappTiers.map(tierKey));
      const missing = pkg.tiers.filter(tier => !known.has(tierKey(tier)));
      if (!pkg.tiers.length || missing.length) return { skip: `Yapp has no tier named ${missing.join(', ') || '(none given)'}` };
    } else if (pkg.visibility === 'ppv') {
      if (!(gank.price > 0)) return { skip: 'no price on Gank' };
      if (!idrPerUsd) return { skip: 'no exchange rate saved yet (open the dashboard with Gank connected)' };
      pkg.priceUsd = Number(gank.price);
      pkg.price = Math.max(1000, Math.round((Number(gank.price) * idrPerUsd) / 1000) * 1000);
    } else if (pkg.visibility !== 'public') return { skip: 'unknown audience' };
    return { pkg };
  }
  const title = String(meta.title || 'Untitled').trim();
  const pkg: PostPackage = { ...base, title, caption: splitYappCaption(title, saved.caption), visibility: meta.visibility, tiers: meta.tiers ?? [] };
  if (pkg.visibility === 'ppv') {
    if (!(meta.price > 0)) return { skip: 'no price on Yapp' };
    if (!idrPerUsd) return { skip: 'no exchange rate saved yet (open the dashboard with Gank connected)' };
    const usd = Math.round((Number(meta.price) / idrPerUsd) * 100) / 100;
    if (!(usd >= 0.01)) return { skip: 'the price is under one cent' };
    pkg.price = Number(meta.price);
    pkg.priceUsd = usd;
  } else if (pkg.visibility === 'members' && !pkg.tiers.length) return { skip: 'no tiers on Yapp' };
  else if (pkg.visibility !== 'members' && pkg.visibility !== 'public') return { skip: 'unknown audience' };
  return { pkg };
}

async function main(): Promise<void> {
  const [target, ...rest] = process.argv.slice(2);
  if (target !== 'yapp' && target !== 'gank') throw new Error('Usage: backfill.ts <yapp|gank> [count] [--live]');
  const live = rest.includes('--live');
  const count = Math.max(1, Number(rest.find(arg => /^\d+$/.test(arg))) || 1);
  const notReady = target === 'yapp' ? (hasYappSession() ? null : 'no Yapp session') : gankReady();
  if (live && notReady) throw new Error(`${target}: ${notReady}`);

  const postsDir = path.join(contentDir(), 'posts');
  const doneFile = path.resolve(`data/backfill-${target}.json`);
  const done: Record<string, string> = fs.existsSync(doneFile) ? JSON.parse(fs.readFileSync(doneFile, 'utf8')) : {};
  const posts = fs.readdirSync(postsDir).flatMap(dir => {
    try { const meta = JSON.parse(fs.readFileSync(sidecar(postsDir, dir, 'meta.json'), 'utf8')); return needsBackfill(target, meta) && !done[meta.id] ? [{ dir, meta }] : []; } catch { return []; }
  }).sort((a, b) => postedOn(a.meta).localeCompare(postedOn(b.meta)));
  console.log(`${posts.length} saved posts are only on ${target === 'yapp' ? 'Gank' : 'Yapp'}${live ? '' : ' (dry run: nothing is posted, add --live to post)'}`);

  const fx = readCachedRate()?.idrPerUsd;
  let handled = 0;
  for (const { dir, meta } of posts) {
    if (handled >= count) break;
    if (stopRequested()) { console.log('stopped by you'); break; }
    const saved = readPost(postsDir, dir);
    const built: Built = saved ? buildPackage(target, dir, meta, saved, postsDir, fx, readCachedTiers()) : { skip: 'it cannot be read' };
    if ('skip' in built) { console.log(`skip ${dir}: ${built.skip}`); continue; }
    const { pkg } = built;
    console.log(`${live ? 'posting' : 'would post'} ${dir} (${pkg.visibility}${pkg.visibility === 'ppv' ? ` Rp${pkg.price} / $${pkg.priceUsd}` : ''}${pkg.tiers.length ? `, ${pkg.tiers.join(', ')}` : ''}, ${pkg.media.length} files)`);
    handled++;
    if (!live) continue;
    const remember = (value: string) => { done[meta.id] = value; writeFileAtomic(doneFile, JSON.stringify(done, null, 1)); };
    // a clean failure stops the run with nothing recorded; one that may have gone out is recorded, so a rerun cannot post it twice
    const id = await (target === 'yapp' ? publishToYapp(pkg) : publishToGank(pkg)).catch(error => {
      if (!(error instanceof UnclearSend)) throw error;
      remember(`unconfirmed ${new Date().toISOString()}`);
      throw new Error(`${dir} may have gone out, ${error.message}. It is recorded as done: if it is not there, delete "${meta.id}" from ${path.basename(doneFile)}.`);
    });
    remember(id ? String(id) : new Date().toISOString());
  }
  console.log(`${handled} ${live ? 'posted' : 'would be posted'}, ${Object.keys(done).length} done in total. ${live && handled ? 'Run Back up now so the library shows them.' : ''}`);
}

if (require.main === module) main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
