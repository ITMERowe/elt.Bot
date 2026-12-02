import { sidecar } from '../hub/library/sidecar';
import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../hub/core/atomic';
import { fetchGankProducts } from '../hub/platforms/gank';
import { postPackage } from './patreonBackfill';
import { PRODUCTS, productPackage } from './patreonProducts';
import { patreonPostState, resavePatreonPost } from '../hub/publishers/patreon';

// npx ts-node src/tools/patreonLinkify.ts [patreon post id | --videos]   saves posts already on Patreon again so their web addresses are clickable.
// Each post is rebuilt from the saved post (the same way posting builds it, now with links) and saved over the live one: the
// pictures already on Patreon are kept, no notifications. With no id: every post and product recorded in data/patreon-backfill.json
// and data/patreon-products.json, remembered in data/patreon-linked.json so a rerun carries on. Run it for one id first and open it.
// Never build the change from what Patreon returns: that read-back has no paywall marker, and saving it would unlock the post.
const POSTS = path.join(contentDir(), 'posts');
const LINKED = path.resolve('data/patreon-linked.json');
const linked: string[] = fs.existsSync(LINKED) ? JSON.parse(fs.readFileSync(LINKED, 'utf8')) : [];
const readJson = (file: string): Record<string, string> => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
const metaIn = (root: string) => fs.readdirSync(root).flatMap(dir => {
  try { return [{ dir, meta: JSON.parse(fs.readFileSync(sidecar(root, dir, 'meta.json'), 'utf8')) }]; } catch { return []; }
});

(async () => {
  const videosOnly = process.argv.includes('--videos'); // only the video posts (those with a turbo link), whatever the record says; the record is left alone
  const only = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  const postsDone = readJson(path.resolve('data/patreon-backfill.json')), productsDone = readJson(path.resolve('data/patreon-products.json'));
  const jobs = [
    ...metaIn(POSTS).filter(item => postsDone[item.meta.id]).map(item => ({ kind: 'post', ...item, id: String(postsDone[item.meta.id]), at: item.meta.platforms?.gank?.createdAt || item.meta.createdAt || '' })),
    ...metaIn(PRODUCTS).filter(item => productsDone[item.meta.id]).map(item => ({ kind: 'product', ...item, id: String(productsDone[item.meta.id]), at: item.meta.platforms?.gank?.createdAt || item.meta.createdAt || '' }))
  ].filter(job => (only ? job.id === only : videosOnly ? !!job.meta.turbo : !linked.includes(job.id))).sort((a, b) => a.at.localeCompare(b.at));
  if (only && !jobs.length) throw new Error(`post ${only} is not in the done records`);
  const thumbs = jobs.some(job => job.kind === 'product') ? new Map((await fetchGankProducts()).map(product => [product.id, product.thumbUrl])) : new Map<string, string>();

  let saved = 0;
  for (const job of jobs) {
    const state = await patreonPostState(job.id);
    if (state !== 'ok') { console.log(`skip ${job.dir}: ${state === 'gone' ? 'not on Patreon any more' : 'suspended by Patreon'}, left alone`); continue; }
    const built = job.kind === 'product' ? await productPackage(job.dir, job.meta, thumbs) : postPackage(job.dir, job.meta);
    if (!built) continue;
    await resavePatreonPost(job.id, built.pkg, { priceUsd: built.priceUsd });
    console.log(`saved with links: https://www.patreon.com/posts/${job.id}`);
    if (!videosOnly && !linked.includes(job.id)) { linked.push(job.id); writeFileAtomic(LINKED, JSON.stringify(linked, null, 1)); }
    saved++;
  }
  console.log(`${saved} posts saved with clickable links`);
})().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
