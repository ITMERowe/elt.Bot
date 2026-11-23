import * as fs from 'fs';
import * as path from 'path';
import { readPost } from './library';
import { PostPackage } from './outbox';
import { writeFileAtomic } from './atomic';
import { PATREON_IMAGE } from './publishers/patreonPlan';
import { publishToPatreon } from './publishers/patreon';

// Copies the saved posts to Patreon, oldest first, with no notifications. Posts go live for real.
//   npx ts-node src/hub/patreonBackfill.ts [count]     (count defaults to 1: a small batch, then check Patreon)
// Done posts are remembered in data/patreon-backfill.json, so a rerun carries on where it stopped. Posts with video are skipped.
const POSTS = path.resolve('Content/posts');
const DONE_FILE = path.resolve('data/patreon-backfill.json');
const done: Record<string, string> = fs.existsSync(DONE_FILE) ? JSON.parse(fs.readFileSync(DONE_FILE, 'utf8')) : {};

const postedOn = (meta: any): string => meta.platforms?.gank?.createdAt || meta.createdAt || '';

async function main() {
  const count = Math.max(1, Number(process.argv[2]) || 1);
  const posts = fs.readdirSync(POSTS).map(dir => {
    try { return { dir, meta: JSON.parse(fs.readFileSync(path.join(POSTS, dir, 'meta.json'), 'utf8')) }; } catch { return null; }
  }).filter((post): post is { dir: string; meta: any } => !!post && post.meta.type === 'published' && !done[post.meta.id])
    .sort((a, b) => postedOn(a.meta).localeCompare(postedOn(b.meta)));

  let posted = 0;
  for (const { dir, meta } of posts) {
    if (posted >= count) break;
    const saved = readPost(POSTS, dir);
    const listed: string[] = Array.isArray(meta.files) ? meta.files : [];
    if (!saved || saved.files.length !== listed.length) { console.log(`skip ${dir}: some of its files are missing`); continue; }
    if (saved.files.some(file => !PATREON_IMAGE.test(file))) { console.log(`skip ${dir}: has video`); continue; }
    const gank = meta.platforms?.gank;
    const pkg: PostPackage = {
      name: dir, title: String(gank?.title || meta.title || 'Untitled').trim(), caption: saved.caption, visibility: meta.visibility,
      tiers: meta.tiers ?? [], price: meta.price ?? undefined, media: saved.files.map(file => path.join(POSTS, dir, file))
    };
    const priceUsd = meta.visibility === 'ppv' && gank?.currency === 'USD' && gank.price > 0 ? Number(gank.price) : undefined;
    console.log(`posting ${dir} (${pkg.visibility}${priceUsd ? ` $${priceUsd}` : ''}, ${pkg.media.length} images)`);
    done[meta.id] = await publishToPatreon(pkg, { notify: false, priceUsd }); // a failure stops the run, nothing is recorded for it
    writeFileAtomic(DONE_FILE, JSON.stringify(done, null, 1));
    posted++;
  }
  console.log(`${posted} posted, ${Object.keys(done).length} done in total`);
}

main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
