import * as assert from 'assert';
import { parsePlan } from './backfillRun';

// Yapp and Gank: one "would post" line per post, "skip" lines carry the reason
const plain = [
  '3 saved posts are only on Gank (dry run: nothing is posted, add --live to post)',
  'would post 2026-01-02 First (members, Hot & Sticky, 3 files)',
  'skip 2026-01-03 Second: Yapp has no tier named Melting & Dripping',
  'would post 2026-01-04 Third (ppv Rp100000 / $6, 1 files)',
  '2 would be posted, 0 done in total. '
].join('\n');
assert.deepStrictEqual(parsePlan('yapp', plain), { to: 'yapp', postable: 2, skipped: [{ name: '2026-01-03 Second', reason: 'Yapp has no tier named Melting & Dripping' }] });

// Patreon: the tool prints its own total
const patreon = ['posting 2026-01-02 First (members, 3 images)', '  [dry] post: 2026-01-02 Armpits', 'skip 2026-01-05 Clip: has video with no turbo link yet', 'dry run, add --live to post: would post 7; 120 posts and 20 products already done'].join('\n');
assert.deepStrictEqual(parsePlan('patreon', patreon), { to: 'patreon', postable: 7, skipped: [{ name: '2026-01-05 Clip', reason: 'has video with no turbo link yet' }] });
assert.strictEqual(parsePlan('gank', '0 saved posts are only on Yapp\n0 would be posted').postable, 0);
console.log('backfill run tests passed');
