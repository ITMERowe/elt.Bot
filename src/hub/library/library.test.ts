import { sidecar, useSidecarRoot } from './sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import { applyDateRenames, listLibrary, movePostsIntoFolder, planDateRenames, stampPostDates, moveRemovedPosts, readPost, fullSizeFiles, savedFile } from './library';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-'));
const add = (dir: string, meta: object | string) => {
  fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(sidecar(root, dir, 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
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
fs.writeFileSync(sidecar(root, '2026-11-17-new', 'post.md'), '# New members\n\npublished, members (Hot & Sticky)\n\nFirst line\n\nSecond paragraph\n');
fs.writeFileSync(path.join(root, '2026-11-17-new', 'media-2.jpg'), 'x');
assert.deepStrictEqual(readPost(root, '2026-11-17-new'), { caption: 'First line\n\nSecond paragraph', files: ['media-2.jpg'] }); // media-1.mp4 is listed but missing
assert.deepStrictEqual(readPost(root, '2026-11-01-old'), { caption: '', files: [] });
// the small copy is listed, the full size one sits beside it: the full size one is picked; videos and lone pictures stay as listed
fs.writeFileSync(path.join(root, '2026-11-17-new', 'media-2.jpeg'), 'xx');
fs.writeFileSync(path.join(root, '2026-11-17-new', 'media-2.jpg'), 'x'.repeat(500));
fs.writeFileSync(path.join(root, '2026-11-17-new', 'media-1.mp4'), 'v');
assert.deepStrictEqual(fullSizeFiles(path.join(root, '2026-11-17-new'), ['media-1.mp4', 'media-2.jpeg']), ['media-1.mp4', 'media-2.jpg']);
assert.deepStrictEqual(fullSizeFiles(path.join(root, '2026-11-17-new'), ['media-2.jpg']), ['media-2.jpg']);
// a "same number" sibling that is byte for byte another number's file is not that picture
const swapped = fs.mkdtempSync(path.join(os.tmpdir(), 'swapped-'));
const bytes = (name: string, size: number, fill: string) => fs.writeFileSync(path.join(swapped, name), fill.repeat(size));
bytes('media-1.jpeg', 10, 'a'); bytes('media-6.jpeg', 900, 'f'); bytes('media-1.jpg', 900, 'f');
assert.deepStrictEqual(fullSizeFiles(swapped, ['media-1.jpeg', 'media-6.jpeg']), ['media-1.jpeg', 'media-6.jpeg']);
// already saved under another extension: that file is used, so nothing is downloaded over or beside it
bytes('media-2.jpg', 900, 'b'); bytes('media-3.mp4', 5, 'v'); bytes('media-4.jpg', 0, 'x');
assert.strictEqual(savedFile(swapped, 'media-2.jpeg'), 'media-2.jpg');
assert.strictEqual(savedFile(swapped, 'media-2.mp4'), null); // a video is not saved because a picture is
assert.strictEqual(savedFile(swapped, 'media-3.jpeg'), null);
assert.strictEqual(savedFile(swapped, 'media-4.jpg'), null); // an empty file is not saved
assert.strictEqual(savedFile(swapped, 'media-5.jpg'), null);
fs.rmSync(swapped, { recursive: true });
assert.strictEqual(readPost(root, 'broken'), null);
assert.strictEqual(readPost(root, 'no-meta'), null);

// post folders directly in Content/ move into posts/; products/, old backups without an id and name clashes stay
const content = fs.mkdtempSync(path.join(os.tmpdir(), 'content-'));
const put = (dir: string, meta: object) => { fs.mkdirSync(path.join(content, dir), { recursive: true }); fs.writeFileSync(sidecar(content, dir, 'meta.json'), JSON.stringify(meta)); };
put('2026-11-17-new', { id: 'b' });
put('2026-11-01-old', { id: 'a' });
put('001-first-backup', { title: 'no id' });
put('products/2026-10-01-thing', { id: 'p' });
put('posts/2026-11-01-old', { id: 'a2' }); // already there: the loose copy is left alone
assert.strictEqual(movePostsIntoFolder(content), 1);
assert.ok(fs.existsSync(sidecar(content, 'posts', '2026-11-17-new', 'meta.json')));
assert.ok(fs.existsSync(path.join(content, '2026-11-01-old'))); // not overwritten
assert.ok(fs.existsSync(path.join(content, '001-first-backup')));
assert.ok(fs.existsSync(sidecar(content, 'products', '2026-10-01-thing', 'meta.json')));
assert.strictEqual(movePostsIntoFolder(content), 0); // nothing left to move
// an unzipped copy of a post that was renamed since is not moved in as a second post
put('2026-11-17-same-post-old-name', { id: 'dup-1' });
put('posts/2026-11-17 Renamed', { id: 'dup-1' });
assert.strictEqual(movePostsIntoFolder(content), 0);
assert.strictEqual(movePostsIntoFolder(path.join(content, 'missing')), 0);
fs.rmSync(content, { recursive: true });

// the heading is Gank's own title when the post is on Gank (Yapp's first line is "title - text"), else the title
assert.strictEqual(items[0].heading, items[0].title);
const headRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'heading-'));
for (const [dir, meta] of Object.entries({ a: { id: 'a', title: "new cosplay for CF23 - i'll be cosplaying her for CF", platforms: { yapp: { id: 'a' }, gank: { id: 'ga', title: 'new cosplay for CF23' } } }, b: { id: 'b', title: 'only on yapp - with text' }, c: { id: 'c', title: 'x - y', platforms: { gank: { id: 'gc', title: '  ' } } } })) { fs.mkdirSync(path.join(headRoot, dir)); fs.writeFileSync(sidecar(headRoot, dir, 'meta.json'), JSON.stringify(meta)); }
fs.mkdirSync(path.join(headRoot, 'd')); fs.writeFileSync(sidecar(headRoot, 'd', 'meta.json'), JSON.stringify({ id: 'd', title: 'front or back ??', platforms: { yapp: { id: 'd' }, gank: { id: 'gd', title: 'front or back?' } } }));
const headings = Object.fromEntries(listLibrary(headRoot).items.map(item => [item.id, item.heading]));
assert.deepStrictEqual(headings, { a: 'new cosplay for CF23', b: 'only on yapp - with text', c: 'x - y', d: 'front or back' }); // a blank Gank title falls back; d: only what both agree on
fs.rmSync(headRoot, { recursive: true });

// removed posts move out of posts/ into removed/; the rest stay, and an existing name is not overwritten
const moveRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'move-'));
const putPost = (dir: string, meta: object) => { fs.mkdirSync(path.join(moveRoot, 'posts', dir), { recursive: true }); fs.writeFileSync(sidecar(moveRoot, 'posts', dir, 'meta.json'), JSON.stringify(meta)); };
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
assert.ok(fs.existsSync(sidecar(moveRoot, 'removed', 'gone', 'meta.json')));
assert.ok(!fs.existsSync(path.join(moveRoot, 'posts', 'gone')));
assert.ok(fs.existsSync(path.join(moveRoot, 'posts', 'keep'))); // not marked: stays
assert.ok(fs.existsSync(path.join(moveRoot, 'posts', 'clash'))); // name taken in removed/: stays
assert.strictEqual(listLibrary(path.join(moveRoot, 'posts')).items.map(item => item.id).sort().join(), 'c,k'); // the Library no longer lists the moved one
assert.strictEqual(moveRemovedPosts(moveRoot), 0);
assert.strictEqual(moveRemovedPosts(path.join(moveRoot, 'missing')), 0);
fs.rmSync(moveRoot, { recursive: true });

// a folder's meta.json is read again when it changes, and a folder that is gone drops out of the list
const metaPath = sidecar(root, '2026-11-10-ppv', 'meta.json');
fs.writeFileSync(metaPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(metaPath, 'utf8')), title: 'Paid again' }));
const later = new Date(Date.now() + 5000);
fs.utimesSync(metaPath, later, later); // a rewrite in the same clock tick would keep the old modified time
assert.strictEqual(listLibrary(root).items.find(item => item.id === 'c')?.title, 'Paid again');
fs.rmSync(path.join(root, '2026-11-17-new'), { recursive: true });
assert.deepStrictEqual(listLibrary(root).items.map(item => item.id), ['c', 'a']);

// a post on Gank shows Gank's date (Yapp dated the copy), a post only on Yapp or with no usable Gank date keeps Yapp's, and the list sorts by the date shown
const dates = fs.mkdtempSync(path.join(os.tmpdir(), 'library-dates-'));
const addDated = (dir: string, meta: object) => { fs.mkdirSync(path.join(dates, dir)); fs.writeFileSync(sidecar(dates, dir, 'meta.json'), JSON.stringify({ type: 'published', visibility: 'public', tiers: [], files: [], ...meta })); };
addDated('both', { id: 'on-both', title: 'on both', createdAt: '2026-10-01T00:00:00Z', platforms: { yapp: { id: 'on-both' }, gank: { id: 'g1', createdAt: '2025-07-01T09:30:00Z' } } });
addDated('yapp-only', { id: 'yapp-only', title: 'yapp only', createdAt: '2026-10-16T00:00:00Z', platforms: { yapp: { id: 'yapp-only' } } });
addDated('bad-gank-date', { id: 'bad', title: 'bad gank date', createdAt: '2026-10-02T00:00:00Z', platforms: { yapp: { id: 'bad' }, gank: { id: 'g2', createdAt: 'not a date' } } });
addDated('gank-only', { id: 'g3', title: 'gank only', createdAt: '2026-06-08T00:00:00Z', platforms: { gank: { id: 'g3', createdAt: '2026-06-08T00:00:00Z' } } });
addDated('old-format', { id: 'old', title: 'saved before platforms existed', createdAt: '2026-10-01T12:00:00Z' });
const dated = listLibrary(dates).items;
const dateOf = (id: string) => dated.find(item => item.id === id)?.createdAt;
assert.strictEqual(dateOf('on-both'), '2025-07-01T09:30:00Z');
assert.strictEqual(dateOf('yapp-only'), '2026-10-16T00:00:00Z');
assert.strictEqual(dateOf('bad'), '2026-10-02T00:00:00Z');
assert.strictEqual(dateOf('g3'), '2026-06-08T00:00:00Z');
assert.strictEqual(dateOf('old'), '2026-10-01T12:00:00Z');
assert.deepStrictEqual(dated.map(item => item.id), ['yapp-only', 'bad', 'old', 'g3', 'on-both']); // newest first by the date shown
fs.rmSync(dates, { recursive: true });

// folders take the date of the post: only a folder whose meta.json gives another date is renamed, never over an existing folder
const named = fs.mkdtempSync(path.join(os.tmpdir(), 'library-rename-'));
const addNamed = (dir: string, meta: object | null) => { fs.mkdirSync(path.join(named, dir)); if (meta) fs.writeFileSync(sidecar(named, dir, 'meta.json'), JSON.stringify(meta)); fs.writeFileSync(path.join(named, dir, 'media-1.jpg'), 'x'); };
addNamed('2026-10-01-copied-aaaa1111', { id: 'a', title: 'copied', createdAt: '2026-10-01T00:00:00Z', platforms: { yapp: { id: 'a' }, gank: { id: 'g', createdAt: '2025-07-01T09:30:00Z' } } }); // Yapp's copy date on the folder, Gank's date is the real one
addNamed('2025-07-02-right-bbbb2222', { id: 'b', title: 'right', createdAt: '2026-10-01T00:00:00Z', platforms: { yapp: { id: 'b' }, gank: { id: 'g', createdAt: '2025-07-02T01:00:00Z' } } }); // already named for its date
addNamed('2026-10-16-yapp-only-cccc3333', { id: 'c', title: 'yapp only', createdAt: '2026-10-16T00:00:00Z', platforms: { yapp: { id: 'c' } } });
addNamed('2026-10-02-bad-date-dddd4444', { id: 'd', title: 'bad date', createdAt: '2026-10-02T00:00:00Z', platforms: { yapp: { id: 'd' }, gank: { id: 'g', createdAt: 'not a date' } } });
addNamed('2026-10-03-taken-eeee5555', { id: 'e', title: 'taken', createdAt: '2026-10-03T00:00:00Z', platforms: { yapp: { id: 'e' }, gank: { id: 'g', createdAt: '2025-01-01T00:00:00Z' } } });
addNamed('2025-01-01-taken-eeee5555', { id: 'e2', title: 'already there', createdAt: '2025-01-01T00:00:00Z' }); // the new name of the one above is in use
addNamed('no-date-prefix', { id: 'f', title: 'no prefix', createdAt: '2026-10-04T00:00:00Z', platforms: { yapp: { id: 'f' }, gank: { id: 'g', createdAt: '2025-02-02T00:00:00Z' } } });
addNamed('2026-10-05-no-meta-ffff6666', null);
const plan = planDateRenames(named);
assert.deepStrictEqual(plan, [{ from: '2026-10-01-copied-aaaa1111', to: '2025-07-01-copied-aaaa1111' }]); // everything else is left alone
const result = applyDateRenames(named, plan);
assert.strictEqual(result.done.length, 1);
assert.deepStrictEqual(result.failed, []);
assert.ok(fs.existsSync(path.join(named, '2025-07-01-copied-aaaa1111', 'media-1.jpg')), 'the folder and its files moved together');
assert.ok(!fs.existsSync(path.join(named, '2026-10-01-copied-aaaa1111')));
assert.deepStrictEqual(planDateRenames(named), []); // a second run has nothing left to do
assert.deepStrictEqual(planDateRenames(path.join(named, 'missing')), []);
const clash = applyDateRenames(named, [{ from: '2026-10-16-yapp-only-cccc3333', to: '2025-07-02-right-bbbb2222' }, { from: 'gone', to: 'anywhere' }]);
assert.strictEqual(clash.done.length, 0); // never over an existing folder, and a missing one is reported, not thrown
assert.strictEqual(clash.failed.length, 2);
assert.ok(fs.existsSync(path.join(named, '2026-10-16-yapp-only-cccc3333')));
fs.rmSync(named, { recursive: true });

// folders get the post's date as their modified time, so "Date modified" sorts like the Library (Gank's date for a post on Gank)
const stamped = fs.mkdtempSync(path.join(os.tmpdir(), 'library-stamp-'));
const addStamped = (dir: string, meta: object | string) => { fs.mkdirSync(path.join(stamped, dir)); fs.writeFileSync(sidecar(stamped, dir, 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta)); };
addStamped('c-yapp', { id: 'c', createdAt: '2026-10-16T08:00:00Z', platforms: { yapp: { id: 'c' } } });
addStamped('a-both', { id: 'a', createdAt: '2026-10-01T00:00:00Z', platforms: { yapp: { id: 'a' }, gank: { id: 'g', createdAt: '2025-07-01T09:30:00Z' } } });
addStamped('b-gank', { id: 'b', createdAt: '2026-06-08T10:00:00Z', platforms: { gank: { id: 'b', createdAt: '2026-06-08T10:00:00Z' } } });
addStamped('d-broken', '{not json');
addStamped('e-no-date', { id: 'e' });
const modified = (dir: string) => fs.statSync(path.join(stamped, dir)).mtime.toISOString();
assert.strictEqual(stampPostDates(stamped), 3); // the broken and the dateless folders are left alone
assert.strictEqual(modified('a-both'), '2025-07-01T09:30:00.000Z');
assert.strictEqual(modified('b-gank'), '2026-06-08T10:00:00.000Z');
assert.strictEqual(modified('c-yapp'), '2026-10-16T08:00:00.000Z');
const byModified = fs.readdirSync(stamped).filter(name => ['a-both', 'b-gank', 'c-yapp'].includes(name)).sort((a, b) => fs.statSync(path.join(stamped, a)).mtimeMs - fs.statSync(path.join(stamped, b)).mtimeMs);
assert.deepStrictEqual(byModified, ['a-both', 'b-gank', 'c-yapp']); // oldest first by Date modified
assert.strictEqual(stampPostDates(stamped), 0); // nothing to change the second time
fs.writeFileSync(path.join(stamped, 'a-both', 'media-1.jpg'), 'x'); // adding a file moves the folder's time to now
assert.notStrictEqual(modified('a-both'), '2025-07-01T09:30:00.000Z');
assert.strictEqual(stampPostDates(stamped), 1); // and the next run puts it back
assert.strictEqual(modified('a-both'), '2025-07-01T09:30:00.000Z');
assert.strictEqual(stampPostDates(path.join(stamped, 'missing')), 0);
fs.rmSync(stamped, { recursive: true });

fs.rmSync(root, { recursive: true });
console.log('library tests passed');
