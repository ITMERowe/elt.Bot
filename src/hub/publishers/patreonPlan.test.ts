import * as assert from 'assert';
import { keptPriceUsd, linePieces, newDraftBody, videoHere, patchBody, patreonCannotPost, patreonDoc, planPatreonPost } from './patreonPlan';
import { cookieFrom, csrfFrom } from '../platforms/patreonWeb';
import { PostPackage } from '../posting/outbox';

// the tiers and rules as Patreon sent them (read 2026-11-22); Patreon's tier names carry an emoji and a trailing space
const audience = {
  tiers: [
    { id: '30091388', title: 'Free', amountCents: 0 },
    { id: '30121037', title: '🔥 Hot & Sticky ', amountCents: 500 },
    { id: '30121038', title: '🥵 Melting & Dripping ', amountCents: 1000 },
    { id: '30121040', title: '💦 Karamelt Overflow ', amountCents: 2500 }
  ],
  rules: [
    { id: '70647699', type: 'public', tierId: null }, { id: '70647701', type: 'tier', tierId: '30091388' },
    { id: '70762808', type: 'tier', tierId: '30121037' }, { id: '70762811', type: 'tier', tierId: '30121038' }, { id: '70762818', type: 'tier', tierId: '30121040' }
  ]
};
const base: PostPackage = { name: 'p', title: 'Hi', caption: 'Hello\n\nA & B', visibility: 'public', tiers: [], media: [] };

// free: one public rule
const free = planPatreonPost(base, audience);
const freeBody: any = patchBody(free, '1', true, '70647699');
assert.strictEqual(freeBody.data.attributes.tags.publish, true);
assert.strictEqual(freeBody.meta.auto_save, false);
assert.deepStrictEqual(freeBody.data.relationships.access_rules.data, [{ id: '70647699', type: 'access-rule' }]);
assert.strictEqual(freeBody.data.attributes.is_monetized, false);
assert.strictEqual(patchBody(free, '1', false, '70647699').meta && (patchBody(free, '1', false, '70647699') as any).data.attributes.tags.publish, false); // a draft stays a draft

// members: the lowest chosen tier first, then every more expensive one (what the editor sends when a tier is ticked)
const members = planPatreonPost({ ...base, visibility: 'members', tiers: ['Melting & Dripping'] }, audience);
assert.deepStrictEqual(members.ruleIds, ['70762811', '70762818']);
assert.ok(members.warnings[0].includes('Karamelt Overflow'));
const membersBody: any = patchBody(members, '1', true, '70647699');
assert.strictEqual(membersBody.data.relationships['access-rule'].data.id, '70762811');
assert.strictEqual(JSON.parse(membersBody.data.attributes.content_json_string).content[0].attrs.paywallBreakpointCtaProps.isPaidMembersSelected, true);
assert.throws(() => planPatreonPost({ ...base, visibility: 'members', tiers: ['Nope'] }, audience), /no tier called "Nope"/);
assert.throws(() => planPatreonPost({ ...base, visibility: 'members', tiers: ['Free'] }, audience), /no tier called "Free"/); // the free tier is not a members audience

// pay per post: a price in cents, no tier rules
const ppv = planPatreonPost({ ...base, visibility: 'ppv', price: 45000 }, audience, 18000);
assert.strictEqual(ppv.priceCents, 250);
const ppvBody: any = patchBody(ppv, '1', true, '70647699');
assert.deepStrictEqual([ppvBody.data.attributes.is_monetized, ppvBody.data.attributes.price_cents, ppvBody.data.relationships.access_rules.data], [true, 250, []]);
assert.strictEqual(ppvBody.included, undefined);
const usd = planPatreonPost({ ...base, visibility: 'ppv', price: 54000 }, audience, 18000, 3); // the post's own Gank price wins, no conversion
assert.deepStrictEqual([usd.priceCents, usd.warnings], [300, []]);
assert.strictEqual(planPatreonPost({ ...base, visibility: 'ppv', price: 54000 }, audience, undefined, 3).priceCents, 300); // and needs no exchange rate
assert.throws(() => planPatreonPost({ ...base, visibility: 'ppv', price: 45000 }, audience), /exchange rate/);
assert.throws(() => planPatreonPost({ ...base, visibility: 'ppv', price: 10 }, audience, 18000), /under one cent/);

// collections: a post's categories become Patreon collections by name, and a missing one stops the post
const withCollections = { ...audience, collections: [{ id: '501', title: 'Booties' }, { id: '502', title: 'Feet ' }] };
const filed = planPatreonPost({ ...base, categories: ['feet', 'Booties'] }, withCollections);
assert.deepStrictEqual(filed.collectionIds, ['502', '501']);
assert.deepStrictEqual((patchBody(filed, '1', true, '70647699') as any).data.relationships.collections.data, [{ id: '502', type: 'collection' }, { id: '501', type: 'collection' }]);
assert.deepStrictEqual((freeBody as any).data.relationships.collections.data, []); // no categories, no collections
assert.throws(() => planPatreonPost({ ...base, categories: ['Armpits'] }, withCollections), /no collection called "Armpits".*Booties, Feet/);
// a post with "Minipack" in its title is also in Photopack, once, whatever its categories say
const withPhotopack = { ...withCollections, collections: [...withCollections.collections, { id: '503', title: 'Photopack' }] };
assert.deepStrictEqual(planPatreonPost({ ...base, title: 'Minipack - Spicy Rover' }, withPhotopack).collectionIds, ['503']);
assert.deepStrictEqual(planPatreonPost({ ...base, title: 'minipack: Feet', categories: ['Feet', 'photopack'] }, withPhotopack).collectionIds, ['502', '503']);
assert.deepStrictEqual(planPatreonPost({ ...base, title: 'Plain post' }, withPhotopack).collectionIds, []);

// what is not mapped is refused before anything is created
assert.ok(patreonCannotPost({ ...base, media: ['a.mp4'] })); // video upload is not mapped
assert.strictEqual(patreonCannotPost({ ...base, media: ['a.jpg', 'b.PNG'] }), null); // images are
assert.ok(patreonCannotPost({ ...base, publishAt: '2026-12-01T18:00:00+07:00' }));
assert.strictEqual(patreonCannotPost(base), null);
assert.throws(() => planPatreonPost({ ...base, media: ['a.mp4'] }, audience), /video upload is not mapped.*a\.mp4/);

// images: the post becomes an image post and lists the uploaded media in order; notify: false keeps patrons from being emailed
const withImages: any = patchBody(planPatreonPost({ ...base, media: ['a.jpg'] }, audience), '1', true, '70647699', ['788972984'], false);
assert.deepStrictEqual([withImages.data.attributes.post_type, withImages.data.attributes.post_metadata.image_order, withImages.meta.send_notifications], ['image_file', ['788972984'], false]);
assert.strictEqual(freeBody.meta.send_notifications, true);

// the text, as HTML and as the editor's document (an empty line is an empty paragraph, markup is escaped)
const doc = patreonDoc(free, '1');
assert.strictEqual(doc.html, '<p>Hello</p><p></p><p>A &amp; B</p>');
assert.strictEqual(JSON.parse(doc.json).content.length, 3);
// a video post's link block: "Video Here:" and the link(s) on the next lines
assert.strictEqual(videoHere(['https://turbo.cr/embed/a']), 'Video Here:\nhttps://turbo.cr/embed/a');
assert.strictEqual(videoHere(['https://x/1', 'https://x/2']), 'Video Here:\nhttps://x/1\nhttps://x/2');
assert.strictEqual(patreonDoc({ ...free, caption: videoHere(['https://turbo.cr/embed/a']) }, '1').html, '<p>Video Here:</p><p><a href="https://turbo.cr/embed/a">https://turbo.cr/embed/a</a></p>');
// a product: the description is the free preview, the download link sits after the paywall
const product = planPatreonPost({ ...base, caption: 'Preview', visibility: 'ppv', price: 1, paidText: 'Link: https://x' }, audience, 18000, 10);
assert.deepStrictEqual(JSON.parse(patreonDoc(product, '1').json).content.map((node: any) => node.type), ['paragraph', 'paywallBreakpoint', 'paragraph']);
assert.strictEqual(patreonDoc(product, '1').html, '<p>Preview</p><p>Link: <a href="https://x">https://x</a></p>');
// web addresses become clickable links, as the editor makes them (captured 2026-11-24); trailing punctuation stays outside the link
assert.deepStrictEqual(linePieces('Get it: https://a.co/x?y=1&z=2.'), [{ text: 'Get it: ' }, { text: 'https://a.co/x?y=1&z=2', href: 'https://a.co/x?y=1&z=2' }, { text: '.' }]);
assert.deepStrictEqual(linePieces('no link'), [{ text: 'no link' }]);
const linked = patreonDoc({ ...free, caption: 'Watch https://turbo.cr/embed/abc' }, '1');
assert.strictEqual(linked.html, '<p>Watch <a href="https://turbo.cr/embed/abc">https://turbo.cr/embed/abc</a></p>');
assert.deepStrictEqual(JSON.parse(linked.json).content[0].content[1], { type: 'text', marks: [{ type: 'link', attrs: { href: 'https://turbo.cr/embed/abc', target: '_blank', auto: true } }], text: 'https://turbo.cr/embed/abc' });
assert.strictEqual(planPatreonPost({ ...base, paidText: 'x' }, audience).paidText, undefined); // only a pay per view post has a paid part
assert.strictEqual(patreonDoc({ ...free, caption: '<b>x</b>' }, '1').html, '<p>&lt;b&gt;x&lt;/b&gt;</p>');
assert.deepStrictEqual(newDraftBody(), { data: { type: 'post', attributes: { post_type: 'text_only', post_visibility: 'public' } } });

// the cookie paste and the page's anti-forgery value
assert.strictEqual(cookieFrom('abcdefghijklmnop1234'), 'session_id=abcdefghijklmnop1234');
assert.strictEqual(cookieFrom('Cookie: session_id=abc; other=1'), 'session_id=abc; other=1');
assert.strictEqual(cookieFrom('short'), null);
assert.strictEqual(cookieFrom('a=b\nc=d'), null);
assert.strictEqual(csrfFrom('window.x={"csrfSignature":"abc123DEF456xyz"}'), 'abc123DEF456xyz');
assert.strictEqual(csrfFrom('"session":{\\"csrf_signature\\":\\"abc123DEF456xyz\\",\\"hashed_session_id\\":\\"x\\"}'), 'abc123DEF456xyz'); // the escaped form Patreon's page uses now
assert.strictEqual(csrfFrom('<html>signed out</html>'), null);
// an edit keeps the price Patreon has, unless the post brings its own
assert.strictEqual(keptPriceUsd({ data: { attributes: { price_cents: 350 } } }, undefined), 3.5);
assert.strictEqual(keptPriceUsd({ data: { attributes: { price_cents: 350 } } }, 4), 4);
assert.strictEqual(keptPriceUsd({ data: { attributes: {} } }, undefined), undefined);
console.log('patreonPlan tests passed');
