import * as assert from 'assert';
import { planGankPost } from './gankPlan';
import { PostPackage } from '../outbox';

const tiers = [
  { id: 't1', name: 'Hot & Sticky', active: true, prices: [] },
  { id: 't2', name: 'Old tier', active: false, prices: [] }
];
const base: PostPackage = { name: 'p', title: 'Hi', caption: 'Hello', visibility: 'public', tiers: [], media: ['a.jpg', 'b.MP4'] };
const input = { idrPerUsd: 18000, tiers, fileSize: () => 1000 };

const pub = planGankPost(base, input);
assert.deepStrictEqual([pub.accessType, pub.tierIds, pub.price], ['public', [], undefined]);

const members = planGankPost({ ...base, visibility: 'members', tiers: ['hot & sticky'] }, input); // names match without case
assert.deepStrictEqual([members.accessType, members.tierIds], ['private', ['t1']]);
assert.throws(() => planGankPost({ ...base, visibility: 'members', tiers: ['Nope'] }, input), /no tier called "Nope"/);
assert.throws(() => planGankPost({ ...base, visibility: 'members', tiers: ['Old tier'] }, input), /no tier called/); // a switched-off tier is not offered

const ppv = planGankPost({ ...base, visibility: 'ppv', price: 45000 }, input);
assert.deepStrictEqual([ppv.accessType, ppv.price], ['payPerView', { currency: 'USD', price: 2.5 }]);
assert.ok(ppv.warnings.length);
assert.throws(() => planGankPost({ ...base, visibility: 'ppv', price: 45000 }, { ...input, idrPerUsd: undefined }), /exchange rate/);
assert.throws(() => planGankPost({ ...base, visibility: 'ppv', price: 10 }, input), /under one cent/);

assert.throws(() => planGankPost({ ...base, media: ['a.webp'] }, input), /JPG, PNG, GIF and MP4 only: a.webp/);
assert.throws(() => planGankPost(base, { ...input, fileSize: () => 301 * 1024 * 1024 }), /300 MB/);
assert.throws(() => planGankPost({ ...base, caption: 'x'.repeat(10_001) }, input), /10000/);
assert.strictEqual(planGankPost({ ...base, publishAt: '2026-12-01T18:00:00+07:00' }, input).publishAt, '2026-12-01T18:00:00+07:00');

console.log('gank plan tests passed');
