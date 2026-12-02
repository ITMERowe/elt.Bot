import * as assert from 'assert';
import { rateFromResponse, rateIsStale } from './rates';

// the service answers { result: "success", rates: { IDR: 16234.5, ... } }
assert.strictEqual(rateFromResponse({ result: 'success', rates: { IDR: 16234.5, EUR: 0.9 } }), 16234.5);
assert.strictEqual(rateFromResponse({ result: 'error', rates: { IDR: 16234.5 } }), null);
assert.strictEqual(rateFromResponse({ result: 'success', rates: {} }), null);
assert.strictEqual(rateFromResponse({ result: 'success', rates: { IDR: 'abc' } }), null);
assert.strictEqual(rateFromResponse({ result: 'success', rates: { IDR: 1.2 } }), null); // not a rupiah rate: refused
assert.strictEqual(rateFromResponse({ result: 'success', rates: { IDR: 99999999 } }), null);
assert.strictEqual(rateFromResponse(undefined), null);

const now = new Date('2026-11-21T12:00:00Z');
assert.ok(rateIsStale(null, now));
assert.ok(!rateIsStale({ idrPerUsd: 16000, fetchedAt: '2026-11-21T08:00:00Z' }, now)); // 4 hours old
assert.ok(rateIsStale({ idrPerUsd: 16000, fetchedAt: '2026-11-21T05:00:00Z' }, now)); // 7 hours old

console.log('rates tests passed');
