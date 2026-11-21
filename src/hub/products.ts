import * as fs from 'fs';
import * as path from 'path';
import type { Download } from './backup';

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
}

const decode = (text: unknown): string => String(text ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'untitled';
const extensionOf = (url: string): string => { try { return new URL(url).pathname.match(/\.\w+$/)?.[0] ?? '.bin'; } catch { return '.bin'; } };

export function productMeta(detail: any): ProductMeta {
  const price: number | null = typeof detail.price === 'number' ? detail.price : null;
  const discounted = detail.isSetDiscount && typeof detail.discount === 'number' && price !== null;
  const salePrice = !discounted ? price : detail.discountType === 'percentage' ? Math.round(price! * (1 - detail.discount / 100)) : Math.max(0, price! - detail.discount);
  const id = String(detail.uuid);
  return {
    id,
    title: decode(detail.title).trim() || 'Untitled',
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
    description: decode(detail.description).trim(),
    privateDescription: decode(detail.privateDescription).trim(),
    links: (detail.embedLinks || []).filter((link: any) => link?.url).map((link: any) => ({ label: decode(link.label), url: String(link.url) })),
    thumbnail: null,
    images: [],
    files: []
  };
}

export const productFolder = (meta: ProductMeta): string => `${meta.createdAt.slice(0, 10)}-${slug(meta.title)}-${meta.id.slice(0, 8)}`;

// product id -> folder name
export function indexProducts(productsDir: string): Map<string, string> {
  const known = new Map<string, string>();
  if (!fs.existsSync(productsDir)) return known;
  for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
    const metaFile = path.join(productsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try { const id = JSON.parse(fs.readFileSync(metaFile, 'utf8')).id; if (id) known.set(id, entry.name); } catch { /* unreadable: treated as not saved */ }
  }
  return known;
}

// Saves one product. Saved images are skipped, missing ones retried, details (sales, price, status) refreshed.
export async function saveProduct(productsDir: string, known: Map<string, string>, detail: any, download: Download): Promise<{ result: 'added' | 'updated' | 'skipped'; failed: number }> {
  const meta = productMeta(detail);
  const existing = known.get(meta.id);
  const dir = path.join(productsDir, existing ?? productFolder(meta));
  fs.mkdirSync(dir, { recursive: true });

  let downloaded = 0;
  let failed = 0;
  const fetchTo = async (url: string, name: string): Promise<boolean> => {
    const dest = path.join(dir, name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return true;
    try { await download(url, dest); downloaded++; return true; } catch { failed++; return false; }
  };
  if (detail.thumbnailImage) { const name = `thumbnail${extensionOf(detail.thumbnailImage)}`; if (await fetchTo(detail.thumbnailImage, name)) meta.thumbnail = name; }
  for (const [i, image] of (detail.productImages || []).entries()) {
    if (!image?.url) continue;
    const name = `image-${i + 1}${extensionOf(image.url)}`;
    if (await fetchTo(image.url, name)) meta.images.push(name);
  }
  // shortcut: files Yapp itself holds are saved if their record has a url; none of this account's products have any, so the field names are a guess
  for (const [i, file] of (detail.productFiles || []).entries()) {
    if (!file?.url) continue;
    const name = `file-${i + 1}${extensionOf(file.url)}`;
    if (await fetchTo(file.url, name)) meta.files.push(name);
  }

  const price = (amount: number | null) => (amount === null ? 'n/a' : `Rp${amount.toLocaleString('en-US')}`);
  const lines = [
    `# ${meta.title}`, '',
    `${meta.status}, ${price(meta.salePrice)}${meta.discount !== null ? ` (was ${price(meta.price)})` : ''}, ${meta.sales} sales, ${price(meta.revenue)} revenue`,
    meta.url, '',
    meta.description, '',
    ...(meta.privateDescription ? ['Inside:', meta.privateDescription, ''] : []),
    ...(meta.links.length ? ['Links:', ...meta.links.map(link => `- ${link.label ? `${link.label}: ` : ''}${link.url}`), ''] : [])
  ];
  const write = (file: string, text: string): boolean => {
    const target = path.join(dir, file);
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === text) return false;
    fs.writeFileSync(target, text, 'utf8');
    return true;
  };
  const changed = write('meta.json', JSON.stringify(meta, null, 2));
  write('product.md', lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
  known.set(meta.id, path.basename(dir));
  return { result: !existing ? 'added' : downloaded || changed ? 'updated' : 'skipped', failed };
}

// What the dashboard lists: one entry per saved product, newest first.
export interface ProductItem extends ProductMeta { dir: string }
export function listProducts(productsDir: string): ProductItem[] {
  const items: ProductItem[] = [];
  if (!fs.existsSync(productsDir)) return items;
  for (const entry of fs.readdirSync(productsDir, { withFileTypes: true })) {
    const metaFile = path.join(productsDir, entry.name, 'meta.json');
    if (!entry.isDirectory() || !fs.existsSync(metaFile)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.id) items.push({ ...meta, dir: entry.name });
    } catch { /* skipped */ }
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
