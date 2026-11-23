import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from './atomic';
import { readPost } from './library';
import { PostPackage } from './outbox';
import { replacePatreonImages } from './publishers/patreon';

// npx ts-node src/hub/patreonReplace.ts <post folder name>   puts the saved (full size) pictures on that post's Patreon post.
// The Patreon post is found in data/patreon-backfill.json. Run it for one post and look at it before doing more.
const POSTS = path.resolve('Content/posts');
const done: Record<string, string> = JSON.parse(fs.readFileSync(path.resolve('data/patreon-backfill.json'), 'utf8'));

const DONE = path.resolve('data/patreon-replaced.json');
const replaced: string[] = fs.existsSync(DONE) ? JSON.parse(fs.readFileSync(DONE, 'utf8')) : [];

async function one(dir: string) {
  const meta = JSON.parse(fs.readFileSync(path.join(POSTS, dir, 'meta.json'), 'utf8'));
  const patreonId = done[meta.id];
  if (!patreonId) throw new Error(`${dir} is not on Patreon yet`);
  const saved = readPost(POSTS, dir);
  if (!saved?.files.length) { console.log(`skip ${dir}: no pictures`); return; } // a text post
  const gank = meta.platforms?.gank;
  const pkg: PostPackage = { name: dir, title: String(gank?.title || meta.title || 'Untitled').trim(), caption: saved.caption, visibility: meta.visibility, tiers: meta.tiers ?? [], price: meta.price ?? undefined, media: saved.files.map(file => path.join(POSTS, dir, file)) };
  const priceUsd = meta.visibility === 'ppv' && gank?.currency === 'USD' && gank.price > 0 ? Number(gank.price) : undefined;
  const answer = await replacePatreonImages(patreonId, pkg, { priceUsd });
  console.log(`replaced on https://www.patreon.com/posts/${patreonId}`, JSON.stringify(answer?.data?.attributes?.post_metadata?.image_order));
}

// with no argument: every post in the backfill record, oldest first, remembered in data/patreon-replaced.json so a rerun carries on
(async () => {
  const dirs = process.argv[2] ? [process.argv[2]] : fs.readdirSync(POSTS).filter(dir => {
    try { return !!done[JSON.parse(fs.readFileSync(path.join(POSTS, dir, 'meta.json'), 'utf8')).id]; } catch { return false; }
  });
  for (const dir of dirs) {
    if (replaced.includes(dir)) continue;
    try { await one(dir); } catch (error: any) {
      if (/\(404\)/.test(error.message)) { console.log(`skip ${dir}: gone from Patreon`); continue; } // deleted by hand
      throw error;
    }
    replaced.push(dir);
    writeFileAtomic(DONE, JSON.stringify(replaced, null, 1));
  }
  console.log(`${replaced.length} posts have their full size pictures`);
})().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
