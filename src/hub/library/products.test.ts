import { sidecar, useSidecarRoot } from './sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gankRecordOf, keepSaved, indexProducts, listProducts, matchProducts, productEntries, productFolder, productMarkdown, productMeta, saveGankProduct, saveGankProducts, saveProduct } from './products';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import type { GankProduct } from '../platforms/gank';

// Shaped like Yapp's product detail (the Blanc product of this account, trimmed).
const detail = (sales: number) => ({
  uuid: 'f727985a-c921-438c-807f-faadd81d7fa2', title: '[Spicy] Blanc &amp; Co', description: 'Blanc Fortune Express', privateDescription: '30 photos&#x20;',
  shortUrl: 'EZMJnZN_Kx', price: 380000, isSetDiscount: true, discount: 280000, discountType: 'flat', isLimitProductSales: true, limitProductSales: 20, slotsSold: 13,
  productViewCounter: 1305, productPurchaseCounter: sales, productRevenue: sales * 100000, status: 'active', productType: 'digital_download',
  createdAt: '2026-10-07T11:31:42.2Z', updatedAt: '2026-11-21T04:19:03Z', thumbnailImage: 'https://asset.yapp.ink/x/files/9be6.jpeg?Expires=1&Signature=2',
  productImages: [], productFiles: [], embedLinks: [{ url: 'https://drive.google.com/drive/folders/abc', label: 'Click here!' }],
  buyerEmail: 'secret@example.com'
});

const meta = productMeta(detail(13));
assert.strictEqual(meta.title, '[Spicy] Blanc & Co'); // entities decoded
assert.strictEqual(meta.privateDescription, '30 photos'); // numeric entity decoded, trimmed
assert.strictEqual(meta.salePrice, 100000); // 380000 less a flat 280000
assert.strictEqual(meta.limit, 20);
assert.strictEqual(meta.url, 'https://yapp.ink/s/EZMJnZN_Kx');
assert.deepStrictEqual(meta.links, [{ label: 'Click here!', url: 'https://drive.google.com/drive/folders/abc' }]);
assert.strictEqual(productFolder(meta), '2026-10-07 [Spicy] Blanc & Co'); // date and title, readable; the id lives in meta.json
assert.strictEqual(productMeta({ ...detail(1), discountType: 'percentage', discount: 25 }).salePrice, 285000);
assert.strictEqual(productMeta({ ...detail(1), isSetDiscount: false }).salePrice, 380000);
assert.ok(!JSON.stringify(meta).includes('secret@example.com')); // buyer details are never kept

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-products-'));
  const downloads: string[] = [];
  const download = async (url: string, dest: string) => { downloads.push(url); fs.writeFileSync(dest, 'x'); };
  const known = indexProducts(dir);

  assert.deepStrictEqual(await saveProduct(dir, known, detail(13), download), { result: 'added', failed: 0 });
  assert.strictEqual(downloads.length, 1); // the thumbnail
  const folder = fs.readdirSync(dir)[0];
  assert.ok(fs.existsSync(path.join(dir, folder, 'thumbnail.jpeg')));
  assert.ok(fs.readFileSync(sidecar(dir, folder, 'product.md'), 'utf8').includes('https://drive.google.com/drive/folders/abc'));

  const again = indexProducts(dir);
  assert.deepStrictEqual(await saveProduct(dir, again, detail(13), download), { result: 'skipped', failed: 0 });
  assert.strictEqual(downloads.length, 1); // nothing downloaded twice
  assert.strictEqual((await saveProduct(dir, again, detail(14), download)).result, 'updated'); // new sale refreshes the details
  assert.strictEqual(fs.readdirSync(dir).length, 1);
  assert.strictEqual(listProducts(dir)[0].sales, 14);

  // a Gank product is saved like a Yapp one, with its link and picture, and the page can tell the two apart
  const gankDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-gank-products-'));
  const gankDownloads: string[] = [];
  const gankDownload = async (url: string, dest: string) => { gankDownloads.push(url); fs.writeFileSync(dest, 'x'); };
  const product = (sales: number): GankProduct => ({ id: '4c6e379b-da46-44bb-9f78-375cdee3451b', title: '[Spicy] Sexy Teacher', slug: '84795-karamelt-spicy-sexy-teacher', price: 21, active: true, listed: true, thumbUrl: 'https://lh3.example.com/d/abc=s220', createdAt: '2026-01-06T11:00:44Z', updatedAt: '2026-08-03T16:23:24Z', description: 'After the delay its finally here', tags: ['🌶️'], links: [{ label: 'Sexy Teacher', url: 'https://drive.google.com/drive/folders/zzz' }], sales, revenue: sales * 21, firstSaleAt: '2026-01-23T00:00:00Z', lastSaleAt: '2026-08-03T00:00:00Z' });
  const gankKnown = indexProducts(gankDir);
  assert.deepStrictEqual(await saveGankProduct(gankDir, gankKnown, product(4), gankDownload), { result: 'added', failed: 0 });
  const gankFolder = fs.readdirSync(gankDir)[0];
  assert.strictEqual(gankFolder, '2026-01-06 [Spicy] Sexy Teacher'); // the listing's date, then the title
  assert.ok(fs.existsSync(path.join(gankDir, gankFolder, 'thumbnail.jpg')), 'a picture address without an extension is saved as .jpg');
  const saved = JSON.parse(fs.readFileSync(sidecar(gankDir, gankFolder, 'meta.json'), 'utf8'));
  assert.deepStrictEqual([saved.platform, saved.currency, saved.status, saved.sales, saved.revenue, saved.thumbnail], ['gank', 'USD', 'active', 4, 84, 'thumbnail.jpg']);
  assert.deepStrictEqual(saved.links, [{ label: 'Sexy Teacher', url: 'https://drive.google.com/drive/folders/zzz' }]);
  const text = fs.readFileSync(sidecar(gankDir, gankFolder, 'product.md'), 'utf8');
  assert.ok(text.includes('active, $21.00, 4 sales, $84.00 revenue') && text.includes('https://ganknow.com/services/84795-karamelt-spicy-sexy-teacher') && text.includes('- Sexy Teacher: https://drive.google.com/drive/folders/zzz') && text.includes('Tags: 🌶️'));
  const gankAgain = indexProducts(gankDir);
  assert.deepStrictEqual(await saveGankProduct(gankDir, gankAgain, product(4), gankDownload), { result: 'skipped', failed: 0 });
  assert.strictEqual(gankDownloads.length, 1); // the picture is not downloaded twice
  assert.strictEqual((await saveGankProduct(gankDir, gankAgain, product(5), gankDownload)).result, 'updated'); // a new sale refreshes it
  assert.strictEqual(fs.readdirSync(gankDir).length, 1);
  assert.deepStrictEqual((await saveGankProduct(gankDir, gankAgain, { ...product(5), id: 'removed-1', thumbUrl: '', links: [], listed: false, active: false, slug: '', createdAt: '' }, async () => { throw new Error('offline'); })).result, 'added'); // removed from Gank, no picture, no listing date: the first sale dates it
  assert.ok(fs.readdirSync(gankDir).includes('2026-01-23 [Spicy] Sexy Teacher'));
  assert.strictEqual(JSON.parse(fs.readFileSync(sidecar(gankDir, '2026-01-23 [Spicy] Sexy Teacher', 'meta.json'), 'utf8')).status, 'removed');
  assert.deepStrictEqual((await saveGankProduct(gankDir, gankAgain, { ...product(5), id: 'offline-2', title: 'No picture today' }, async () => { throw new Error('offline'); })).failed, 1); // a picture that will not download is counted, the product is still saved
  assert.deepStrictEqual(listProducts(gankDir).filter(item => item.platform === 'gank').length, 3);
  assert.strictEqual(listProducts(dir)[0].platform, 'yapp'); // a Yapp product has no platform field and reads as Yapp
  fs.rmSync(gankDir, { recursive: true, force: true });

  // which Gank product is which Yapp product: [Spicy] and plain versions stay apart, platform tags are ignored, a looser fit needs to be the only one
  const yappTitles = [
    { id: 'y-kisaki', title: 'Kisaki - Blue Archive 🐉🔵' },
    { id: 'y-kisaki-spicy', title: '[Spicy] Kisaki - Blue Archive 🐉🔥' },
    { id: 'y-shibari', title: '[Spicy] Shibari White [Yapp Exclusive]' },
    { id: 'y-blanc', title: '[Spicy] Blanc - Nikke [Yapp Early Access]' },
    { id: 'y-claus', title: 'Cutie Claus 🎀🎄' },
    { id: 'y-wave', title: 'Yinlin - Wuthering wave' }
  ];
  const gankTitles = [
    { id: 'g-kisaki-spicy', title: '[Spicy] Kisaki - Blue Archive 🐉🔥' },
    { id: 'g-kisaki', title: 'Kisaki - Blue Archive 🐉🔵' },
    { id: 'g-blanc', title: '[Spicy] Blanc Fortune Express - NIKKE' },
    { id: 'g-claus', title: 'cutie claus' },
    { id: 'g-free', title: '[Free] Ayunda Risu - Hololive.ID' },
    { id: 'g-rover', title: 'Rover - Wuthering Waves' }
  ];
  const twins = matchProducts(yappTitles, gankTitles);
  assert.deepStrictEqual(Object.fromEntries(twins), { 'g-kisaki-spicy': 'y-kisaki-spicy', 'g-kisaki': 'y-kisaki', 'g-blanc': 'y-blanc', 'g-claus': 'y-claus' });
  assert.ok(!twins.has('g-free') && !twins.has('g-rover')); // nothing like them on Yapp; "wuthering" alone is not a fit
  assert.ok(![...twins.values()].includes('y-shibari') && ![...twins.values()].includes('y-wave'));
  // two Gank products that both fit one Yapp product: neither is guessed
  assert.strictEqual(matchProducts([{ id: 'y', title: 'Momo Ayase' }], [{ id: 'a', title: 'Momo Ayase Dan Da Dan' }, { id: 'b', title: 'Momo Ayase Part 2' }]).size, 0);
  assert.strictEqual(matchProducts([{ id: 'y', title: 'Blanc' }], [{ id: 'g', title: 'Blanc Fortune Express' }]).size, 0); // one word is too little for a looser fit
  assert.strictEqual(matchProducts([{ id: 'y', title: 'Cutie Claus' }, { id: 'y2', title: 'Cutie Claus' }], [{ id: 'g', title: 'Cutie Claus' }]).get('g'), 'y'); // one to one
  assert.deepStrictEqual([...matchProducts([], gankTitles)], []);

  // the Products page: each product once, newest first by Gank's release date where it is on Gank
  const savedItem = (id: string, title: string, createdAt: string) => ({ ...productMeta({ ...detail(1), uuid: id, title, createdAt }), platform: 'yapp' as const, dir: id });
  const card = (id: string, title: string, createdAt: string, extra: object = {}) => ({ id, title, slug: id, price: 21, active: true, listed: true, thumbUrl: '', createdAt, updatedAt: '', description: '', tags: [], linkCount: 1, sales: 0, revenue: 0, firstSaleAt: '', lastSaleAt: '', ...extra });
  const entries = productEntries(
    [savedItem('y1', 'Hanging Flowers', '2026-10-01T00:00:00Z'), savedItem('y2', 'Yapp only', '2026-10-07T00:00:00Z'), savedItem('y3', 'Old one', '2026-10-01T00:00:00Z'), { ...savedItem('gold', 'Own folder', '2026-01-01T00:00:00Z'), platform: 'gank' as const }],
    [card('g1', 'Hanging Flowers', '2026-05-14T00:00:00Z'), card('g2', 'Gank only', '2026-08-01T00:00:00Z'), card('g3', 'Removed', '', { listed: false, active: false, firstSaleAt: '2025-01-07T00:00:00Z' }), card('g4', 'Old one', '2024-12-25T00:00:00Z')]
  );
  assert.deepStrictEqual(entries.map(entry => [entry.yapp?.id ?? '-', entry.gank?.id ?? '-']), [['y2', '-'], ['-', 'g2'], ['y1', 'g1'], ['-', 'g3'], ['y3', 'g4']]); // Yapp's 2026-10-01 loses to Gank's 2026-05-14 for Hanging Flowers; a saved Gank-only folder is not listed from disk; the removed one is dated by its first sale
  assert.deepStrictEqual(entries.map(entry => entry.date.slice(0, 10)), ['2026-10-07', '2026-08-01', '2026-05-14', '2025-01-07', '2024-12-25']);
  assert.deepStrictEqual(productEntries([savedItem('y1', 'Only Yapp', '2026-10-01T00:00:00Z')], undefined).map(entry => entry.gank), [null]); // Gank not connected
  assert.deepStrictEqual(productEntries([], []), []);

  // saving the Gank products into Content/products: a match goes into the Yapp folder, the rest get their own folder
  const mergeDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elt-merge-products-')), 'products');
  const mergeKnown = indexProducts(mergeDir);
  await saveProduct(mergeDir, mergeKnown, { ...detail(2), uuid: 'f727985a-0000-0000-0000-000000000001', title: 'Hanging Flowers' }, download);
  const yappFolder = fs.readdirSync(mergeDir)[0];
  const yappBefore = JSON.parse(fs.readFileSync(sidecar(mergeDir, yappFolder, 'meta.json'), 'utf8'));
  assert.strictEqual(yappBefore.platforms, undefined);
  const sample = (id: string, title: string, sales: number): GankProduct => ({ id, title, slug: 'slug-' + id, price: 21, active: true, listed: true, thumbUrl: 'https://img.example/p/abc=s220', createdAt: '2026-05-14T00:00:00Z', updatedAt: '', description: 'Gank text', tags: [], links: [{ label: 'Pack', url: 'https://drive.google.com/drive/folders/q' }], sales, revenue: sales * 21, firstSaleAt: '', lastSaleAt: '' });
  // an earlier run saved the Gank product on its own
  await saveGankProduct(mergeDir, indexProducts(mergeDir), sample('own-1', 'Hanging Flowers', 1), download);
  assert.strictEqual(fs.readdirSync(mergeDir).length, 2);
  const tally = await saveGankProducts(mergeDir, [sample('own-1', 'Hanging Flowers', 3), sample('solo-1', 'Only on Gank', 0)], download);
  assert.deepStrictEqual(tally, { matched: 1, added: 1, updated: 1, skipped: 0, failed: 0 });
  const merged = JSON.parse(fs.readFileSync(sidecar(mergeDir, yappFolder, 'meta.json'), 'utf8'));
  assert.deepStrictEqual([merged.platforms.gank.id, merged.platforms.gank.sales, merged.platforms.gank.revenue, merged.platforms.gank.status], ['own-1', 3, 63, 'active']);
  assert.strictEqual(merged.sales, yappBefore.sales); // the Yapp side is as it was
  const mergedText = fs.readFileSync(sidecar(mergeDir, yappFolder, 'product.md'), 'utf8');
  assert.ok(mergedText.includes('## Gank') && mergedText.includes('active, $21.00, 3 sales, $63.00 revenue') && mergedText.includes('Rp') && mergedText.includes('- Pack: https://drive.google.com/drive/folders/q'));
  assert.strictEqual(fs.readdirSync(mergeDir).length, 2); // the Yapp folder and the one only on Gank: the product that matched has no folder of its own any more
  assert.strictEqual(fs.readdirSync(path.join(path.dirname(mergeDir), 'merged')).length, 1); // its own copy was moved aside to merged/, not deleted
  assert.deepStrictEqual(await saveGankProducts(mergeDir, [sample('own-1', 'Hanging Flowers', 3), sample('solo-1', 'Only on Gank', 0)], download), { matched: 1, added: 0, updated: 0, skipped: 2, failed: 0 }); // a second run changes nothing
  // refreshing the Yapp side keeps the Gank record
  await saveProduct(mergeDir, indexProducts(mergeDir), { ...detail(5), uuid: 'f727985a-0000-0000-0000-000000000001', title: 'Hanging Flowers' }, download);
  const refreshed = JSON.parse(fs.readFileSync(sidecar(mergeDir, yappFolder, 'meta.json'), 'utf8'));
  assert.deepStrictEqual([refreshed.sales, refreshed.platforms.gank.sales], [5, 3]);
  assert.ok(fs.readFileSync(sidecar(mergeDir, yappFolder, 'product.md'), 'utf8').includes('## Gank'));
  assert.ok(!productMarkdown({ ...refreshed, platforms: undefined }).includes('## Gank'));
  fs.rmSync(path.dirname(mergeDir), { recursive: true, force: true });

  // a delisted product, or a links read that came back empty, never blanks what is saved
  const full = gankRecordOf({ ...product(5), description: 'long text', tags: ['a'], links: [{ label: 'Drive', url: 'https://d/x' }], listed: true, slug: 's', createdAt: '2026-01-01T00:00:00Z' });
  const blank = gankRecordOf({ ...product(6), description: '', tags: [], links: [], listed: false, active: false, slug: '', createdAt: '', updatedAt: '' });
  const filled = keepSaved(blank, full);
  assert.deepStrictEqual([filled.status, filled.sales, filled.description, filled.tags, filled.links, filled.slug, filled.createdAt], ['removed', 6, 'long text', ['a'], full.links, 's', '2026-01-01T00:00:00Z']);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('products tests passed');
})().catch(error => { console.error(error); process.exit(1); });
