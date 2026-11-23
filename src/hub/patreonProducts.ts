import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from './atomic';
import { fetchGankProducts } from './gank';
import { PostPackage } from './outbox';
import { PATREON_IMAGE } from './publishers/patreonPlan';
import { publishToPatreon } from './publishers/patreon';

// Copies the shop products to Patreon as pay per post posts, oldest first, with no notifications.
//   npx ts-node src/hub/patreonProducts.ts [count]     (count defaults to 1)
// The description is the free preview and the download links sit after the paywall. The price is the Gank dollar price
// (a Yapp-only product is converted from rupiah). The cover is Gank's original ("=s0" on its address gives it; the saved one is a
// 340 px copy). Done products are remembered in data/patreon-products.json. Products that are not active are skipped.
const PRODUCTS = path.resolve('Content/products');
const DONE_FILE = path.resolve('data/patreon-products.json');
const COVERS = path.resolve('data/patreon-originals/products');
const done: Record<string, string> = fs.existsSync(DONE_FILE) ? JSON.parse(fs.readFileSync(DONE_FILE, 'utf8')) : {};
const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

// the date a product first went on sale: Gank's (Yapp's date is the day the shop was copied over, the same for nearly all)
const postedOn = (meta: any): string => meta.platforms?.gank?.createdAt || meta.createdAt || '';

async function cover(dir: string, url: string): Promise<string | null> {
  if (!url.includes('googleusercontent.com')) return null;
  const response = await fetch(url.split('=')[0] + '=s0', { signal: AbortSignal.timeout(120_000) });
  const ext = EXT[(response.headers.get('content-type') ?? '').split(';')[0]];
  if (!response.ok || !ext) return null;
  const file = path.join(COVERS, dir, `cover${ext}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

async function main() {
  const count = Math.max(1, Number(process.argv[2]) || 1);
  const thumbs = new Map((await fetchGankProducts()).map(product => [product.id, product.thumbUrl]));
  const products = fs.readdirSync(PRODUCTS).map(dir => {
    try { return { dir, meta: JSON.parse(fs.readFileSync(path.join(PRODUCTS, dir, 'meta.json'), 'utf8')) }; } catch { return null; }
  }).filter((item): item is { dir: string; meta: any } => !!item && item.meta.status === 'active' && !done[item.meta.id])
    .sort((a, b) => postedOn(a.meta).localeCompare(postedOn(b.meta)) || a.dir.localeCompare(b.dir));

  let posted = 0;
  for (const { dir, meta } of products) {
    if (posted >= count) break;
    const gank = meta.platforms?.gank;
    const links: { label?: string; url: string }[] = (gank?.links?.length ? gank.links : meta.links) ?? [];
    if (!links.length) { console.log(`skip ${dir}: no download link`); continue; }
    const original = gank ? await cover(dir, thumbs.get(gank.id) ?? '') : null;
    const local = [meta.thumbnail, ...(meta.images ?? [])].filter((file: unknown): file is string => typeof file === 'string' && PATREON_IMAGE.test(file)).map(file => path.join(PRODUCTS, dir, file)).filter(fs.existsSync);
    const media = original ? [original] : local;
    const priceUsd = gank?.currency === 'USD' && gank.price > 0 ? Number(gank.price) : undefined;
    const pkg: PostPackage = {
      name: dir, title: String(meta.title).trim(), caption: String(gank?.description || meta.description || meta.title).trim(), visibility: 'ppv', tiers: [],
      price: meta.price ?? undefined, media, paidText: links.map(link => `${link.label && !/^click here/i.test(link.label) ? link.label + ': ' : ''}${link.url}`).join('\n')
    };
    console.log(`posting ${dir} (${priceUsd ? `$${priceUsd}` : `Rp${meta.price}`}, ${media.length} pictures${original ? ', original cover' : ''})`);
    done[meta.id] = await publishToPatreon(pkg, { notify: false, priceUsd });
    writeFileAtomic(DONE_FILE, JSON.stringify(done, null, 1));
    posted++;
  }
  console.log(`${posted} posted, ${Object.keys(done).length} done in total`);
}

main().catch(error => { console.error(`stopped: ${error.message}`); process.exit(1); });
