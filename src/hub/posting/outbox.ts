import * as fs from 'fs';
import * as path from 'path';

// A post to publish is a folder: caption.txt (posted as written, first line is the title), the media files and
// post.json, which is required so nothing goes out public by accident:
//   {"visibility": "public"}
//   {"visibility": "members", "tiers": ["Hot & Sticky"]}   membership tiers that can see it
//   {"visibility": "ppv", "price": 25000}                   pay per view, price in rupiah
// Any of them may add "publishAt": "2026-12-01T18:00:00+07:00" to schedule the post on the platform instead of posting now.
export type Visibility = 'public' | 'members' | 'ppv';

export interface PostPackage {
  name: string;
  title: string;
  caption: string;
  visibility: Visibility;
  tiers: string[]; // members posts only
  price?: number; // ppv posts only, rupiah
  priceUsd?: number; // ppv posts only, set when the price was typed in dollars: Gank and Patreon use it as it is, Yapp gets the rupiah in price
  publishAt?: string; // ISO time, schedules the post on the platform
  categories?: string[]; // post categories by name (a post can be in several); only platforms that have categories (Gank) use them, the others ignore them
  yappCaption?: string; // what Yapp posts when the post has its own title: the title, a blank line, the caption; or the title alone (Yapp has no separate title)
  paidText?: string; // text only paying people see (a product's download links); only Patreon uses it
  media: string[];
}

// post.json "categories": ["Feet", "PPV"] (or the older single "category": "Feet"): trimmed, no repeats, none when empty
const categoryNames = (value: unknown): string[] | undefined => {
  const names = [...new Set((Array.isArray(value) ? value : [value]).filter((name): name is string => typeof name === 'string').map(name => name.trim()).filter(Boolean))];
  return names.length ? names : undefined;
};

export const MEDIA_FILE = /\.(jpe?g|jfif|png|gif|webp|bmp|mp4|mov|webm)$/i;

export function readPackage(folder: string): PostPackage {
  const dir = path.resolve(folder);
  const captionFile = path.join(dir, 'caption.txt');
  const settingsFile = path.join(dir, 'post.json');
  if (!fs.existsSync(captionFile)) throw new Error(`${dir}: caption.txt is missing`);
  if (!fs.existsSync(settingsFile)) throw new Error(`${dir}: post.json is missing, add {"visibility": "public"}, {"visibility": "members", "tiers": [...]} or {"visibility": "ppv", "price": 25000}`);

  const { visibility, tiers, price, priceUsd, publishAt, category, categories, title: named } = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  if (!['public', 'members', 'ppv'].includes(visibility)) throw new Error(`${settingsFile}: visibility must be "public", "members" or "ppv"`);
  if (visibility === 'members' && !(Array.isArray(tiers) && tiers.length && tiers.every(tier => typeof tier === 'string' && tier.trim()))) {
    throw new Error(`${settingsFile}: members posts need "tiers", e.g. ["Hot & Sticky"]`);
  }
  if (visibility === 'ppv' && !(Number.isInteger(price) && price > 0)) throw new Error(`${settingsFile}: ppv posts need "price" in rupiah, e.g. 25000`);
  if (priceUsd !== undefined && !(typeof priceUsd === 'number' && priceUsd >= 0.01 && Math.abs(priceUsd * 100 - Math.round(priceUsd * 100)) < 1e-6)) throw new Error(`${settingsFile}: priceUsd must be dollars with at most two decimals, e.g. 3.5`);
  if (publishAt !== undefined && !(typeof publishAt === 'string' && !Number.isNaN(Date.parse(publishAt)))) {
    throw new Error(`${settingsFile}: publishAt must be a date with a time zone, e.g. "2026-12-01T18:00:00+07:00"`);
  }

  const body = fs.readFileSync(captionFile, 'utf8').trim();
  const title = typeof named === 'string' ? named.trim() : '';
  if (!body && !title) throw new Error(`${captionFile} is empty`);
  const caption = body; // empty stays empty: a post with only a title has no text (Yapp posts the title, Gank and Patreon show the title alone)

  const media = fs.readdirSync(dir).filter(file => MEDIA_FILE.test(file)).sort().map(file => path.join(dir, file));
  return {
    name: path.basename(dir),
    title: title || caption.split('\n')[0],
    caption,
    yappCaption: title ? (caption ? `${title}\n\n${caption}` : title) : undefined, // Yapp has one text: the title, a blank line, the caption; or the title alone
    visibility,
    tiers: visibility === 'members' ? tiers : [],
    price: visibility === 'ppv' ? price : undefined,
    priceUsd: visibility === 'ppv' ? priceUsd : undefined,
    publishAt: publishAt ? new Date(publishAt).toISOString() : undefined,
    categories: categoryNames(categories ?? category),
    media
  };
}

// Pay per view minimum stated in Yapp's docs. The live app can differ per account, so this only drives a warning.
export const DOCS_PPV_MINIMUM = 20_000;

export function audienceText(visibility: Visibility, tiers: string[] = [], price?: number | null): string {
  if (visibility === 'members') return tiers.length ? `members (${tiers.join(', ')})` : 'members only';
  if (visibility === 'ppv') return price ? `pay per view Rp${price}` : 'pay per view';
  return 'public';
}

export const describeAudience = (pkg: PostPackage): string => audienceText(pkg.visibility, pkg.tiers, pkg.price);
