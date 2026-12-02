import { toPatreonIds } from './patreonReplace';
import assert from 'assert';
import { buildPackage, needsBackfill, splitYappCaption } from './backfill';

const gank = (extra: any = {}) => ({ id: 'g1', title: 'Blue Hour', visibility: 'public', tiers: [], price: null, currency: 'USD', ...extra });
const onGank = (extra: any = {}, gankExtra: any = {}) => ({ id: 's1', type: 'published', title: 'Blue Hour', platforms: { gank: gank(gankExtra) }, files: ['media-1.jpg'], ...extra });
const onYapp = (extra: any = {}) => ({ id: 'y1', type: 'published', title: 'Sunday Set', visibility: 'public', tiers: [], price: null, platforms: { yapp: { id: 'y1' } }, files: ['media-1.jpg'], ...extra });

// which posts need it
assert.strictEqual(needsBackfill('yapp', onGank()), true);
assert.strictEqual(needsBackfill('gank', onGank()), false); // already on Gank
assert.strictEqual(needsBackfill('yapp', { ...onGank(), platforms: { gank: gank(), yapp: { id: 'y' } } }), false); // already on Yapp
assert.strictEqual(needsBackfill('yapp', { ...onGank(), removedFromYapp: '2026-01-01' }), false); // deleted on Yapp on purpose
assert.strictEqual(needsBackfill('yapp', onGank({}, { removedAt: '2026-01-01' })), false); // gone from Gank, nothing to copy
assert.strictEqual(needsBackfill('yapp', onGank({ type: 'draft' })), false); // only published posts
assert.strictEqual(needsBackfill('gank', onYapp()), true);
assert.strictEqual(needsBackfill('gank', onYapp({ removedFromYapp: '2026-01-01' })), false);
assert.strictEqual(needsBackfill('gank', { ...onYapp(), platforms: { yapp: { id: 'y1' }, gank: gank() } }), false);

// to Yapp: one caption, "title - text"; members need tiers Yapp has; pay per view converts dollars to rupiah
const saved = { caption: 'new set', files: ['media-1.jpg'] };
const toYapp = (meta: any, fx: number | undefined = 16000, tiers: string[] = ['Hot & Sticky']) => buildPackage('yapp', 'd', meta, saved, '/posts', fx, tiers);
assert.strictEqual((toYapp(onGank()) as any).pkg.yappCaption, 'Blue Hour\n\nnew set'); // title, a blank line, the text
assert.strictEqual((buildPackage('yapp', 'd', onGank(), { caption: '', files: ['media-1.jpg'] }, '/posts', 16000, []) as any).pkg.yappCaption, 'Blue Hour');
assert.ok('skip' in toYapp(onGank({}, { visibility: 'members', tiers: ['Nope'] })));
assert.ok('pkg' in toYapp(onGank({}, { visibility: 'members', tiers: ['hot sticky'] }))); // names match loosely
const ppv = toYapp(onGank({}, { visibility: 'ppv', price: 3.5 })) as any;
assert.deepStrictEqual([ppv.pkg.price, ppv.pkg.priceUsd], [56000, 3.5]);
assert.ok('skip' in buildPackage('yapp', 'd', onGank({}, { visibility: 'ppv', price: 3.5 }), saved, '/posts', undefined, [])); // no rate, no guess
assert.ok('skip' in buildPackage('yapp', 'd', onGank(), { caption: '', files: [] }, '/posts', 16000, [])); // a file is missing

// to Gank: the title comes apart from Yapp's caption; rupiah become dollars
const toGank = (meta: any, text = 'Sunday Set - hello') => buildPackage('gank', 'd', meta, { caption: text, files: ['media-1.jpg'] }, '/posts', 16000, []) as any;
assert.strictEqual(toGank(onYapp()).pkg.caption, 'hello');
assert.strictEqual(toGank(onYapp(), 'Sunday Set').pkg.caption, '');
assert.strictEqual(toGank(onYapp({ visibility: 'ppv', price: 56000 })).pkg.priceUsd, 3.5);
assert.ok('skip' in toGank(onYapp({ visibility: 'ppv', price: 50 }))); // rounds to zero cents
assert.ok('skip' in toGank(onYapp({ visibility: 'members', tiers: [] })));
assert.strictEqual(splitYappCaption('A', 'A - b - c'), 'b - c'); // the old " - " join
assert.strictEqual(splitYappCaption('A', 'A\n\nb\nc'), 'b\nc'); // the blank line join
assert.strictEqual(splitYappCaption('A', 'A\nb'), 'b'); // a single line break
assert.strictEqual(splitYappCaption('A', 'A'), '');
// the replaced record moves from folder names to Patreon ids, without doubles
assert.deepStrictEqual(toPatreonIds(['2025-01-01 A', '123', 'renamed away', '2025-01-02 B'], dir => ({ '2025-01-01 A': '123', '2025-01-02 B': '456' } as Record<string, string>)[dir]), ['123', 'renamed away', '456']);
console.log('backfill tests passed');
