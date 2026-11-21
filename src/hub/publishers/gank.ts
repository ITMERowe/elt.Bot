import { PostPackage } from '../outbox';
import { hasGankSession, readCachedGank } from '../gank';
import { readCachedRate } from '../rates';
import { GankPlan, planGankPost } from './gankPlan';

// Posting to Gank. The planning (audience, tiers, price in dollars, media checks) is done and tested in gankPlan.ts.
// The one missing piece is the call that sends the plan: Gank's own editor (ganknow.com/post) makes it, and it has not
// been captured yet because that needs one real post. Until then publishing stops here, before anything is sent.
export const gankReady = (): string | null => (hasGankSession() ? null : 'no login, add your Gank login in Settings');

export function gankPlanFor(pkg: PostPackage): GankPlan {
  const summary = readCachedGank();
  if (!summary) throw new Error('Gank tiers are not loaded yet. Open the dashboard once with Gank connected, then try again.');
  return planGankPost(pkg, { idrPerUsd: readCachedRate()?.idrPerUsd, tiers: summary.tiers });
}

export async function publishToGank(pkg: PostPackage): Promise<void> {
  const plan = gankPlanFor(pkg); // throws with a clear reason if Gank cannot take this post as it is
  for (const warning of plan.warnings) console.log(`  gank: note, ${warning}`);
  throw new Error('Gank posting is not connected yet: the create-post call has not been captured. See docs/gank-posting-plan.md, step 1.');
}
