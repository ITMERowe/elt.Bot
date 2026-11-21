import * as assert from 'assert';
import { daysFromEarnings, gankSessionFromStorage, fillMonth, matrixFrom, revenueFromBreakdown, supportersFrom, tierFromSetting } from './gank';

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

console.log('gank tests passed');
