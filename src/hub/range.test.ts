import * as assert from 'assert';
import { addDays, daysBetween, granularityFor, isDate, keyOf, keysFor, monthBounds } from './range';

assert.ok(isDate('2026-11-21'));
assert.ok(!isDate('2026-02-30')); // not a real day
assert.ok(!isDate('2026-1-5'));
assert.ok(!isDate(undefined));
assert.ok(!isDate('2026-11-21T00:00:00Z'));

assert.strictEqual(addDays('2026-11-30', 1), '2026-12-01');
assert.strictEqual(addDays('2026-03-01', -1), '2026-02-28');
assert.strictEqual(addDays('2028-02-28', 1), '2028-02-29'); // a leap year
assert.strictEqual(daysBetween('2026-11-01', '2026-11-21'), 21);
assert.strictEqual(daysBetween('2026-11-01', '2026-11-01'), 1);

assert.strictEqual(granularityFor('2026-10-01', '2026-11-30'), 'day'); // 61 days
assert.strictEqual(granularityFor('2026-10-01', '2026-12-02'), 'month'); // 63 days
assert.strictEqual(granularityFor('2020-01-01', '2026-11-21'), 'month');

assert.deepStrictEqual(keysFor('2026-11-29', '2026-12-02', 'day'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
assert.deepStrictEqual(keysFor('2025-11-15', '2026-02-03', 'month'), ['2025-11', '2025-12', '2026-01', '2026-02']); // every month it touches
assert.deepStrictEqual(keysFor('2026-11-21', '2026-11-21', 'month'), ['2026-11']);
assert.deepStrictEqual(keysFor('2026-11-21', '2026-11-01', 'day'), []); // an upside-down range has no bars
assert.strictEqual(keyOf('2026-11-21', 'day'), '2026-11-21');
assert.strictEqual(keyOf('2026-11-21', 'month'), '2026-11');

assert.deepStrictEqual(monthBounds('2026-11'), { from: '2026-11-01', to: '2026-11-30' });
assert.deepStrictEqual(monthBounds('2026-12'), { from: '2026-12-01', to: '2026-12-31' });
assert.deepStrictEqual(monthBounds('2028-02'), { from: '2028-02-01', to: '2028-02-29' });

console.log('range tests passed');
