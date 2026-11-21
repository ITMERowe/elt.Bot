import * as assert from 'assert';
import { dailyEarnings, dailyOf, monthlyEarnings, rangeRows, revenueOf } from './analytics';

// Shaped like Yapp's analytics summary and daily earnings for this account (all time: Rp5.122.400).
const revenue = revenueOf({ totalRevenue: 5122400, totalRevenueTipping: 20000, totalRevenueProduct: 2300000, totalRevenueCampaign: 0, totalRevenuePostPurchase: 372400, totalRevenuePostLifetimePurchase: 0, totalRevenueTierMembershipPurchase: 2430000 });
assert.deepStrictEqual(revenue, { total: 5122400, membership: 2430000, products: 2300000, ppv: 372400, tips: 20000, other: 0 });
assert.strictEqual(revenue.membership + revenue.products + revenue.ppv + revenue.tips + revenue.other, revenue.total);
assert.strictEqual(revenueOf(undefined).total, 0); // missing data is zero, never NaN

const daily = dailyOf({
  tipDailyEarnings: [{ date: '2026-11-17', amount: 10000 }],
  productDailyEarnings: [{ date: '2026-10-02', amount: 900000 }, { date: '2026-11-20', amount: 100000 }],
  campaignDailyEarnings: null,
  postPurchaseDailyEarnings: [{ date: '2026-10-28', amount: 176400 }],
  postLifeTimePurchaseDailyEarnings: null,
  tierMembershipPurchaseDailyEarnings: [{ date: '2026-10-13', amount: 450000 }, { date: '2026-11-19', amount: 450000 }, { date: '2025-01-05', amount: 1 }]
});
const months = monthlyEarnings(daily, 3, new Date(2026, 10, 21)); // September to November 2026
assert.deepStrictEqual(months.map(month => month.key), ['2026-09', '2026-10', '2026-11']);
assert.strictEqual(months[0].total, 0);
assert.strictEqual(months[1].parts.products, 900000);
assert.strictEqual(months[1].parts.membership, 450000);
assert.strictEqual(months[1].parts.ppv, 176400);
assert.strictEqual(months[1].total, 1526400);
assert.strictEqual(months[2].total, 10000 + 100000 + 450000);
assert.ok(months.every(month => month.total === Object.values(month.parts).reduce((sum, value) => sum + value, 0)));

// this month by day: 1st to today, each day's sources
const days = dailyEarnings(daily, new Date(2026, 10, 21));
assert.strictEqual(days.length, 21);
assert.strictEqual(days[0].key, '2026-11-01');
assert.strictEqual(days[20].key, '2026-11-21');
assert.strictEqual(days[16].parts.tips, 10000); // 17 Nov
assert.strictEqual(days[18].parts.membership, 450000); // 19 Nov
assert.strictEqual(days[19].parts.products, 100000); // 20 Nov
assert.strictEqual(days.reduce((sum, day) => sum + day.total, 0), 560000); // October and 2025 are left out
assert.strictEqual(dailyEarnings(daily, new Date(2026, 10, 3)).length, 3); // early in the month
assert.strictEqual(dailyEarnings({ membership: [], products: [], ppv: [], tips: [], other: [] }, new Date(2026, 10, 21)).every(day => day.total === 0), true);

// any range, from the cached daily history: a day each up to 62 days, a month each beyond
const rangeDaily = dailyOf({
  tipDailyEarnings: [{ date: '2026-11-17', amount: 10000 }],
  productDailyEarnings: [{ date: '2026-10-02', amount: 900000 }, { date: '2026-11-20', amount: 100000 }],
  postPurchaseDailyEarnings: [{ date: '2026-10-28', amount: 176400 }, { date: '2026-11-19', amount: 196000 }],
  tierMembershipPurchaseDailyEarnings: [{ date: '2026-10-13', amount: 450000 }, { date: '2026-11-19', amount: 450000 }, { date: '2025-01-05', amount: 7 }]
});
const novemberDays = rangeRows(rangeDaily, '2026-11-01', '2026-11-21');
assert.strictEqual(novemberDays.granularity, 'day');
assert.strictEqual(novemberDays.rows.length, 21);
assert.strictEqual(novemberDays.totals.total, 756000);
assert.strictEqual(novemberDays.rows[18].parts.membership, 450000); // 19 Nov
assert.strictEqual(novemberDays.rows[18].parts.ppv, 196000);
const lastWeek = rangeRows(rangeDaily, '2026-11-18', '2026-11-20'); // the ends of a range count
assert.deepStrictEqual([lastWeek.rows.length, lastWeek.totals.total], [3, 746000]);
const sinceJanuary2025 = rangeRows(rangeDaily, '2025-01-01', '2026-11-21');
assert.strictEqual(sinceJanuary2025.granularity, 'month');
assert.strictEqual(sinceJanuary2025.rows.length, 23);
assert.strictEqual(sinceJanuary2025.rows[0].total, 7); // January 2025
assert.strictEqual(sinceJanuary2025.rows.find(row => row.key === '2026-10')!.total, 900000 + 176400 + 450000);
assert.strictEqual(sinceJanuary2025.totals.total, 7 + 900000 + 176400 + 450000 + 756000 - 0);
assert.strictEqual(rangeRows(rangeDaily, '2026-09-01', '2026-09-30').totals.total, 0); // a quiet range is all zeros, not empty

console.log('analytics tests passed');
