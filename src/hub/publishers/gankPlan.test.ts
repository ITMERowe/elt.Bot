import * as assert from 'assert';
import { categoryIdFor, createBody, gankTime, mediaItem, mimeFor, planGankPost } from './gankPlan';
import { PostPackage } from '../posting/outbox';

const tiers = [
  { id: 't1', name: 'Hot & Sticky', active: true, prices: [] },
  { id: 't2', name: 'Old tier', active: false, prices: [] }
];
const base: PostPackage = { name: 'p', title: 'Hi', caption: 'Hello', visibility: 'public', tiers: [], media: ['a.jpg', 'b.MP4'] };
const input = { idrPerUsd: 18000, tiers, fileSize: () => 1000 };

const pub = planGankPost(base, input);
assert.deepStrictEqual([pub.accessType, pub.tierIds, pub.price], ['public', [], undefined]);

const emoji = planGankPost({ ...base, visibility: 'members', tiers: ['Hot & Sticky'] }, { ...input, tiers: [{ id: 't9', name: '🔥 Hot & Sticky', active: true, prices: [] }] }); // Gank names a tier with an emoji, Yapp does not
assert.deepStrictEqual(emoji.tierIds, ['t9']);
const members = planGankPost({ ...base, visibility: 'members', tiers: ['hot & sticky'] }, input); // names match without case
assert.deepStrictEqual([members.accessType, members.tierIds], ['private', ['t1']]);
assert.throws(() => planGankPost({ ...base, visibility: 'members', tiers: ['Nope'] }, input), /no tier called "Nope"/);
assert.throws(() => planGankPost({ ...base, visibility: 'members', tiers: ['Old tier'] }, input), /no tier called/); // a switched-off tier is not offered

const ppv = planGankPost({ ...base, visibility: 'ppv', price: 45000 }, input);
assert.deepStrictEqual([ppv.accessType, ppv.price], ['payPerView', { currency: 'USD', price: 2.5 }]);
assert.ok(ppv.warnings.length);
// a post with its own dollar price: used as it is, no rate needed and no warning
const own = planGankPost({ ...base, visibility: 'ppv', price: 45000, priceUsd: 3 }, { ...input, idrPerUsd: undefined });
assert.deepStrictEqual([own.price, own.warnings], [{ currency: 'USD', price: 3 }, []]);
assert.throws(() => planGankPost({ ...base, visibility: 'ppv', price: 45000 }, { ...input, idrPerUsd: undefined }), /exchange rate/);
assert.throws(() => planGankPost({ ...base, visibility: 'ppv', price: 10 }, input), /under one cent/);

assert.throws(() => planGankPost({ ...base, media: ['a.webp'] }, input), /JPG, PNG, GIF and MP4 only: a.webp/);
assert.throws(() => planGankPost(base, { ...input, fileSize: () => 301 * 1024 * 1024 }), /300 MB/);
assert.throws(() => planGankPost({ ...base, caption: 'x'.repeat(10_001) }, input), /10000/);
assert.strictEqual(planGankPost({ ...base, publishAt: '2026-12-01T18:00:00+07:00' }, input).publishAt, '2026-12-01T18:00:00+07:00');

// a category rides along to Gank; without one the plan has none (Yapp never reads it)
assert.deepStrictEqual(planGankPost({ ...base, categories: ['Feet', 'PPV'] }, input).categories, ['Feet', 'PPV']);
assert.strictEqual(planGankPost(base, input).categories, undefined);

// the request body, as Gank's editor builds it (captured from ganknow.com/post)
const cats = [{ id: 'tag-feet', name: 'Feet', posts: 28 }, { id: 'tag-ppv', name: 'PPV', posts: 26 }];
assert.strictEqual(categoryIdFor(' feet ', cats), 'tag-feet');
assert.throws(() => categoryIdFor('Hands', cats), /no category called "Hands".*Feet, PPV/);
const item = mediaItem({ id: 'm1', url: 'https://media/x.png', file: 'C:/p/x.png' }, { content_type: 'image/png', blur_url: 'https://blur', thumbnail_url: null, nsfw_label_type: 'SFW' }, 0);
assert.deepStrictEqual([item.id, item.type, item.name, item.blurUrl, item.thumbUrl, item.isPrimary, item.sort, 'thumbnail_url' in item], ['m1', 'image', 'x.png', 'https://blur', 'https://media/x.png', true, 0, false]);
assert.strictEqual(mediaItem({ id: 'm2', url: 'u', file: 'v.MP4' }, {}, 1).type, 'video');
assert.strictEqual(mimeFor('a.JPG'), 'image/jpeg');
const allTiers = ['t1', 't2'];
const bodyPublic = createBody(planGankPost({ ...base, categories: ['Feet'] }, input), allTiers, [item], cats);
assert.deepStrictEqual([bodyPublic.accessType, bodyPublic.userMemberships, bodyPublic.postTags, 'postPrices' in bodyPublic], ['public', [{ membership_setting_id: 't1' }, { membership_setting_id: 't2' }], ['tag-feet'], false]);
const bodyTwo = createBody(planGankPost({ ...base, categories: ['Feet', 'PPV'] }, input), allTiers, [], cats); // several categories: one tag id each
assert.strictEqual(JSON.stringify(bodyTwo.postTags), JSON.stringify(['tag-feet', 'tag-ppv']));
const bodyMembers = createBody(planGankPost({ ...base, visibility: 'members', tiers: ['Hot & Sticky'] }, input), allTiers, [], cats);
assert.deepStrictEqual([bodyMembers.accessType, bodyMembers.userMemberships, 'postTags' in bodyMembers], ['private', [{ membership_setting_id: 't1' }], false]);
const bodyPpv = createBody(planGankPost({ ...base, visibility: 'ppv', price: 45000 }, input), allTiers, [], cats);
assert.deepStrictEqual([bodyPpv.accessType, bodyPpv.userMemberships, bodyPpv.postPrices], ['payPerView', [], { currency: 'US', price: 2.5 }]);
assert.throws(() => createBody(planGankPost({ ...base, categories: ['Hands'] }, input), allTiers, [], cats), /no category/);

// scheduling: the editor sends publishAt in UTC+7
assert.strictEqual(gankTime('2026-11-25T15:30:00.000Z'), '2026-11-25T22:30:00+07:00');
assert.strictEqual(gankTime('2026-11-25T22:30:00+07:00'), '2026-11-25T22:30:00+07:00');
assert.strictEqual(createBody(planGankPost({ ...base, publishAt: '2026-11-25T15:30:00.000Z' }, input), allTiers, [], cats).publishAt, '2026-11-25T22:30:00+07:00');
assert.strictEqual('publishAt' in bodyPublic, false);

console.log('gank plan tests passed');
