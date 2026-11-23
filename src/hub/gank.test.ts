import * as assert from 'assert';
import { categoriesFrom, addPurchases, addSales, daysFromEarnings, linksFrom, mergeProducts, productsFrom, gankSessionFromStorage, membersOf, fillMonth, matrixFrom, revenueFromBreakdown, supportersFrom, tierFromSetting } from './gank';

// Shaped like Gank's own dashboard calls for this account (all time: memberships 4,915 USD and so on, trimmed).
const revenue = revenueFromBreakdown({
  breakdown: {
    ID: { DIGITAL_GOODS: '546.91', DONATION: '186.14', PAY_PER_VIEW: '1530.38', USER_MEMBERSHIP: '4302.50' },
    MY: { DIGITAL_GOODS: '42.00', DONATION: '5.00', PAY_PER_VIEW: '42.50', USER_MEMBERSHIP: '95.00' },
    OTHER: { DIGITAL_GOODS: '196.00', DONATION: '35.00', PAY_PER_VIEW: '162.75', SERVICE_COMPLETE: '65.00', USER_MEMBERSHIP: '507.50' },
    PH: { USER_MEMBERSHIP: '10.00' },
    SG: { DIGITAL_GOODS: '21.00' }
  }
});
assert.strictEqual(revenue.membership, 4915); // 4302.50 + 95 + 507.50 + 10
assert.strictEqual(revenue.ppv, 1735.63);
assert.strictEqual(revenue.products, 805.91);
assert.strictEqual(revenue.tips, 226.14);
assert.strictEqual(revenue.other, 65); // a service, not one of the four named types
assert.strictEqual(revenue.total, cents(revenue.membership + revenue.ppv + revenue.products + revenue.tips + revenue.other));
assert.deepStrictEqual(revenueFromBreakdown(undefined), { total: 0, membership: 0, ppv: 0, products: 0, tips: 0, other: 0 }); // missing data is zero, never NaN
function cents(value: number) { return Math.round(value * 100) / 100; }

const tier = tierFromSetting({
  id: 'abc', title: ' 🔥 Hot & Sticky ', isActive: true,
  membershipDetails: [{ price: 0, isActive: false, monthPeriod: 12 }, { price: 5, isActive: true, monthPeriod: 1 }, { price: 0, isActive: false, monthPeriod: 3 }, { price: 25, isActive: true, monthPeriod: 6 }]
});
assert.strictEqual(tier.name, '🔥 Hot & Sticky');
assert.deepStrictEqual(tier.prices, [{ months: 1, usd: 5 }, { months: 6, usd: 25 }]); // unused options dropped, shortest first
assert.strictEqual(tierFromSetting({ id: 'x', title: 'Off', isActive: false, membershipDetails: [] }).active, false);

const rows = { data: [{ date: '2026-11-17T00:00:00Z', count_usd_major: '10.00' }, { date: '2026-11-16T00:00:00Z', count_usd_major: '30.00' }, { date: '2026-10-31T00:00:00Z', count_usd_major: '99.00' }] };
const days = daysFromEarnings(rows, '2026-11-01');
assert.deepStrictEqual(days, [{ date: '2026-11-16', usd: 30 }, { date: '2026-11-17', usd: 10 }]); // oldest first, October dropped
const month = fillMonth(days, new Date(2026, 10, 21));
assert.strictEqual(month.length, 21);
assert.strictEqual(month[0].date, '2026-11-01');
assert.strictEqual(month[15].usd, 30);
assert.strictEqual(month[3].usd, 0); // a day without earnings is still a day
assert.strictEqual(month.reduce((sum, day) => sum + day.usd, 0), 40);

// where the money comes from: per country and use case, zeros left out
const income = matrixFrom({ breakdown: { ID: { DONATION: '186.14', DIGITAL_GOODS: '546.91', PAY_PER_VIEW: '0.00' }, MY: { USER_MEMBERSHIP: '95.00' }, SG: {} } });
assert.deepStrictEqual(income, { ID: { DONATION: 186.14, DIGITAL_GOODS: 546.91 }, MY: { USER_MEMBERSHIP: 95 } });
assert.deepStrictEqual(matrixFrom({ breakdown: { ID: { PAY_PER_VIEW: 203, USER_MEMBERSHIP: 478 }, OTHER: { SERVICE_COMPLETE: 1 } } }, false), { ID: { PAY_PER_VIEW: 203, USER_MEMBERSHIP: 478 }, OTHER: { SERVICE_COMPLETE: 1 } }); // counts are not rounded
assert.deepStrictEqual(matrixFrom(undefined), {});
const supporters = supportersFrom({ data: [{ supporter_user_nickname: 'OmKuma', breakdown_revenue_usd_major: { USER_MEMBERSHIP: '200.5', DONATION: '0', PAY_PER_VIEW: 21.73 }, breakdown_revenue_usd_major_total: 222.23, supporter_user_avatar_url: 'https://x' }, { supporter_user_nickname: '' }, { nope: 1 }] });
assert.deepStrictEqual(supporters, [{ name: 'OmKuma', total: 222.23, byType: { USER_MEMBERSHIP: 200.5, PAY_PER_VIEW: 21.73 } }]); // unnamed rows dropped, zeros left out, no avatar or ids kept
assert.deepStrictEqual(supportersFrom(undefined), []);

const jwt = 'aaa.bbb.ccc';
assert.deepStrictEqual(gankSessionFromStorage(jwt, '1800000000000'), { token: jwt, expiresAt: 1800000000000 }); // localStorage hands back strings
assert.deepStrictEqual(gankSessionFromStorage(`Bearer ${jwt}`, null), { token: `Bearer ${jwt}`, expiresAt: null });
assert.strictEqual(gankSessionFromStorage(null, null), null); // not signed in yet
assert.strictEqual(gankSessionFromStorage('not a token', '1'), null);

// members per tier from purchases: only paid membership purchases count, a renewal moves the end date, buyers are not kept as ids
const buy = (buyer: string, tier: string, end: string, extra: object = {}) => ({ payment_status: 'SUCCEED', usecase: 'USER_MEMBERSHIP_ONETIME', usecase_data: { data: { subscriber_user_id: buyer, membership_title: tier, end_time: end } }, ...extra });
const now = new Date('2026-11-21T12:00:00Z');
const book = addPurchases({}, [
  buy('buyer-a', 'Hot', '2026-12-01T00:00:00Z'),
  buy('buyer-a', 'Hot', '2026-10-01T00:00:00Z'), // an older purchase by the same buyer does not pull the end date back
  buy('buyer-b', ' Hot ', '2026-11-01T00:00:00Z'), // ended; the title is trimmed
  buy('buyer-c', 'Hot', '2026-12-05T00:00:00Z', { usecase: 'USER_TIER_ONETIME' }),
  buy('buyer-d', 'Hot', '2027-01-01T00:00:00Z', { payment_status: 'FAILED' }), // never paid
  buy('buyer-e', 'Hot', '2027-01-01T00:00:00Z', { usecase: 'PAY_PER_VIEW' }), // not a membership
  buy('buyer-f', 'Sweet', '2026-12-01T00:00:00Z'),
  { payment_status: 'SUCCEED', usecase: 'USER_MEMBERSHIP_ONETIME', usecase_data: { data: { subscriber_user_id: 'buyer-g', membership_title: 'Hot', end_time: 'not a date' } } },
  { payment_status: 'SUCCEED', usecase: 'USER_MEMBERSHIP_RECURRING' }, // no data at all
  null
]);
assert.deepStrictEqual(membersOf(book, 'Hot', now), { active: 2, all: 4 }); // a and c active, b ended, g has no usable end date so is a member but never active; d (failed) and e (not a membership) do not count
assert.deepStrictEqual(membersOf(book, 'Sweet', now), { active: 1, all: 1 });
assert.deepStrictEqual(membersOf(book, 'Missing', now), { active: 0, all: 0 });
assert.ok(!JSON.stringify(book).includes('buyer-'), 'buyer ids are hashed');

// digital products from purchases: paid dollar sales only, counted once however often a page is read, the latest sale sets name and price
const sale = (id: string, product: string, title: string, price: number, at: string, extra: object = {}) => ({ human_id: id, payment_status: 'SUCCEED', usecase: 'DIGITAL_GOODS', currency: 'USD', price, created_at: at, usecase_data: { data: { catalog_id: product, catalog_title: title } }, ...extra });
const goodsRows = [
  sale('p1', 'bunny', ' Bunny ', 21, '2025-05-17T00:00:00Z'),
  sale('p2', 'bunny', 'Bunny (renamed)', 15.75, '2026-09-15T00:00:00Z'),
  sale('p3', 'bunny', 'Bunny', 45, '2026-01-01T00:00:00Z'),
  sale('p4', 'free', 'Free gift', 0, '2025-01-01T00:00:00Z'),
  sale('p5', 'free', 'Free gift', 0, '2025-01-02T00:00:00Z'),
  sale('p6', 'bunny', 'Bunny', 99, '2026-10-01T00:00:00Z', { payment_status: 'FAILED' }), // never paid
  sale('p7', 'bunny', 'Bunny', 99, '2026-10-01T00:00:00Z', { usecase: 'PAY_PER_VIEW' }), // not a product
  sale('p8', 'bunny', 'Bunny', 99, '2026-10-01T00:00:00Z', { currency: 'IDR' }), // not dollars
  { human_id: 'p9', payment_status: 'SUCCEED', usecase: 'DIGITAL_GOODS', currency: 'USD' }, // no product at all
  null
];
const salesBook = addSales({}, goodsRows);
addSales(salesBook, goodsRows); // reading the same page again changes nothing
assert.strictEqual(Object.keys(salesBook).length, 5);
const products = productsFrom(salesBook);
assert.deepStrictEqual(products.map(product => product.id), ['bunny', 'free']); // newest sale first
assert.deepStrictEqual(products[0], { id: 'bunny', title: 'Bunny (renamed)', sales: 3, revenue: 81.75, price: 15.75, firstSaleAt: '2025-05-17T00:00:00Z', lastSaleAt: '2026-09-15T00:00:00Z' }); // 21 + 15.75 + 45, the latest sale's name and price
assert.deepStrictEqual([products[1].sales, products[1].revenue, products[1].price], [2, 0, 0]);
assert.ok(!JSON.stringify(salesBook).includes('buyer'), 'no buyer is kept');
assert.deepStrictEqual(productsFrom({}), []);

// the product list: Gank's listings (digital products only) joined with their sales, plus sold products that are no longer listed
const listing = (id: string, name: string, extra: object = {}) => ({ id, name, slug: `slug-${id}`, catalog: 'product', isActive: true, isDisabled: false, createdAt: '2026-01-06T11:00:00Z', servicePrices: [{ rate_usd: 21, value: 1, hour: 1 }], media: [{ isPrimary: true, thumbUrl: `https://img.example/${id}.jpg` }], ...extra });
const listed = mergeProducts([
  listing('bunny', ' Bunny ', { createdAt: '2025-05-01T00:00:00Z' }),
  listing('unsold', 'Never sold', { createdAt: '2026-09-28T00:00:00Z', servicePrices: [{ rate_usd: 10, value: 3, hour: 3 }, { rate_usd: 12, value: 1, hour: 1 }] }),
  listing('commission', 'Custom requests', { catalog: 'service' }), // a commission, not a digital product
  listing('off', 'Switched off', { isActive: false, createdAt: '2026-02-01T00:00:00Z', media: [{ isPrimary: false, thumbUrl: 'http://img.example/not-https.jpg' }, { isPrimary: true, thumbUrl: 'http://img.example/also-not.jpg' }] }),
  listing('disabled', 'Disabled', { isDisabled: true, createdAt: '2026-03-01T00:00:00Z', media: [] }),
  listing('nopic', 'No picture', { createdAt: '2026-04-01T00:00:00Z', servicePrices: [], media: [{ isPrimary: false, thumbUrl: 'https://img.example/second.jpg' }, { isPrimary: false }] }),
  { name: 'no id', catalog: 'product' },
  null
], [
  { id: 'bunny', title: 'Bunny (old name)', sales: 3, revenue: 81.75, price: 15.75, firstSaleAt: '2025-05-17T00:00:00Z', lastSaleAt: '2026-09-15T00:00:00Z' },
  { id: 'removed', title: 'Removed product', sales: 1, revenue: 7, price: 7, firstSaleAt: '2026-08-03T00:00:00Z', lastSaleAt: '2026-08-03T00:00:00Z' }
]);
assert.deepStrictEqual(listed.map(product => product.id), ['unsold', 'removed', 'nopic', 'disabled', 'off', 'bunny']); // newest first: a product that was removed is placed by its first sale
const byId = (id: string) => listed.find(product => product.id === id)!;
assert.deepStrictEqual([byId('bunny').title, byId('bunny').price, byId('bunny').sales, byId('bunny').revenue, byId('bunny').lastSaleAt, byId('bunny').listed], ['Bunny', 21, 3, 81.75, '2026-09-15T00:00:00Z', true]); // the listing's name and price, the purchases' sales
assert.deepStrictEqual([byId('unsold').sales, byId('unsold').revenue, byId('unsold').price, byId('unsold').lastSaleAt], [0, 0, 12, '']); // the price for one is the main price, not the bundle
assert.deepStrictEqual([byId('off').active, byId('disabled').active, byId('bunny').active], [false, false, true]);
assert.strictEqual(byId('bunny').thumbUrl, 'https://img.example/bunny.jpg');
assert.strictEqual(byId('off').thumbUrl, ''); // only https pictures are used
assert.strictEqual(byId('nopic').thumbUrl, 'https://img.example/second.jpg'); // no primary: the first picture
assert.strictEqual(byId('nopic').price, 0);
assert.deepStrictEqual([byId('removed').listed, byId('removed').active, byId('removed').slug, byId('removed').sales], [false, false, '', 1]);
assert.ok(!listed.some(product => product.id === 'commission'));
// what the edit screen adds: the description, tags and the link buyers get
const detailed = mergeProducts(
  [listing('bunny', 'Bunny', { description: '  After the delay its finally here  ', updatedAt: '2026-08-03T16:23:24Z', tags: [{ name: ' 🌶️🌶️🌶️ ' }, { name: '' }, {}] })],
  [],
  new Map([['bunny', [{ label: 'Bunny pack', url: 'https://drive.google.com/drive/folders/abc' }]]])
)[0];
assert.strictEqual(detailed.description, 'After the delay its finally here');
assert.deepStrictEqual(detailed.tags, ['🌶️🌶️🌶️']); // trimmed, empty names dropped
assert.strictEqual(detailed.updatedAt, '2026-08-03T16:23:24Z');
assert.deepStrictEqual(detailed.links, [{ label: 'Bunny pack', url: 'https://drive.google.com/drive/folders/abc' }]);
assert.deepStrictEqual(listed.find(product => product.id === 'unsold')!.links, []); // no links known for it
assert.deepStrictEqual(listed.find(product => product.id === 'removed')!.links, []);
assert.deepStrictEqual(linksFrom([
  { name: ' Pack ', url: 'https://drive.google.com/x', isActive: true },
  { name: 'Switched off', url: 'https://drive.google.com/y', isActive: false },
  { name: 'Not a web address', url: 'file:///C:/secret' },
  { name: 'No address' },
  null
]), [{ label: 'Pack', url: 'https://drive.google.com/x' }]);
assert.deepStrictEqual(linksFrom(undefined as any), []);
assert.deepStrictEqual(mergeProducts([], []), []);
assert.deepStrictEqual(mergeProducts([], [{ id: 'x', title: 'Only sold', sales: 1, revenue: 5, price: 5, firstSaleAt: '2026-01-01T00:00:00Z', lastSaleAt: '2026-01-01T00:00:00Z' }]).map(product => product.listed), [false]); // the listings could not be read

// Gank's post categories ("tags" with source POST): a deleted one is dropped, the count is the number of posts
assert.deepStrictEqual(categoriesFrom({ data: [{ id: 'a', name: 'Feet', count: 28, deleted_at: null }, { id: 'b', name: 'Old', count: 3, deleted_at: '2026-01-01T00:00:00Z' }, { id: 'c', name: 'PPV' }] }), [{ id: 'a', name: 'Feet', posts: 28 }, { id: 'c', name: 'PPV', posts: 0 }]);
assert.deepStrictEqual(categoriesFrom(undefined), []);

console.log('gank tests passed');
