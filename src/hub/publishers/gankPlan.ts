import * as fs from 'fs';
import * as path from 'path';
import { PostPackage } from '../outbox';
import { GankTier } from '../gank';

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
  files: string[];
  warnings: string[];
}

// What Gank's upload box accepts (seen on ganknow.com/post): JPG, JPEG, PNG, MP4 or GIF, up to 300 MB (1 GB with Boost).
const GANK_MEDIA = /\.(jpe?g|png|gif|mp4)$/i;
export const GANK_MAX_BYTES = 300 * 1024 * 1024;
export const GANK_MAX_CONTENT = 10_000;

export interface PlanInput { idrPerUsd?: number; tiers: GankTier[]; fileSize?: (file: string) => number }

const key = (name: string) => name.trim().toLowerCase();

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
    if (!input.idrPerUsd) throw new Error('No exchange rate yet, so the pay per view price cannot be converted to dollars.');
    const usd = Math.round(((pkg.price as number) / input.idrPerUsd) * 100) / 100;
    if (usd <= 0) throw new Error(`Rp${pkg.price} is under one cent.`);
    plan.price = { currency: 'USD', price: usd };
    warnings.push(`Pay per view Rp${pkg.price} becomes $${usd.toFixed(2)} on Gank (rate ${Math.round(input.idrPerUsd)}), so the two prices are not exactly equal.`);
  }
  return plan;
}
