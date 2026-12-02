import * as assert from 'assert';
import { audienceOf, captionMatches, decodeHtml, fullSizeUrl, gankIdOf, LocalPost, matchingTitle, missingSizes, normalizeGankPost, planMatches, sameSizes, textKey, yappIdOf, GankPost } from './merge';

// ids of saved posts: one saved before platforms existed is a Yapp post
assert.strictEqual(yappIdOf({ id: 'y1' }), 'y1');
assert.strictEqual(yappIdOf({ id: 'g1', platforms: { gank: { id: 'g1' } } }), undefined); // a Gank-only post is not on Yapp
assert.strictEqual(yappIdOf({ id: 'y1', platforms: { yapp: { id: 'y1' }, gank: { id: 'g1' } } }), 'y1');
assert.strictEqual(gankIdOf({ id: 'y1' }), undefined);
assert.strictEqual(gankIdOf({ id: 'y1', platforms: { gank: { id: 'g1' } } }), 'g1');

assert.strictEqual(decodeHtml('i&#39;ll &amp; you&#x27;re'), "i'll & you're");
assert.strictEqual(textKey('New cosplay - for CF23!! 🎀'), 'newcosplayforcf23');
assert.strictEqual(audienceOf('payPerView'), 'ppv');
assert.strictEqual(audienceOf('private'), 'members');
assert.strictEqual(audienceOf('public'), 'public');

// a Gank post as the API returns it
const gank = normalizeGankPost({
  id: 'g1', title: 'new cosplay for CF23', content: 'i&#39;ll be cosplaying her for CF', accessType: 'private', createdAt: '2026-10-24T11:00:56Z',
  postMedia: [{ url: 'https://m/2.jpg', type: 'image', sort: 1 }, { url: 'https://m/1.jpg', type: 'image', sort: 0 }, { type: 'image' }],
  userMemberships: [{ title: '🔥 Hot &amp; Sticky' }], postPrices: null, postSummary: { count_like: 5 }, isPinned: false
});
assert.deepStrictEqual(gank.media.map(item => item.url), ['https://m/1.jpg', 'https://m/2.jpg']); // by sort, entries without a url dropped
assert.deepStrictEqual(gank.tiers, ['🔥 Hot & Sticky']);
assert.strictEqual(gank.content, "i'll be cosplaying her for CF");
assert.strictEqual(gank.price, null);
assert.strictEqual(gank.likes, 5);
assert.deepStrictEqual(gank.categories, []);
// pictures are saved at full size: Gank's small copy address gets "=s0" (the original); other addresses stay
assert.strictEqual(fullSizeUrl('https://lh3.googleusercontent.com/abc123=w340-h600'), 'https://lh3.googleusercontent.com/abc123=s0');
assert.strictEqual(fullSizeUrl('https://lh3.googleusercontent.com/abc123'), 'https://lh3.googleusercontent.com/abc123=s0');
assert.strictEqual(fullSizeUrl('https://cdn.example.com/video.mp4'), 'https://cdn.example.com/video.mp4');
assert.strictEqual(normalizeGankPost({ id: 'p', title: 'x', postMedia: [{ url: 'https://lh3.googleusercontent.com/zz=s340', type: 'image', sort: 1 }] }).media[0].url, 'https://lh3.googleusercontent.com/zz=s0');
assert.deepStrictEqual(normalizeGankPost({ id: 'p', title: 'x', postTags: [{ id: 'a', name: 'Booties' }, { id: 'b', name: 'PPV' }] }).categories, ['Booties', 'PPV']); // a post can be in several
assert.strictEqual(normalizeGankPost({ id: 'p', title: 'x', accessType: 'payPerView', postPrices: { currency: 'USD', price: 10 } }).price, 10);
assert.strictEqual(normalizeGankPost({ id: 'p', title: 'x', accessType: 'public', postPrices: { price: 10 } }).price, null); // a price only counts for pay per view

// the title to show is the part Yapp's caption and Gank's title agree on
assert.strictEqual(matchingTitle("new cosplay for CF23 - i'll be cosplaying her for CF", 'new cosplay for CF23'), 'new cosplay for CF23');
assert.strictEqual(matchingTitle('im back from CF - sorry for not posting much, was super busy', 'im back from CF'), 'im back from CF');
assert.strictEqual(matchingTitle('Minipack - Latex Tied Up - buy the full pack in my shop', 'Minipack - Latex Tied Up'), 'Minipack - Latex Tied Up'); // a dash inside the title stays
assert.strictEqual(matchingTitle('front or back ??', 'front or back?'), 'front or back'); // the part before they differ, trailing punctuation dropped
assert.strictEqual(matchingTitle('Nice hot shower', 'nice hot shower'), 'Nice hot shower'); // case is ignored; Yapp's spelling is shown
assert.strictEqual(matchingTitle('hi there - i havent had the time', 'HI THERE'), 'hi there');
assert.strictEqual(matchingTitle('totally different caption', 'Another title'), 'Another title'); // nothing shared: Gank's title
assert.strictEqual(matchingTitle('ab - cd', 'ab'), 'ab'); // Gank's whole title is the start of Yapp's caption
assert.strictEqual(matchingTitle('how do i look?', 'how do i look?'), 'how do i look?'); // they agree completely: nothing is trimmed
assert.strictEqual(matchingTitle('what? - blah', 'what?'), 'what?'); // a mark that belongs to Gank's title stays
assert.strictEqual(matchingTitle('abcdef xyz', 'abcdef - uvw'), 'abcdef'); // they stop agreeing at the separator: trimmed
assert.strictEqual(matchingTitle('zz1', 'zz2'), 'zz2'); // under three characters in common: Gank's title
assert.strictEqual(matchingTitle('', 'only gank'), 'only gank');
assert.strictEqual(matchingTitle('only yapp', ''), 'only yapp');
assert.strictEqual(matchingTitle('say &#34;hi&#34; - more', 'say "hi"'), 'say "hi"'); // entities are decoded before comparing

// Yapp's first line is Gank's title, or title and text joined
assert.ok(captionMatches('new cosplay for CF23', gank));
assert.ok(captionMatches("new cosplay for CF23 - i'll be cosplaying her for CF", gank)); // title - text
assert.ok(captionMatches('New cosplay for CF23 - i’ll be cosplaying', gank)); // a prefix of title and text
assert.ok(!captionMatches('front or back?', gank));
assert.ok(!captionMatches('ab', { title: 'abcdef', content: '' })); // too short to count as a prefix

assert.ok(sameSizes([3, 1, 2], [1, 2, 3]));
assert.ok(!sameSizes([1, 2], [1, 3]));
assert.ok(!sameSizes(undefined, [1]));

const post = (id: string, title: string, audience: GankPost['audience'], sizes: number[], content = ''): GankPost => ({ id, title, content, audience, tiers: [], price: null, createdAt: '2026-01-01T00:00:00Z', publishAt: null, pinned: false, categories: [], likes: 0, shares: 0, comments: 0, media: sizes.map((_, i) => ({ url: `https://m/${id}-${i}.jpg`, type: 'image', sort: i })), sizes });
const local = (dir: string, title: string, visibility: string, sizes: number[], hasGank = false): LocalPost => ({ dir, title, visibility, files: sizes.length, sizes, hasGank });

// unique matches, a Gank-only post, an audience mismatch, a post that already has its Gank record
let plan = planMatches(
  [local('a', 'yor mommy', 'members', [10, 20]), local('b', 'i miss you - so much', 'members', [5]), local('c', 'front or back?', 'public', [7]), local('d', 'old', 'members', [1], true)],
  [post('g1', 'yor mommy', 'members', [10, 20]), post('g2', 'i miss you', 'members', [5], 'so much'), post('g3', 'only on gank', 'public', [9]), post('g4', 'front or back?', 'members', [7]), post('g5', 'old', 'members', [1])]
);
assert.deepStrictEqual(plan.matched, [{ local: 'a', gank: 'g1' }, { local: 'b', gank: 'g2' }, { local: 'c', gank: 'g4', differs: ['audience: Yapp public, Gank members'] }]);
assert.deepStrictEqual(plan.gankOnly.sort(), ['g3', 'g5']); // g3 is only on Gank; g5: its local already has a Gank record
assert.deepStrictEqual(plan.ambiguous, []);

// the looser second pass: the same caption with one more or fewer file, or another audience, if the two only fit each other
plan = planMatches(
  [local('l1', 'i miss you', 'members', [1, 2, 3]), local('l2', 'minipack school girl', 'ppv', [4, 5]), local('l3', 'far off', 'public', [9])],
  [post('g1', 'i miss you', 'members', [1, 2, 3, 4]), post('g2', 'Minipack - School Girl', 'members', [4, 5]), post('g3', 'far off', 'public', [9, 9, 9])]
);
assert.deepStrictEqual(plan.matched.sort((a, b) => a.gank.localeCompare(b.gank)), [
  { local: 'l1', gank: 'g1', differs: ['files: Yapp 3, Gank 4'] },
  { local: 'l2', gank: 'g2', differs: ['audience: Yapp ppv, Gank members'] }
]);
assert.deepStrictEqual(plan.gankOnly, ['g3']); // two more files than the saved post: not the same post
// two Gank posts that both loosely fit one saved post: neither is merged
plan = planMatches([local('l1', 'twin', 'public', [1, 2])], [post('g1', 'twin', 'public', [1, 2, 3]), post('g2', 'twin', 'public', [1])]);
assert.deepStrictEqual(plan.matched, []);
assert.deepStrictEqual(plan.gankOnly.sort(), ['g1', 'g2']);
assert.deepStrictEqual(missingSizes(3, [10, 20], [10, 20, 30]), [2]); // only the third file is new
assert.deepStrictEqual(missingSizes(2, [10, 20], [20, 10]), []); // any order
assert.deepStrictEqual(missingSizes(2, [10, 10], [10, 10]), []); // each saved file counts once
assert.deepStrictEqual(missingSizes(2, [10], [10, 10]), [1]);
assert.deepStrictEqual(missingSizes(2, undefined, undefined), [0, 1]); // sizes unknown: all of them

// two look-alike posts: file sizes tell them apart
plan = planMatches(
  [local('l1', 'youre very lucky yknow', 'members', [100]), local('l2', 'youre very lucky yknow', 'members', [200])],
  [post('g1', 'youre very lucky yknow', 'members', [200]), post('g2', 'youre very lucky yknow', 'members', [100])]
);
assert.deepStrictEqual(plan.matched.sort((a, b) => a.gank.localeCompare(b.gank)), [{ local: 'l2', gank: 'g1' }, { local: 'l1', gank: 'g2' }]);

// look-alikes with identical files are interchangeable: paired in order, nothing left over
plan = planMatches(
  [local('l1', 'same', 'public', [50]), local('l2', 'same', 'public', [50])],
  [post('g1', 'same', 'public', [50]), post('g2', 'same', 'public', [50])]
);
assert.strictEqual(plan.matched.length, 2);
assert.strictEqual(new Set(plan.matched.map(pair => pair.local)).size, 2);
assert.deepStrictEqual([plan.gankOnly, plan.ambiguous], [[], []]);

// look-alikes with no size to go on are flagged, not guessed
plan = planMatches(
  [{ dir: 'l1', title: 'same', visibility: 'public', files: 1, hasGank: false }, { dir: 'l2', title: 'same', visibility: 'public', files: 1, hasGank: false }],
  [{ ...post('g1', 'same', 'public', [50]), sizes: undefined }]
);
assert.deepStrictEqual(plan.matched, []);
assert.deepStrictEqual(plan.ambiguous, [{ gank: 'g1', candidates: ['l1', 'l2'] }]);

// one saved post wanted by two Gank posts is never given to both
plan = planMatches([local('l1', 'twin', 'public', [5])], [post('g1', 'twin', 'public', [5]), post('g2', 'twin', 'public', [5])]);
assert.strictEqual(plan.matched.length, 1);
assert.strictEqual(plan.gankOnly.length + plan.ambiguous.length, 1);

console.log('merge tests passed');
