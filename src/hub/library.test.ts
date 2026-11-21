import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listLibrary, movePostsIntoFolder, moveRemovedPosts, readPost } from './library';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-'));
const add = (dir: string, meta: object | string) => {
  fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(path.join(root, dir, 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
};
add('2026-11-01-old', { id: 'a', title: 'Old public', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-11-01T10:00:00Z', files: ['media-1.jpg'] });
add('2026-11-17-new', { id: 'b', title: 'New members', type: 'published', visibility: 'members', tiers: ['Hot & Sticky', 'Karamelt Overflow'], createdAt: '2026-11-17T10:00:00Z', files: ['media-1.mp4', 'media-2.jpg'], sales: 3, revenue: 90000 });
add('2026-11-10-ppv', { id: 'c', title: 'Paid', type: 'draft', visibility: 'ppv', price: 75000, createdAt: '2026-11-10T10:00:00Z', files: [] });
add('001-first-backup', { title: 'No id', memberOnly: true, files: [] }); // first version of the backup
add('broken', '{not json');
fs.mkdirSync(path.join(root, 'no-meta'));
fs.writeFileSync(path.join(root, 'stray.txt'), 'x');

const { items, legacy } = listLibrary(root);
assert.deepStrictEqual(items.map(item => item.id), ['b', 'c', 'a']); // newest first
assert.strictEqual(items[0].audience, 'members (Hot & Sticky, Karamelt Overflow)');
assert.strictEqual(items[0].files, 2);
assert.deepStrictEqual(items[0].tiers, ['Hot & Sticky', 'Karamelt Overflow']);
assert.deepStrictEqual(items[items.length - 1].tiers, []);
assert.strictEqual(items[0].cover, 'media-2.jpg'); // an image wins over an earlier video
assert.strictEqual(items[items.length - 1].cover, 'media-1.jpg');
assert.strictEqual(items.find(item => item.id === 'c')?.cover, null);
assert.strictEqual(items[0].removed, null);
assert.deepStrictEqual([items[0].yapp, items[0].gank, items[0].currency, items[0].needsReview], [true, false, 'IDR', false]); // saved before platforms existed: a Yapp post
assert.strictEqual(items[0].sales, 3);
assert.strictEqual(items[0].revenue, 90000);
assert.strictEqual(items[1].sales, null); // a backup without sales numbers
assert.strictEqual(items[1].audience, 'pay per view Rp75000');
assert.strictEqual(items[1].type, 'draft');
assert.strictEqual(items[2].audience, 'public');
assert.strictEqual(legacy, 1);
assert.deepStrictEqual(listLibrary(path.join(root, 'missing')), { items: [], legacy: 0 });

// preview data for one post: caption without the title and audience lines, only media that exists
fs.writeFileSync(path.join(root, '2026-11-17-new', 'post.md'), '# New members\n\npublished, members (Hot & Sticky)\n\nFirst line\n\nSecond paragraph\n');
fs.writeFileSync(path.join(root, '2026-11-17-new', 'media-2.jpg'), 'x');
assert.deepStrictEqual(readPost(root, '2026-11-17-new'), { caption: 'First line\n\nSecond paragraph', files: ['media-2.jpg'] }); // media-1.mp4 is listed but missing
assert.deepStrictEqual(readPost(root, '2026-11-01-old'), { caption: '', files: [] });
assert.strictEqual(readPost(root, 'broken'), null);
assert.strictEqual(readPost(root, 'no-meta'), null);

// post folders directly in Content/ move into posts/; products/, old backups without an id and name clashes stay
const content = fs.mkdtempSync(path.join(os.tmpdir(), 'content-'));
const put = (dir: string, meta: object) => { fs.mkdirSync(path.join(content, dir), { recursive: true }); fs.writeFileSync(path.join(content, dir, 'meta.json'), JSON.stringify(meta)); };
put('2026-11-17-new', { id: 'b' });
put('2026-11-01-old', { id: 'a' });
put('001-first-backup', { title: 'no id' });
put('products/2026-10-01-thing', { id: 'p' });
put('posts/2026-11-01-old', { id: 'a2' }); // already there: the loose copy is left alone
assert.strictEqual(movePostsIntoFolder(content), 1);
assert.ok(fs.existsSync(path.join(content, 'posts', '2026-11-17-new', 'meta.json')));
assert.ok(fs.existsSync(path.join(content, '2026-11-01-old'))); // not overwritten
assert.ok(fs.existsSync(path.join(content, '001-first-backup')));
assert.ok(fs.existsSync(path.join(content, 'products', '2026-10-01-thing', 'meta.json')));
assert.strictEqual(movePostsIntoFolder(content), 0); // nothing left to move
assert.strictEqual(movePostsIntoFolder(path.join(content, 'missing')), 0);
fs.rmSync(content, { recursive: true });

// the heading is Gank's own title when the post is on Gank (Yapp's first line is "title - text"), else the title
assert.strictEqual(items[0].heading, items[0].title);
const headRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'heading-'));
for (const [dir, meta] of Object.entries({ a: { id: 'a', title: "new cosplay for CF23 - i'll be cosplaying her for CF", platforms: { yapp: { id: 'a' }, gank: { id: 'ga', title: 'new cosplay for CF23' } } }, b: { id: 'b', title: 'only on yapp - with text' }, c: { id: 'c', title: 'x - y', platforms: { gank: { id: 'gc', title: '  ' } } } })) { fs.mkdirSync(path.join(headRoot, dir)); fs.writeFileSync(path.join(headRoot, dir, 'meta.json'), JSON.stringify(meta)); }
fs.mkdirSync(path.join(headRoot, 'd')); fs.writeFileSync(path.join(headRoot, 'd', 'meta.json'), JSON.stringify({ id: 'd', title: 'front or back ??', platforms: { yapp: { id: 'd' }, gank: { id: 'gd', title: 'front or back?' } } }));
const headings = Object.fromEntries(listLibrary(headRoot).items.map(item => [item.id, item.heading]));
assert.deepStrictEqual(headings, { a: 'new cosplay for CF23', b: 'only on yapp - with text', c: 'x - y', d: 'front or back' }); // a blank Gank title falls back; d: only what both agree on
fs.rmSync(headRoot, { recursive: true });

// removed posts move out of posts/ into removed/; the rest stay, and an existing name is not overwritten
const moveRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'move-'));
const putPost = (dir: string, meta: object) => { fs.mkdirSync(path.join(moveRoot, 'posts', dir), { recursive: true }); fs.writeFileSync(path.join(moveRoot, 'posts', dir, 'meta.json'), JSON.stringify(meta)); };
putPost('keep', { id: 'k' });
putPost('gone', { id: 'g', removedFromYapp: '2026-11-21T10:00:00Z' });
putPost('clash', { id: 'c', removedFromYapp: '2026-11-21T10:00:00Z' });
fs.mkdirSync(path.join(moveRoot, 'removed', 'clash'), { recursive: true });
putPost('both', { id: 'b', removedFromYapp: '2026-11-21T10:00:00Z', platforms: { yapp: { id: 'b' }, gank: { id: 'gb' } } }); // removed from Yapp, still on Gank
putPost('gone-both', { id: 'gb2', removedFromYapp: '2026-11-21T10:00:00Z', platforms: { yapp: { id: 'gb2' }, gank: { id: 'gb2g', removedAt: '2026-11-21T10:00:00Z' } } }); // gone from both
assert.strictEqual(moveRemovedPosts(moveRoot), 2);
assert.ok(fs.existsSync(path.join(moveRoot, 'posts', 'both'))); // still on Gank: stays in the library
assert.ok(fs.existsSync(path.join(moveRoot, 'removed', 'gone-both')));
fs.rmSync(path.join(moveRoot, 'removed', 'gone-both'), { recursive: true }); fs.rmSync(path.join(moveRoot, 'posts', 'both'), { recursive: true });
assert.strictEqual(moveRemovedPosts(moveRoot), 0);
fs.mkdirSync(path.join(moveRoot, 'removed', 'gone'), { recursive: true }); // put the test state back for the rest of the checks
fs.rmSync(path.join(moveRoot, 'removed', 'gone'), { recursive: true });
putPost('gone', { id: 'g', removedFromYapp: '2026-11-21T10:00:00Z' });
assert.strictEqual(moveRemovedPosts(moveRoot), 1);
assert.ok(fs.existsSync(path.join(moveRoot, 'removed', 'gone', 'meta.json')));
assert.ok(!fs.existsSync(path.join(moveRoot, 'posts', 'gone')));
assert.ok(fs.existsSync(path.join(moveRoot, 'posts', 'keep'))); // not marked: stays
assert.ok(fs.existsSync(path.join(moveRoot, 'posts', 'clash'))); // name taken in removed/: stays
assert.strictEqual(listLibrary(path.join(moveRoot, 'posts')).items.map(item => item.id).sort().join(), 'c,k'); // the Library no longer lists the moved one
assert.strictEqual(moveRemovedPosts(moveRoot), 0);
assert.strictEqual(moveRemovedPosts(path.join(moveRoot, 'missing')), 0);
fs.rmSync(moveRoot, { recursive: true });

fs.rmSync(root, { recursive: true });
console.log('library tests passed');
