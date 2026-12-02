import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readPackage } from './outbox';
import { decodeTierName, tierDetail, tierKey } from '../publishers/yapp';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
const write = (name: string, text = 'x') => fs.writeFileSync(path.join(dir, name), text);

assert.throws(() => readPackage(dir), /caption.txt is missing/);
write('caption.txt', 'My title\nsecond line\n');
assert.throws(() => readPackage(dir), /post.json is missing/);
write('post.json', '{"visibility":"everyone"}');
assert.throws(() => readPackage(dir), /visibility must be/);

// Members posts need tiers.
write('post.json', '{"visibility":"members"}');
assert.throws(() => readPackage(dir), /need "tiers"/);
write('post.json', '{"visibility":"members","tiers":[]}');
assert.throws(() => readPackage(dir), /need "tiers"/);
write('post.json', '{"visibility":"members","tiers":["Hot & Sticky"]}');
write('b.mp4');
write('a.jpg');
write('notes.txt');
let pkg = readPackage(dir);
assert.strictEqual(pkg.title, 'My title');
assert.strictEqual(pkg.visibility, 'members');
assert.deepStrictEqual(pkg.tiers, ['Hot & Sticky']);
assert.deepStrictEqual(pkg.media.map(file => path.basename(file)), ['a.jpg', 'b.mp4']);

// Pay per view needs a whole, positive price.
for (const bad of ['{"visibility":"ppv"}', '{"visibility":"ppv","price":0}', '{"visibility":"ppv","price":"25000"}', '{"visibility":"ppv","price":9.5}']) {
  write('post.json', bad);
  assert.throws(() => readPackage(dir), /need "price"/, bad);
}
write('post.json', '{"visibility":"ppv","price":25000}');
pkg = readPackage(dir);
assert.strictEqual(pkg.price, 25000);
assert.strictEqual(pkg.priceUsd, undefined);
write('post.json', '{"visibility":"ppv","price":25000,"priceUsd":1.5}');
assert.strictEqual(readPackage(dir).priceUsd, 1.5);
write('post.json', '{"visibility":"ppv","price":25000,"priceUsd":1.505}');
assert.throws(() => readPackage(dir), /priceUsd must be dollars/);
assert.deepStrictEqual(pkg.tiers, []);

// A post with its own title: Gank and Patreon get the title and the caption (the caption is optional); Yapp has one text,
// the title, a blank line and the caption, or the title alone when there is no caption; no title keeps the old behaviour
assert.strictEqual(pkg.yappCaption, undefined);
write('post.json', '{"visibility":"public","title":"  Hi there  "}');
pkg = readPackage(dir);
assert.deepStrictEqual([pkg.title, pkg.yappCaption, pkg.caption.startsWith('My title')], ['Hi there', 'Hi there\n\nMy title\nsecond line', true]);
write('caption.txt', '');
assert.deepStrictEqual([readPackage(dir).title, readPackage(dir).caption, readPackage(dir).yappCaption], ['Hi there', '', 'Hi there']); // an empty caption stays empty, Yapp gets the title
write('caption.txt', 'My title\nsecond line\n');

write('post.json', '{"visibility":"public","categories":[" Feet ","PPV","Feet"]}');
assert.deepStrictEqual(readPackage(dir).categories, ['Feet', 'PPV']);
write('post.json', '{"visibility":"public","category":"Feet"}'); // the older single category still reads
assert.deepStrictEqual(readPackage(dir).categories, ['Feet']);
write('post.json', '{"visibility":"public"}');
assert.strictEqual(readPackage(dir).price, undefined);
assert.strictEqual(readPackage(dir).publishAt, undefined);

// publishAt must be a real date, and is normalised to UTC.
write('post.json', '{"visibility":"public","publishAt":"soon"}');
assert.throws(() => readPackage(dir), /publishAt must be/);
write('post.json', '{"visibility":"public","publishAt":"2026-12-01T18:00:00+07:00"}');
assert.strictEqual(readPackage(dir).publishAt, '2026-12-01T11:00:00.000Z');

// Tier names: Yapp escapes them, and matching ignores emoji, case and punctuation but never matches part of a name.
assert.strictEqual(decodeTierName('🥵 Melting &amp; Dripping'), '🥵 Melting & Dripping');
assert.strictEqual(tierKey('🔥 Hot &amp; Sticky'), tierKey('hot & sticky'));
assert.notStrictEqual(tierKey('Hot'), tierKey('🔥 Hot & Sticky'));

// Tier details for the Members screen: counts and prices come from Yapp's list, names are decoded.
assert.deepStrictEqual(
  tierDetail({ name: 'Melting &amp; Dripping', memberCount: 3, activeMemberCount: 2, totalSales: 565531.2, prices: [{ durationMonth: 6, priceIDR: 900000 }, { durationMonth: 1, priceIDR: 180000 }, { durationMonth: 3, priceIDR: null }] }),
  { name: 'Melting & Dripping', members: 3, activeMembers: 2, sales: 565531, prices: [{ months: 1, idr: 180000 }, { months: 6, idr: 900000 }] }
);
assert.deepStrictEqual(tierDetail({ name: 'New' }), { name: 'New', members: 0, activeMembers: 0, sales: 0, prices: [] });

fs.rmSync(dir, { recursive: true });
console.log('outbox tests passed');
