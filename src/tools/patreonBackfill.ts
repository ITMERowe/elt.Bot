import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { fullSizeFiles, readPost } from '../hub/library/library';
import { fetchGankProducts } from '../hub/platforms/gank';
import { splitYappCaption } from './backfill';
import { PostPackage } from '../hub/posting/outbox';
import { writeFileAtomic } from '../hub/core/atomic';
import { PATREON_IMAGE, VIDEO_COLLECTION, videoHere } from '../hub/publishers/patreonPlan';
import { publishToPatreon } from '../hub/publishers/patreon';
import { UnclearSend } from '../hub/posting/unclearSend';
import { stopRequested } from '../hub/posting/backfillRun';
import { DONE_FILE as PRODUCTS_DONE_FILE, PRODUCTS, postedOn as productPostedOn, productPackage } from './patreonProducts';

// Copies the saved posts AND shop products to Patreon in one run, oldest first, with no notifications.
//   npx ts-node src/tools/patreonBackfill.ts [count|all] [--live]     (count defaults to 1: a small batch, then check Patreon)
// Without --live it only lists what would be posted, in order, and what is skipped and why. With --live they go out for real.
// A post already linked to Patreon (its record has a Patreon id, e.g. one posted from the dashboard) is never posted again.
// Done posts are remembered in data/patreon-backfill.json and done products in data/patreon-products.json, so a rerun carries on
// where it stopped. Video posts carry their turbo.cr link in the caption; one with no link yet is skipped.
// Each post goes into the Patreon collection named like its Gank category (products: Photopack): create those collections first.
const POSTS = path.join(contentDir(), 'posts');
const DONE_FILE = path.resolve('data/patreon-backfill.json');
const readJson = (file: string): Record<string, string> => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
const done = readJson(DONE_FILE);
const productsDone = readJson(PRODUCTS_DONE_FILE);

const postedOn = (meta: any): string => meta.platforms?.gank?.createdAt || meta.createdAt || '';
const metaIn = (root: string) => fs.readdirSync(root).flatMap(dir => {
  try { return [{ dir, meta: JSON.parse(fs.readFileSync(sidecar(root, dir, 'meta.json'), 'utf8')) }]; } catch { return []; }
});

interface Item { kind: 'post' | 'product'; dir: string; meta: any; at: string }

// The Patreon post for one saved post, or null (with the reason logged). Also used by patreonLinkify.ts.
export function postPackage(dir: string, meta: any): { pkg: PostPackage; priceUsd?: number } | null {
  const saved = readPost(POSTS, dir);
  const listed: string[] = Array.isArray(meta.files) ? meta.files : [];
  if (!saved || saved.files.length !== listed.length) { console.log(`skip ${dir}: some of its files are missing`); return null; }
  // Videos are not uploaded to Patreon: the post carries the link to the copy on turbo.cr (meta.turbo, filled by the upload run).
  const links = saved.files.filter(file => !PATREON_IMAGE.test(file)).map(file => meta.turbo?.[file]);
  if (links.some(link => !link)) { console.log(`skip ${dir}: has video with no turbo link yet`); return null; }
  const gank = meta.platforms?.gank;
  const categories = [...new Set<string>([...(gank?.categories ?? []), ...(links.length ? [VIDEO_COLLECTION] : [])])]; // every video post is also in "Videos"
  const title = String(gank?.title || meta.title || 'Untitled').trim();
  // Yapp keeps one caption, "title - text", but Patreon shows the title apart: drop the title from the text, and leave it empty when that was all it said.
  const text = [title, String(meta.title ?? '').trim()].reduce((caption, name) => (caption === saved.caption && name ? splitYappCaption(name, caption) : caption), saved.caption);
  const pkg: PostPackage = {
    name: dir, title, caption: [text, links.length ? videoHere(links) : ''].filter(Boolean).join('\n\n'), visibility: meta.visibility,
    tiers: meta.tiers ?? [], price: meta.price ?? undefined,
    categories: categories.length ? categories : undefined,
    media: fullSizeFiles(path.join(POSTS, dir), saved.files).filter(file => PATREON_IMAGE.test(file)).map(file => path.join(POSTS, dir, file))
  };
  return { pkg, priceUsd: meta.visibility === 'ppv' && gank?.currency === 'USD' && gank.price > 0 ? Number(gank.price) : undefined };
}

async function main() {
  const live = process.argv.includes('--live');
  const arg = process.argv.slice(2).find(value => !value.startsWith('--'));
  const count = arg === 'all' ? Infinity : Math.max(1, Number(arg) || 1);
  const items: Item[] = [
    ...metaIn(POSTS).filter(post => post.meta.type === 'published' && !done[post.meta.id] && !post.meta.platforms?.patreon?.id).map(post => ({ kind: 'post' as const, ...post, at: postedOn(post.meta) })),
    ...metaIn(PRODUCTS).filter(product => product.meta.status === 'active' && !productsDone[product.meta.id] && !product.meta.platforms?.patreon?.id).map(product => ({ kind: 'product' as const, ...product, at: productPostedOn(product.meta) }))
  ].sort((a, b) => a.at.localeCompare(b.at) || a.dir.localeCompare(b.dir));
  const thumbs = items.some(item => item.kind === 'product') ? new Map((await fetchGankProducts()).map(product => [product.id, product.thumbUrl])) : new Map<string, string>();

  let posted = 0;
  for (const { kind, dir, meta } of items) {
    if (posted >= count) break;
    if (stopRequested()) { console.log('stopped by you'); break; }
    let pkg: PostPackage; let priceUsd: number | undefined;
    if (kind === 'product') {
      const built = await productPackage(dir, meta, thumbs);
      if (!built) continue;
      ({ pkg, priceUsd } = built);
    } else {
      const built = postPackage(dir, meta);
      if (!built) continue;
      ({ pkg, priceUsd } = built);
      console.log(`posting ${dir} (${pkg.visibility}${priceUsd ? ` $${priceUsd}` : ''}, ${pkg.media.length} images)`);
    }
    posted++;
    if (!live) { console.log(`  [dry] ${kind}: ${meta.platforms?.gank?.createdAt?.slice(0, 10) ?? '?'} ${(pkg.categories ?? []).join('+') || 'no category'}`); continue; }
    const [record, file] = kind === 'product' ? [productsDone, PRODUCTS_DONE_FILE] : [done, DONE_FILE];
    const remember = (id: string) => { record[meta.id] = id; writeFileAtomic(file, JSON.stringify(record, null, 1)); };
    // a clean failure stops the run with nothing recorded; one that may have gone out is recorded, so a rerun cannot post it twice
    const id = await publishToPatreon(pkg, { notify: false, priceUsd }).catch(error => {
      if (!(error instanceof UnclearSend) || !error.id) throw error;
      remember(error.id);
      throw new Error(`${dir} may have gone out, ${error.message}. It is recorded as done: if it is not on Patreon, delete "${meta.id}" from ${path.basename(file)}.`);
    });
    remember(id);
  }
  console.log(`${live ? 'posted' : 'dry run, add --live to post: would post'} ${posted}; ${Object.keys(done).length} posts and ${Object.keys(productsDone).length} products already done`);
}

if (require.main === module) main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
