import * as fs from 'fs';
import * as path from 'path';
import { PostPackage } from '../posting/outbox';
import { GankCategory, GankTier } from '../platforms/gank';

// Turns a post package (written for Yapp: rupiah, Yapp tier names) into what Gank's editor asks for.
// Pure: no network, so every rule here is tested. The call that sends it is in gank.ts (publishers).
export type GankAccess = 'public' | 'private' | 'payPerView'; // the same accessType the read API returns

export interface GankPlan {
  accessType: GankAccess;
  title: string;
  content: string;
  tierIds: string[]; // private (members) posts
  price?: { currency: 'USD'; price: number }; // payPerView posts
  publishAt?: string;
  categories?: string[];
  files: string[];
  warnings: string[];
}

// What Gank's upload box accepts (seen on ganknow.com/post): JPG, JPEG, PNG, MP4 or GIF, up to 300 MB (1 GB with Boost).
const GANK_MEDIA = /\.(jpe?g|png|gif|mp4)$/i;
export const GANK_MAX_BYTES = 300 * 1024 * 1024;
export const GANK_MAX_CONTENT = 10_000;

// What the editor sends (captured from ganknow.com/post, 2026-11-22): POST api.ganknow.com/v1/posts
//   { title, content, postMedia: [...], accessType: public | private | payPerView,
//     userMemberships: [{ membership_setting_id }], postPrices?: { currency: "US", price }, postTags?: [tag ids], publishAt? }
// The editor sends every active tier with a public post, none with pay per view, and the ticked ones with members only.
export interface GankMediaItem { [field: string]: unknown }
export function createBody(plan: GankPlan, activeTierIds: string[], media: GankMediaItem[], categories: GankCategory[]): Record<string, unknown> {
  const memberships = plan.accessType === 'private' ? plan.tierIds : plan.accessType === 'public' ? activeTierIds : [];
  return {
    title: plan.title,
    content: plan.content,
    postMedia: media,
    accessType: plan.accessType,
    userMemberships: memberships.map(id => ({ membership_setting_id: id })),
    ...(plan.publishAt ? { publishAt: gankTime(plan.publishAt) } : {}),
    ...(plan.price ? { postPrices: { currency: 'US', price: plan.price.price } } : {}),
    ...(plan.categories?.length ? { postTags: plan.categories.map(name => categoryIdFor(name, categories)) } : {})
  };
}

// The editor's schedule picker is fixed to UTC+7 and sends "2026-11-25T22:30:00+07:00" as publishAt (captured 2026-11-22).
export const gankTime = (iso: string): string => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 19) + '+07:00';

// Gank names a category by an id; our post carries the name. Never create a new one by guessing.
export function categoryIdFor(name: string, categories: GankCategory[]): string {
  const found = categories.find(category => key(category.name) === key(name));
  if (!found) throw new Error(`Gank has no category called "${name}". Gank's categories: ${categories.map(category => category.name).join(', ') || 'none'}.`);
  return found.id;
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', mp4: 'video/mp4' };
export const mimeFor = (file: string): string => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';

// The media object the editor puts in postMedia: Gank's own record of the upload (GET api-v2/media/<id>?public=true)
// plus the fields the editor adds. blur_url and thumbnail_url are renamed, as the editor does.
export function mediaItem(upload: { id: string; url: string; file: string }, info: any, index: number): GankMediaItem {
  const { blur_url: blurUrl, thumbnail_url: _thumbnail, ...rest } = info ?? {};
  const name = path.basename(upload.file);
  return {
    ...rest, id: upload.id, url: upload.url, thumbUrl: upload.url, blurUrl,
    type: mimeFor(upload.file).startsWith('video/') ? 'video' : 'image', name,
    metadata: { tag: info?.nsfw_label_type ?? 'SFW' }, isPrimary: index === 0, sort: index
  };
}

export interface PlanInput { idrPerUsd?: number; tiers: GankTier[]; fileSize?: (file: string) => number }

// Gank's tier names carry an emoji ("🔥 Hot & Sticky") that Yapp's do not, so names match by letters, digits and & only.
export const key = (name: string) => name.replace(/[^\p{L}\p{N}&\s]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

export function planGankPost(pkg: PostPackage, input: PlanInput): GankPlan {
  const warnings: string[] = [];
  if (pkg.caption.length > GANK_MAX_CONTENT) throw new Error(`The caption is ${pkg.caption.length} characters; Gank allows ${GANK_MAX_CONTENT}.`);

  const bad = pkg.media.filter(file => !GANK_MEDIA.test(file));
  if (bad.length) throw new Error(`Gank takes JPG, PNG, GIF and MP4 only: ${bad.map(file => path.basename(file)).join(', ')}.`);
  const sizeOf = input.fileSize ?? (file => fs.statSync(file).size);
  const big = pkg.media.filter(file => sizeOf(file) > GANK_MAX_BYTES);
  if (big.length) throw new Error(`Over Gank's 300 MB limit: ${big.map(file => path.basename(file)).join(', ')}.`);

  const plan: GankPlan = { accessType: 'public', title: pkg.title, content: pkg.caption, tierIds: [], files: pkg.media, warnings };
  if (pkg.publishAt) plan.publishAt = pkg.publishAt;
  if (pkg.categories?.length) plan.categories = pkg.categories;

  if (pkg.visibility === 'members') {
    plan.accessType = 'private';
    const live = input.tiers.filter(tier => tier.active);
    const byName = new Map(live.map(tier => [key(tier.name), tier]));
    const missing = pkg.tiers.filter(name => !byName.has(key(name)));
    // The tiers are named by Yapp; Gank has its own. Never guess a different tier: that would show the post to the wrong people.
    if (missing.length) throw new Error(`Gank has no tier called ${missing.map(name => `"${name}"`).join(', ')}. Gank's tiers: ${live.map(tier => tier.name).join(', ') || 'none'}.`);
    plan.tierIds = pkg.tiers.map(name => byName.get(key(name))!.id);
  } else if (pkg.visibility === 'ppv') {
    plan.accessType = 'payPerView';
    if (pkg.priceUsd !== undefined) {
      plan.price = { currency: 'USD', price: pkg.priceUsd }; // the post has its own dollar price: used as it is, no conversion
    } else {
      if (!input.idrPerUsd) throw new Error('No exchange rate yet, so the pay per view price cannot be converted to dollars.');
      const usd = Math.round(((pkg.price as number) / input.idrPerUsd) * 100) / 100;
      if (usd <= 0) throw new Error(`Rp${pkg.price} is under one cent.`);
      plan.price = { currency: 'USD', price: usd };
      warnings.push(`Pay per view Rp${pkg.price} becomes $${usd.toFixed(2)} on Gank (rate ${Math.round(input.idrPerUsd)}), so the two prices are not exactly equal.`);
    }
  }
  return plan;
}
