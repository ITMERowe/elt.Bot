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
  publishAt?: string; // ISO time, schedules the post on the platform
  media: string[];
}

export const MEDIA_FILE = /\.(jpe?g|jfif|png|gif|webp|bmp|mp4|mov|webm)$/i;

export function readPackage(folder: string): PostPackage {
  const dir = path.resolve(folder);
  const captionFile = path.join(dir, 'caption.txt');
  const settingsFile = path.join(dir, 'post.json');
  if (!fs.existsSync(captionFile)) throw new Error(`${dir}: caption.txt is missing`);
  if (!fs.existsSync(settingsFile)) throw new Error(`${dir}: post.json is missing, add {"visibility": "public"}, {"visibility": "members", "tiers": [...]} or {"visibility": "ppv", "price": 25000}`);

  const { visibility, tiers, price, publishAt } = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  if (!['public', 'members', 'ppv'].includes(visibility)) throw new Error(`${settingsFile}: visibility must be "public", "members" or "ppv"`);
  if (visibility === 'members' && !(Array.isArray(tiers) && tiers.length && tiers.every(tier => typeof tier === 'string' && tier.trim()))) {
    throw new Error(`${settingsFile}: members posts need "tiers", e.g. ["Hot & Sticky"]`);
  }
  if (visibility === 'ppv' && !(Number.isInteger(price) && price > 0)) throw new Error(`${settingsFile}: ppv posts need "price" in rupiah, e.g. 25000`);
  if (publishAt !== undefined && !(typeof publishAt === 'string' && !Number.isNaN(Date.parse(publishAt)))) {
    throw new Error(`${settingsFile}: publishAt must be a date with a time zone, e.g. "2026-12-01T18:00:00+07:00"`);
  }

  const caption = fs.readFileSync(captionFile, 'utf8').trim();
  if (!caption) throw new Error(`${captionFile} is empty`);

  const media = fs.readdirSync(dir).filter(file => MEDIA_FILE.test(file)).sort().map(file => path.join(dir, file));
  return {
    name: path.basename(dir),
    title: caption.split('\n')[0],
    caption,
    visibility,
    tiers: visibility === 'members' ? tiers : [],
    price: visibility === 'ppv' ? price : undefined,
    publishAt: publishAt ? new Date(publishAt).toISOString() : undefined,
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
