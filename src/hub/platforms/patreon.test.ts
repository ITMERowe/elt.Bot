import * as assert from 'assert';
import { campaignFrom, earningsFrom, membersFrom, postsFrom, readPatreonSession } from './patreon';

// the campaign call with include=tiers: tiers come back in "included", sorted by price
const campaign = campaignFrom({
  data: [{ id: '123', type: 'campaign', attributes: { patron_count: 42, currency: 'USD', is_monthly: true, url: 'https://www.patreon.com/x' } }],
  included: [
    { id: 't2', type: 'tier', attributes: { title: 'Gold', amount_cents: 1000, patron_count: 5, published: true } },
    { id: 't1', type: 'tier', attributes: { title: 'Silver', amount_cents: 500, patron_count: 37, published: true } },
    { id: 'x', type: 'member', attributes: {} },
  ],
});
assert.strictEqual(campaign.id, '123');
assert.strictEqual(campaign.patronCount, 42);
assert.deepStrictEqual(campaign.tiers.map((t) => t.title), ['Silver', 'Gold']);
assert.strictEqual(campaign.tiers[0].amountCents, 500);
assert.throws(() => campaignFrom({ data: [] }), /no campaign/);

const members = membersFrom({ data: [{ id: 'm1', attributes: { full_name: 'Ana', patron_status: 'active_patron', currently_entitled_amount_cents: 500, campaign_lifetime_support_cents: 1500, last_charge_date: '2026-11-01T00:00:00+00:00', last_charge_status: 'Paid', pledge_relationship_start: null } }] });
assert.deepStrictEqual(members[0], { id: 'm1', name: 'Ana', status: 'active_patron', entitledCents: 500, lifetimeCents: 1500, lastChargeDate: '2026-11-01T00:00:00+00:00', lastChargeStatus: 'Paid', since: null });

const posts = postsFrom({ data: [{ id: 'p1', attributes: { title: 'Hi', is_public: false, is_paid: true, published_at: null } }] });
assert.deepStrictEqual(posts, [{ id: 'p1', title: 'Hi', isPublic: false, isPaid: true, publishedAt: null, url: '' }]);

// a missing or bad token file reads as no session, never a throw
const session = readPatreonSession();
assert.ok(session === null || typeof session.accessToken === 'string');
// the earnings estimate: a paid, active patron counts once, on the day of their last charge, for their pledge
const patrons = [
  { id: 'a', name: 'A', status: 'active_patron', entitledCents: 1000, lifetimeCents: 0, lastChargeDate: '2026-11-03T08:00:00+00:00', lastChargeStatus: 'Paid', since: null },
  { id: 'b', name: 'B', status: 'active_patron', entitledCents: 2500, lifetimeCents: 0, lastChargeDate: '2026-11-03T20:00:00+00:00', lastChargeStatus: 'Paid', since: null },
  { id: 'c', name: 'C', status: 'active_patron', entitledCents: 500, lifetimeCents: 0, lastChargeDate: '2026-11-04T08:00:00+00:00', lastChargeStatus: 'Declined', since: null },
  { id: 'd', name: 'D', status: 'former_patron', entitledCents: 500, lifetimeCents: 0, lastChargeDate: '2026-11-05T08:00:00+00:00', lastChargeStatus: 'Paid', since: null },
  { id: 'e', name: 'E', status: 'active_patron', entitledCents: 0, lifetimeCents: 0, lastChargeDate: '2026-11-05T08:00:00+00:00', lastChargeStatus: 'Paid', since: null },
  { id: 'f', name: 'F', status: 'active_patron', entitledCents: 500, lifetimeCents: 0, lastChargeDate: '2026-10-30T08:00:00+00:00', lastChargeStatus: 'Paid', since: null }
];
const november = earningsFrom(patrons, '2026-11-01', '2026-11-07', 'day');
assert.deepStrictEqual([november.totals.total, november.rows.length, november.rows.find(row => row.key === '2026-11-03')?.usd], [35, 7, 35]); // declined, former, free and out-of-range patrons are left out
assert.strictEqual(earningsFrom(patrons, '2026-10-01', '2026-11-30', 'month').rows.map(row => row.usd).join(','), '5,35');
console.log('patreon tests passed');

// a Patreon login is only saved for an account with a creator page
{
  const { notCreator } = require('./patreonWeb');
  assert.strictEqual(notCreator({ data: { attributes: { full_name: 'Karamelt' } }, included: [{ type: 'campaign', id: '1' }] }), null);
  assert.ok(/signed in as Hanif A with no creator page/.test(notCreator({ data: { attributes: { full_name: 'Hanif A' } }, included: [] })));
  console.log('patreon creator check passed');
}
