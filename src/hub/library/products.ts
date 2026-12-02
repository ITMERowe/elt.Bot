import { moveSidecar, sidecar } from './sidecar';
import * as fs from 'fs';
import { writeFileAtomic } from '../core/atomic';
import * as path from 'path';
import type { Download } from './backup';
import { decodeHtml } from './merge';
import { humanFolder, takenNames, uniqueName } from './folderNames';
import { savedFile } from './library';
import type { GankProduct, GankProductCard } from '../platforms/gank';

// Product backup: Content/products/<date>-<title>-<id8>/ with product.md, meta.json, thumbnail and any images or
// files Yapp holds. Yapp's digital downloads here are mostly links (Google Drive folders): the link is saved, the
// files behind it are not Yapp's to give, so they are not downloaded. Buyer details (emails, phones) are never saved.
// Source: GET api.yapp.ink/api/v1/shop/products?status=active|inactive|draft and /shop/products/<uuid> (internal, may change).

export interface ProductLink { label: string; url: string }
export interface ProductMeta {
  id: string; title: string; status: string; type: string;
  price: number | null; salePrice: number | null; discount: number | null; discountType: string | null;
  limit: number | null; slotsSold: number; sales: number; revenue: number; views: number;
  shortUrl: string; url: string; createdAt: string; updatedAt: string;
  description: string; privateDescription: string; links: ProductLink[];
  thumbnail: string | null; images: string[]; files: string[];
  platform?: 'yapp' | 'gank'; currency?: 'IDR' | 'USD'; tags?: string[]; // set on a Gank product; money in a Yapp one is rupiah and it has no platform field
  platforms?: { gank?: GankRecord }; // the Gank side of a product that is on both platforms (on a Gank-only product it is the same data as the flat fields)
}
// The Gank half of a product, in dollars, kept in the meta.json of the Yapp product it matches (like a post's platforms.gank).
export interface GankRecord {
  id: string; title: string; slug: string; url: string; status: string; price: number; currency: 'USD';
  sales: number; revenue: number; createdAt: string; updatedAt: string; firstSaleAt: string; lastSaleAt: string;
  description: string; tags: string[]; links: ProductLink[];
}
export const gankRecordOf = (product: GankProduct): GankRecord => ({
  id: product.id, title: product.title, slug: product.slug, url: product.slug ? `https://ganknow.com/services/${product.slug}` : '',
  status: !product.listed ? 'removed' : product.active ? 'active' : 'inactive', price: product.price, currency: 'USD',
  sales: product.sales, revenue: product.revenue, createdAt: product.createdAt || product.firstSaleAt || '', updatedAt: product.updatedAt,
  firstSaleAt: product.firstSaleAt, lastSaleAt: product.lastSaleAt, description: product.description, tags: product.tags, links: product.links
});

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'untitled';
const extensionOf = (url: string): string => { try { return new URL(url).pathname.match(/\.\w+$/)?.[0] ?? '.bin'; } catch { return '.bin'; } };

export function productMeta(detail: any): ProductMeta {
  const price: number | null = typeof detail.price === 'number' ? detail.price : null;
  const discounted = detail.isSetDiscount && typeof detail.discount === 'number' && price !== null;
  const salePrice = !discounted ? price : detail.discountType === 'percentage' ? Math.round(price! * (1 - detail.discount / 100)) : Math.max(0, price! - detail.discount);
  const id = String(detail.uuid);
  return {
    id,
    title: decodeHtml(detail.title).trim() || 'Untitled',
    status: String(detail.status ?? ''),
    type: String(detail.productType ?? ''),
    price,
    salePrice,
    discount: discounted ? detail.discount : null,
    discountType: discounted ? String(detail.discountType) : null,
    limit: detail.isLimitProductSales ? Number(detail.limitProductSales) : null,
    slotsSold: Number(detail.slotsSold ?? 0),
    sales: Number(detail.productPurchaseCounter ?? 0),
    revenue: Number(detail.productRevenue ?? 0),
    views: Number(detail.productViewCounter ?? 0),
    shortUrl: String(detail.shortUrl ?? ''),
    url: detail.shortUrl ? `https://yapp.ink/s/${detail.shortUrl}` : '',
    createdAt: String(detail.createdAt ?? ''),
    updatedAt: String(detail.updatedAt ?? ''),
    description: decodeHtml(detail.description).trim(),
    privateDescription: decodeHtml(detail.privateDescription).trim(),
    links: (detail.embedLinks || []).filter((link: any) => link?.url).map((link: any) => ({ label: decodeHtml(link.label), url: String(link.url) })),
    thumbnail: null,
    images: [],
    files: []
  };
}

// "2026-10-01 [Spicy] Blanc Fortune Express - NIKKE": a product on both platforms is dated by Gank's release, like the Products page
export const productFolder = (meta: ProductMeta): string => humanFolder(meta.platforms?.gank?.createdAt || meta.createdAt, meta.platforms?.gank?.title || meta.title);

// product id -> folder name
export function indexProducts(productsDir: string): Map<string, string> {
  const known = new Map<string, string>();
  if (!fs.existsSync(productsDir)) return known;
  for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
    const metaFile = sidecar(productsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try { const id = JSON.parse(fs.readFileSync(metaFile, 'utf8')).id; if (id) known.set(id, entry.name); } catch { /* unreadable: treated as not saved */ }
  }
  return known;
}

const readMeta = (dir: string): any => { try { return JSON.parse(fs.readFileSync(sidecar(dir, 'meta.json'), 'utf8')); } catch { return null; } };

// Gank gives a delisted product no description, links, tags or dates, and a failed read of one product's links gives none.
// A blank never replaces what is saved.
export function keepSaved(next: GankRecord, saved: GankRecord | undefined): GankRecord {
  if (!saved) return next;
  const kept: any = { ...next };
  for (const key of ['slug', 'url', 'createdAt', 'updatedAt', 'description', 'tags', 'links'] as const) {
    if (!kept[key]?.length && saved[key]?.length) kept[key] = saved[key];
  }
  if (next.status === 'removed' && saved.createdAt) kept.createdAt = saved.createdAt; // else it would take the first sale's date
  return kept;
}

// Writes a file in a product folder, unless it already holds exactly this text.
function writeIfChanged(dir: string, file: string, text: string): boolean {
  const target = sidecar(dir, file);
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text) return false;
  writeFileAtomic(target, text);
  return true;
}

const linkLines = (links: ProductLink[]): string[] => links.length ? ['Links:', ...links.map(link => `- ${link.label ? `${link.label}: ` : ''}${link.url}`), ''] : [];
const gankLines = (gank: GankRecord): string[] => {
  const money = (amount: number) => `$${amount.toFixed(2)}`;
  return [`${gank.status}, ${money(gank.price)}, ${gank.sales} sales, ${money(gank.revenue)} revenue`, gank.url, '', gank.description, '', ...(gank.tags.length ? [`Tags: ${gank.tags.join(', ')}`, ''] : []), ...linkLines(gank.links)];
};
// product.md: a Yapp product (rupiah), with a Gank section when it is also on Gank, or a Gank-only product (dollars)
export function productMarkdown(meta: ProductMeta): string {
  const gank = meta.platforms?.gank;
  const price = (amount: number | null) => (amount === null ? 'n/a' : `Rp${amount.toLocaleString('en-US')}`);
  const lines = meta.platform === 'gank' && gank ? [`# ${gank.title}`, '', ...gankLines(gank)] : [
    `# ${meta.title}`, '',
    `${meta.status}, ${price(meta.salePrice)}${meta.discount !== null ? ` (was ${price(meta.price)})` : ''}, ${meta.sales} sales, ${price(meta.revenue)} revenue`,
    meta.url, '',
    meta.description, '',
    ...(meta.privateDescription ? ['Inside:', meta.privateDescription, ''] : []),
    ...linkLines(meta.links),
    ...(gank ? ['## Gank', '', ...gankLines(gank)] : [])
  ];
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// Saves one product. Saved images are skipped, missing ones retried, details (sales, price, status) refreshed.
export async function saveProduct(productsDir: string, known: Map<string, string>, detail: any, download: Download): Promise<{ result: 'added' | 'updated' | 'skipped'; failed: number }> {
  const meta = productMeta(detail);
  const existing = known.get(meta.id);
  const dir = path.join(productsDir, existing ?? uniqueName(productFolder(meta), takenNames(productsDir)));
  fs.mkdirSync(dir, { recursive: true });
  // the Gank record of a product on both platforms is kept when the Yapp side is refreshed
  const previous = readMeta(dir);
  if (previous?.platforms) meta.platforms = previous.platforms;
  const listed: string[] = [previous?.thumbnail, ...(previous?.images ?? []), ...(previous?.files ?? [])].filter((name): name is string => typeof name === 'string');

  let downloaded = 0;
  let failed = 0;
  // the name the file is saved under, or null when it could not be fetched
  const fetchTo = async (url: string, name: string): Promise<string | null> => {
    const saved = savedFile(dir, name, listed);
    if (saved) return saved;
    try { await download(url, path.join(dir, name)); downloaded++; return name; } catch { failed++; return null; }
  };
  if (detail.thumbnailImage) { const name = `thumbnail${extensionOf(detail.thumbnailImage)}`; meta.thumbnail = await fetchTo(detail.thumbnailImage, name) ?? meta.thumbnail; }
  for (const [i, image] of (detail.productImages || []).entries()) {
    if (!image?.url) continue;
    const name = `image-${i + 1}${extensionOf(image.url)}`;
    const saved = await fetchTo(image.url, name);
    if (saved) meta.images.push(saved);
  }
  // shortcut: files Yapp itself holds are saved if their record has a url; none of this account's products have any, so the field names are a guess
  for (const [i, file] of (detail.productFiles || []).entries()) {
    if (!file?.url) continue;
    const name = `file-${i + 1}${extensionOf(file.url)}`;
    const saved = await fetchTo(file.url, name);
    if (saved) meta.files.push(saved);
  }

  const changed = writeIfChanged(dir, 'meta.json', JSON.stringify(meta, null, 2));
  writeIfChanged(dir, 'product.md', productMarkdown(meta));
  known.set(meta.id, path.basename(dir));
  return { result: !existing ? 'added' : downloaded || changed ? 'updated' : 'skipped', failed };
}

// Saves a Gank-only digital product like a Yapp one: Content/products/<date>-<title>-<id8>/ with meta.json, product.md and the
// thumbnail. The link buyers get is saved as text (a Google Drive folder, on this account); nothing behind it is downloaded.
export async function saveGankProduct(productsDir: string, known: Map<string, string>, product: GankProduct, download: Download): Promise<{ result: 'added' | 'updated' | 'skipped'; failed: number }> {
  const savedDir = known.get(product.id);
  const previous = savedDir ? readMeta(path.join(productsDir, savedDir)) : null;
  const record = keepSaved(gankRecordOf(product), previous?.platforms?.gank);
  const meta: ProductMeta = {
    id: product.id, platform: 'gank', currency: 'USD', title: product.title, status: record.status, type: 'digital',
    price: product.price, salePrice: product.price, discount: null, discountType: null,
    limit: null, slotsSold: 0, sales: product.sales, revenue: product.revenue, views: 0,
    shortUrl: record.slug, url: record.url, createdAt: record.createdAt || '1970-01-01T00:00:00Z', updatedAt: record.updatedAt,
    description: record.description, privateDescription: '', links: record.links,
    thumbnail: previous?.thumbnail ?? null, images: previous?.images ?? [], files: previous?.files ?? [], tags: record.tags, platforms: { ...previous?.platforms, gank: record }
  };
  const existing = known.get(meta.id);
  const dir = path.join(productsDir, existing ?? uniqueName(productFolder(meta), takenNames(productsDir)));
  fs.mkdirSync(dir, { recursive: true });

  let downloaded = 0;
  let failed = 0;
  if (product.thumbUrl) {
    const found = extensionOf(product.thumbUrl);
    const name = `thumbnail${found === '.bin' ? '.jpg' : found}`; // the picture's address has no extension
    const saved = savedFile(dir, name, meta.thumbnail ? [meta.thumbnail] : []);
    if (saved) meta.thumbnail = saved;
    else try { await download(product.thumbUrl, path.join(dir, name)); downloaded++; meta.thumbnail = name; } catch { failed++; }
  }

  const changed = writeIfChanged(dir, 'meta.json', JSON.stringify(meta, null, 2));
  writeIfChanged(dir, 'product.md', productMarkdown(meta));
  known.set(meta.id, path.basename(dir));
  return { result: !existing ? 'added' : downloaded || changed ? 'updated' : 'skipped', failed };
}

// Which Gank product is which Yapp product (a product on both platforms, like a post). Titles are compared by their words:
// [Spicy] counts, because a character has a spicy and a plain version, and any other [tag] ([Yapp Exclusive], [Free]) does not.
// Second pass, for what is left: one title holds all the words of the other (two words or more) and nothing else fits either,
// so "Blanc - Nikke [Yapp Early Access]" is "Blanc Fortune Express - NIKKE". Returns Gank product id -> Yapp product id.
const wordsOf = (title: string) => ({ spicy: /\[\s*spicy\s*\]/i.test(title), words: title.replace(/\[[^\]]*\]/g, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [] });
export function matchProducts(yapp: { id: string; title: string }[], gank: { id: string; title: string }[]): Map<string, string> {
  const matched = new Map<string, string>();
  const key = (title: ReturnType<typeof wordsOf>) => `${title.spicy ? 'spicy ' : ''}${title.words.join(' ')}`;
  const free = new Map(yapp.map(item => [item.id, wordsOf(item.title)]));
  for (const item of gank) {
    const hit = [...free].find(([, title]) => key(title) === key(wordsOf(item.title)));
    if (hit) { matched.set(item.id, hit[0]); free.delete(hit[0]); }
  }
  const fits = (a: string[], b: string[]) => { const [small, large] = a.length <= b.length ? [a, b] : [b, a]; return small.length >= 2 && small.every(word => large.includes(word)); };
  const options = new Map(gank.filter(item => !matched.has(item.id)).map(item => {
    const title = wordsOf(item.title);
    return [item.id, [...free].filter(([, other]) => other.spicy === title.spicy && fits(other.words, title.words)).map(([id]) => id)] as [string, string[]];
  }));
  for (const [id, ids] of options) {
    if (ids.length === 1 && ![...options].some(([other, theirs]) => other !== id && theirs.includes(ids[0]))) matched.set(id, ids[0]);
  }
  return matched;
}

// Saves the Gank products into Content/products: one that matches a Yapp product puts its Gank record into that product's folder
// (and, if it was saved on its own before, that folder is moved aside to Content/merged, not deleted); the rest get their own folder.
export async function saveGankProducts(productsDir: string, products: GankProduct[], download: Download): Promise<{ matched: number; added: number; updated: number; skipped: number; failed: number }> {
  const tally = { matched: 0, added: 0, updated: 0, skipped: 0, failed: 0 };
  fs.mkdirSync(productsDir, { recursive: true });
  const folders = new Map<string, { dir: string; meta: any }>();
  for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
    try { const meta = JSON.parse(fs.readFileSync(sidecar(productsDir, entry.name, 'meta.json'), 'utf8')); if (entry.isDirectory() && meta.id) folders.set(meta.id, { dir: entry.name, meta }); } catch { /* not a product folder */ }
  }
  const yapp = [...folders.values()].filter(folder => folder.meta.platform !== 'gank');
  const twins = matchProducts(yapp.map(folder => ({ id: folder.meta.id, title: folder.meta.title })), products);
  const known = new Map([...folders].map(([id, folder]) => [id, folder.dir]));
  for (const product of products) {
    const twin = twins.get(product.id) && folders.get(twins.get(product.id)!);
    if (!twin) {
      const { result, failed } = await saveGankProduct(productsDir, known, product, download);
      tally[result]++; tally.failed += failed;
      continue;
    }
    const meta = { ...twin.meta, platforms: { ...twin.meta.platforms, gank: keepSaved(gankRecordOf(product), twin.meta.platforms?.gank ?? folders.get(product.id)?.meta.platforms?.gank) } };
    const folder = path.join(productsDir, twin.dir);
    const changed = writeIfChanged(folder, 'meta.json', JSON.stringify(meta, null, 2));
    const described = writeIfChanged(folder, 'product.md', productMarkdown(meta));
    tally.matched++; tally[changed || described ? 'updated' : 'skipped']++;
    const own = folders.get(product.id);
    if (own && own.meta.platform === 'gank') {
      const aside = path.join(path.dirname(productsDir), 'merged');
      fs.mkdirSync(aside, { recursive: true });
      if (!fs.existsSync(path.join(aside, own.dir))) { fs.renameSync(path.join(productsDir, own.dir), path.join(aside, own.dir)); moveSidecar(path.join(productsDir, own.dir), path.join(aside, own.dir)); }
    }
  }
  return tally;
}

// What the dashboard lists: one entry per saved product, newest first.
export interface ProductItem extends ProductMeta { dir: string; platform: 'yapp' | 'gank' }
export function listProducts(productsDir: string): ProductItem[] {
  const items: ProductItem[] = [];
  if (!fs.existsSync(productsDir)) return items;
  for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
    const metaFile = sidecar(productsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.id) items.push({ ...meta, platform: meta.platform === 'gank' ? 'gank' : 'yapp', dir: entry.name });
    } catch { /* skipped */ }
  }
  const dateOf = (item: ProductItem) => item.platforms?.gank?.createdAt || item.createdAt;
  return items.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
}

// The Products page: each product once, with its Yapp side (the saved folder) and its Gank side (read live, so its sales are
// current), matched as above, newest first by Gank's release date where the product is on Gank, else Yapp's. A Gank product
// saved on its own is not listed from disk: its live data is used.
export interface ProductEntry { yapp: ProductItem | null; gank: GankProductCard | null; date: string }
export function productEntries(saved: ProductItem[], gank: GankProductCard[] | undefined): ProductEntry[] {
  const yapp = saved.filter(item => item.platform !== 'gank');
  const live = gank ?? [];
  const twins = matchProducts(yapp.map(item => ({ id: item.id, title: item.title })), live);
  const entries: ProductEntry[] = [
    ...yapp.map(item => {
      const match = live.find(candidate => twins.get(candidate.id) === item.id) ?? null;
      return { yapp: item, gank: match, date: match?.createdAt || match?.firstSaleAt || item.platforms?.gank?.createdAt || item.createdAt }; // the saved Gank date when Gank has not been read yet
    }),
    ...live.filter(item => !twins.has(item.id)).map(item => ({ yapp: null, gank: item, date: item.createdAt || item.firstSaleAt }))
  ];
  return entries.sort((a, b) => b.date.localeCompare(a.date));
}
