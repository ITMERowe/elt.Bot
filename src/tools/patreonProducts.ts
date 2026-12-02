import { contentDir } from '../hub/library/libraryLocation';
import * as fs from 'fs';
import * as path from 'path';
import { writeFileAtomic } from '../hub/core/atomic';
import { PostPackage } from '../hub/posting/outbox';
import { PATREON_IMAGE } from '../hub/publishers/patreonPlan';

// Builds the pay per post Patreon post for a shop product. patreonBackfill.ts does the posting.
// The description is the free preview and the download links sit after the paywall. The price is the Gank dollar price
// (a Yapp-only product is converted from rupiah). The cover is Gank's original ("=s0" on its address gives it; the saved one is a
// 340 px copy). Done products are remembered in data/patreon-products.json.
export const PRODUCTS = path.join(contentDir(), 'products');
export const DONE_FILE = path.resolve('data/patreon-products.json');
const COVERS = path.resolve('data/patreon-originals/products');
const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

// the date a product first went on sale: Gank's (Yapp's date is the day the shop was copied over, the same for nearly all)
export const postedOn = (meta: any): string => meta.platforms?.gank?.createdAt || meta.createdAt || '';

async function cover(dir: string, url: string): Promise<string | null> {
  if (!url.includes('googleusercontent.com')) return null;
  const response = await fetch(url.split('=')[0] + '=s0', { signal: AbortSignal.timeout(120_000) });
  const ext = EXT[(response.headers.get('content-type') ?? '').split(';')[0]];
  if (!response.ok || !ext) return null;
  const file = path.join(COVERS, dir, `cover${ext}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

// The Patreon post for one product, or null (with the reason logged) when it has no download link. Also used by patreonBackfill.ts.
export async function productPackage(dir: string, meta: any, thumbs: Map<string, string>): Promise<{ pkg: PostPackage; priceUsd?: number } | null> {
  const gank = meta.platforms?.gank;
  const links: { label?: string; url: string }[] = (gank?.links?.length ? gank.links : meta.links) ?? [];
  if (!links.length) { console.log(`skip ${dir}: no download link`); return null; }
  const original = gank ? await cover(dir, thumbs.get(gank.id) ?? '') : null;
  const local = [meta.thumbnail, ...(meta.images ?? [])].filter((file: unknown): file is string => typeof file === 'string' && PATREON_IMAGE.test(file)).map(file => path.join(PRODUCTS, dir, file)).filter(fs.existsSync);
  const media = original ? [original] : local;
  const priceUsd = gank?.currency === 'USD' && gank.price > 0 ? Number(gank.price) : undefined;
  const pkg: PostPackage = {
    name: dir, title: String(meta.title).trim(), caption: String(gank?.description || meta.description || meta.title).trim(), visibility: 'ppv', tiers: [], categories: ['Photopack'], // every product goes in the Photopack collection
    price: meta.price ?? undefined, media, paidText: links.map(link => `${link.label && !/^click here/i.test(link.label) ? link.label + ': ' : ''}${link.url}`).join('\n')
  };
  console.log(`posting ${dir} (${priceUsd ? `$${priceUsd}` : `Rp${meta.price}`}, ${media.length} pictures${original ? ', original cover' : ''})`);
  return { pkg, priceUsd };
}
