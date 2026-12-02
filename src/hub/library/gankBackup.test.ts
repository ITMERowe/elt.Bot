import { sidecar, useSidecarRoot } from './sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import { backupGank, GankBackupProgress } from './gankBackup';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-gank-'));
  const save = (folder: string, meta: object, files: Record<string, number>) => {
    fs.mkdirSync(path.join(dir, folder));
    for (const [name, size] of Object.entries(files)) fs.writeFileSync(path.join(dir, folder, name), Buffer.alloc(size, 1));
    fs.writeFileSync(sidecar(dir, folder, 'meta.json'), JSON.stringify({ ...meta, files: Object.keys(files) }, null, 2));
  };
  // posts saved from Yapp (flat fields, no platforms yet)
  save('2026-10-01-yor-mommy-aaaa1111', { id: 'y1', title: 'yor mommy', type: 'published', visibility: 'members', tiers: ['Hot'], price: null, createdAt: '2026-10-01T00:00:00Z', sales: 2, revenue: 100 }, { 'media-1.jpg': 10, 'media-2.jpg': 20 });
  save('2026-10-01-new-cosplay-bbbb2222', { id: 'y2', title: "new cosplay for CF23 - i'll be cosplaying her for CF", type: 'published', visibility: 'members', tiers: [], price: null, createdAt: '2026-10-01T00:00:00Z' }, { 'media-1.jpg': 5 });
  save('2026-10-01-front-or-back-cccc3333', { id: 'y3', title: 'front or back?', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-10-01T00:00:00Z' }, { 'media-1.jpg': 7 });
  save('2026-10-01-twin-dddd4444', { id: 'y4', title: 'twin', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-10-01T00:00:00Z' }, { 'media-1.jpg': 3 });
  save('2026-10-02-twin-eeee5555', { id: 'y5', title: 'twin', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-10-02T00:00:00Z' }, { 'media-1.jpg': 4 });

  // Gank's side: the sizes of its files by url
  const sizes: Record<string, number | undefined> = { 'https://m/g1-0.jpg': 10, 'https://m/g1-1.jpg': 20, 'https://m/g2-0.jpg': 5, 'https://m/g3-0.jpg': 999, 'https://m/g4-0.mp4': 50, 'https://m/g5-0.jpg': undefined };
  const gankPost = (id: string, title: string, accessType: string, urls: string[], extra: object = {}) => ({ id, title, content: '', accessType, createdAt: '2026-01-01T00:00:00Z', postMedia: urls.map((url, sort) => ({ url, type: 'image', sort })), userMemberships: null, postSummary: { count_like: 3 }, ...extra });
  let list = [
    gankPost('g1', 'yor mommy', 'private', ['https://m/g1-0.jpg', 'https://m/g1-1.jpg'], { userMemberships: [{ title: 'Hot' }] }), // same files as y1
    gankPost('g2', 'new cosplay for CF23', 'private', ['https://m/g2-0.jpg'], { content: 'i&#39;ll be cosplaying her for CF' }), // title and text split differently, same file as y2
    gankPost('g3', 'front or back?', 'public', ['https://m/g3-0.jpg']), // y3 with a different file
    gankPost('g4', 'only on gank', 'payPerView', ['https://m/g4-0.mp4'], { postPrices: { currency: 'USD', price: 10 }, content: 'text here' }),
    gankPost('g5', 'twin', 'public', ['https://m/g5-0.jpg']) // two look-alikes and no size to tell them apart
  ];
  const downloads: string[] = [];
  const download = async (url: string, dest: string) => { downloads.push(path.basename(path.dirname(dest)) + '/' + path.basename(dest)); fs.writeFileSync(dest, Buffer.alloc(sizes[url] ?? 1, 2)); };
  const deps = (now = new Date('2026-11-21T10:00:00Z')) => ({ posts: async () => list, download, sizeOf: async (url: string) => sizes[url], folderName: (meta: any) => `${meta.createdAt.slice(0, 10)}-${meta.title.replace(/\W+/g, '-').toLowerCase()}-${meta.id.slice(0, 8)}`, extensionOf: (url: string) => (url.match(/\.\w+$/) || ['.bin'])[0], now });
  const fresh = (): GankBackupProgress => ({ done: 0, total: 0, matched: 0, added: 0, updated: 0, skipped: 0, review: 0, removed: 0, failed: 0 });
  const meta = (folder: string) => JSON.parse(fs.readFileSync(sidecar(dir, folder, 'meta.json'), 'utf8'));

  let progress = fresh();
  await backupGank(dir, deps(), progress, () => false);
  assert.strictEqual(progress.total, 5);
  assert.strictEqual(progress.matched, 3); // g1, g2, g3
  assert.strictEqual(progress.added, 1); // g4
  assert.strictEqual(progress.review, 1); // g5
  assert.strictEqual(progress.done, 5);

  // matched with the same files: a Gank record, no download
  const y1 = meta('2026-10-01-yor-mommy-aaaa1111');
  assert.strictEqual(y1.platforms.yapp.id, 'y1'); // the Yapp record is made from the flat fields
  assert.strictEqual(y1.platforms.yapp.sales, 2);
  assert.strictEqual(y1.platforms.gank.id, 'g1');
  assert.strictEqual(y1.platforms.gank.files, null);
  assert.strictEqual(y1.platforms.gank.title, 'yor mommy'); // Gank's own title, kept for display
  assert.strictEqual(meta('2026-10-01-new-cosplay-bbbb2222').platforms.gank.title, 'new cosplay for CF23'); // Yapp's first line is "title - text"; Gank's title is just the title
  assert.deepStrictEqual(y1.platforms.gank.tiers, ['Hot']);
  assert.strictEqual(y1.platforms.gank.currency, 'USD');
  assert.strictEqual(y1.id, 'y1'); // the flat fields are as they were
  assert.strictEqual(meta('2026-10-01-new-cosplay-bbbb2222').platforms.gank.id, 'g2');
  // matched with a different file: only that file is downloaded, next to the post
  assert.deepStrictEqual(meta('2026-10-01-front-or-back-cccc3333').platforms.gank.files, ['gank-media-1.jpg']);
  assert.ok(downloads.includes('2026-10-01-front-or-back-cccc3333/gank-media-1.jpg'));
  assert.ok(!downloads.some(item => item.includes('yor-mommy') || item.includes('new-cosplay'))); // identical files are not saved twice
  // on Gank only: a new post, dollars, files and text
  const only = meta('2026-01-01-only-on-gank-g4');
  assert.deepStrictEqual([only.visibility, only.price, only.currency, only.sales, only.files], ['ppv', 10, 'USD', null, ['media-1.mp4']]);
  assert.ok(!only.platforms.yapp);
  assert.ok(fs.readFileSync(sidecar(dir, '2026-01-01-only-on-gank-g4', 'post.md'), 'utf8').includes('text here'));
  // look-alikes it cannot tell apart: saved as its own post, flagged, with the candidates
  const review = meta('2026-01-01-twin-g5');
  assert.deepStrictEqual(review.needsReview.candidates.sort(), ['2026-10-01-twin-dddd4444', '2026-10-02-twin-eeee5555']);

  // a second run changes nothing and downloads nothing
  const before = downloads.length;
  progress = fresh();
  await backupGank(dir, deps(), progress, () => false);
  assert.deepStrictEqual([progress.matched, progress.added, progress.review, progress.updated, progress.skipped], [0, 0, 0, 0, 5]);
  assert.strictEqual(downloads.length, before);

  // a post deleted on Gank is marked and kept; an empty list marks nothing
  const full = list;
  list = [];
  progress = fresh();
  await backupGank(dir, deps(), progress, () => false);
  assert.strictEqual(progress.removed, 0);
  assert.strictEqual(meta('2026-01-01-only-on-gank-g4').platforms.gank.removedAt, undefined);
  list = full.filter(post => post.id !== 'g4');
  progress = fresh();
  await backupGank(dir, deps(), progress, () => false);
  assert.strictEqual(progress.removed, 1);
  assert.strictEqual(meta('2026-01-01-only-on-gank-g4').platforms.gank.removedAt, '2026-11-21T10:00:00.000Z');
  assert.ok(fs.existsSync(path.join(dir, '2026-01-01-only-on-gank-g4', 'media-1.mp4'))); // kept

  // stopping leaves what is done in place
  progress = fresh();
  await backupGank(path.join(dir, 'empty-start'), deps(), progress, () => true);
  assert.strictEqual(progress.added, 0);

  // a Gank post saved on its own, whose Yapp twin turns up later (uploaded at another time, one file fewer, another audience)
  // is merged into that post, and its own folder is moved aside, not deleted
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-gank-late-'));
  const posts = path.join(root, 'posts');
  fs.mkdirSync(path.join(posts, '2026-11-13-i-miss-you-late0001'), { recursive: true });
  fs.writeFileSync(sidecar(posts, '2026-11-13-i-miss-you-late0001', 'meta.json'), JSON.stringify({ id: 'late1', title: 'i miss you', visibility: 'members', tiers: [], files: ['media-1.jpg'], platforms: { gank: { id: 'late1', visibility: 'members' } } }));
  fs.writeFileSync(path.join(posts, '2026-11-13-i-miss-you-late0001', 'media-1.jpg'), Buffer.alloc(3));
  fs.mkdirSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001'), { recursive: true });
  fs.writeFileSync(sidecar(posts, '2026-11-16-i-miss-you-yapp0001', 'meta.json'), JSON.stringify({ id: 'yapp1', title: 'i miss you', type: 'published', visibility: 'ppv', tiers: [], price: 5, createdAt: '2026-11-16T00:00:00Z', files: ['media-1.jpg'] }));
  fs.writeFileSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001', 'media-1.jpg'), Buffer.alloc(11));
  sizes['https://m/late-0.jpg'] = 11;
  sizes['https://m/late-1.jpg'] = 22;
  list = [gankPost('late1', 'i miss you', 'private', ['https://m/late-0.jpg', 'https://m/late-1.jpg'])];
  progress = fresh();
  await backupGank(posts, deps(), progress, () => false);
  assert.strictEqual(progress.matched, 1);
  const merged = JSON.parse(fs.readFileSync(sidecar(posts, '2026-11-16-i-miss-you-yapp0001', 'meta.json'), 'utf8'));
  assert.strictEqual(merged.platforms.gank.id, 'late1');
  assert.deepStrictEqual(merged.platforms.gank.differs, ['audience: Yapp ppv, Gank members', 'files: Yapp 1, Gank 2']);
  assert.deepStrictEqual(merged.platforms.gank.files, ['gank-media-2.jpg']); // only the file the saved post does not have
  assert.ok(fs.existsSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001', 'gank-media-2.jpg')));
  assert.ok(!fs.existsSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001', 'gank-media-1.jpg')));
  assert.ok(!fs.existsSync(path.join(posts, '2026-11-13-i-miss-you-late0001'))); // its own folder is gone from posts/
  assert.ok(fs.existsSync(path.join(root, 'merged', '2026-11-13-i-miss-you-late0001', 'media-1.jpg'))); // and kept in merged/
  progress = fresh();
  await backupGank(posts, deps(), progress, () => false);
  assert.deepStrictEqual([progress.matched, progress.added, progress.skipped], [0, 0, 1]); // nothing more to do
  // a refresh fetches only the extra file again, never the Gank copies of pictures the post already has
  assert.ok(!fs.existsSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001', 'gank-media-1.jpg')), 'a refresh must not save the Gank copy of a picture the post already has');
  assert.deepStrictEqual(fs.readdirSync(path.join(posts, '2026-11-16-i-miss-you-yapp0001')).filter(name => /^gank-media-/.test(name)), ['gank-media-2.jpg']);

  // Gank copies of pictures the post already has, left by an earlier run, are moved aside and never deleted; the listed extra stays
  const yappDir = path.join(posts, '2026-11-16-i-miss-you-yapp0001');
  fs.copyFileSync(path.join(yappDir, 'media-1.jpg'), path.join(yappDir, 'gank-media-1.jpg')); // a stale copy: the same bytes as media-1.jpg
  progress = fresh();
  await backupGank(posts, deps(), progress, () => false);
  assert.ok(!fs.existsSync(path.join(yappDir, 'gank-media-1.jpg')), 'the stale copy leaves the post folder');
  assert.ok(fs.existsSync(path.join(root, 'duplicates', '2026-11-16-i-miss-you-yapp0001', 'gank-media-1.jpg')), 'and is kept in duplicates/');
  assert.ok(fs.existsSync(path.join(yappDir, 'gank-media-2.jpg')), 'the genuine extra stays');
  assert.ok(fs.existsSync(path.join(yappDir, 'media-1.jpg')), "the post's own picture is untouched");
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar(yappDir, 'meta.json'), 'utf8')).platforms.gank.files, ['gank-media-2.jpg']);

  // sizes unknown (Gank would not say): every Gank file looks new, but one that is the same bytes as a saved picture is not kept
  fs.mkdirSync(path.join(posts, '2026-11-17-no-sizes-yapp0002'), { recursive: true });
  fs.writeFileSync(sidecar(posts, '2026-11-17-no-sizes-yapp0002', 'meta.json'), JSON.stringify({ id: 'yapp2', title: 'no sizes', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-11-17T00:00:00Z', files: ['media-1.jpg', 'media-2.jpg'] }));
  fs.writeFileSync(path.join(posts, '2026-11-17-no-sizes-yapp0002', 'media-1.jpg'), Buffer.alloc(1, 2)); // the same bytes the download below writes
  fs.writeFileSync(path.join(posts, '2026-11-17-no-sizes-yapp0002', 'media-2.jpg'), Buffer.alloc(5, 7));
  list = [gankPost('nosize1', 'no sizes', 'public', ['https://m/nosize-0.jpg', 'https://m/nosize-1.jpg'])]; // no entry in sizes: sizeOf answers undefined
  progress = fresh();
  await backupGank(posts, deps(), progress, () => false);
  const noSizes = path.join(posts, '2026-11-17-no-sizes-yapp0002');
  assert.deepStrictEqual(fs.readdirSync(noSizes).filter(name => /^gank-media-/.test(name)), []); // both downloads were the same bytes as a saved picture
  assert.strictEqual(JSON.parse(fs.readFileSync(sidecar(noSizes, 'meta.json'), 'utf8')).platforms.gank.files, null);
  fs.rmSync(root, { recursive: true, force: true });

  // the saved Gank copy is the better one (all the files, more in them): it stays, takes the Yapp record, and the Yapp copy is set aside
  const better = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-gank-keep-'));
  const keepPosts = path.join(better, 'posts');
  const folderWith = (name: string, meta: object, files: Record<string, number>) => {
    fs.mkdirSync(path.join(keepPosts, name), { recursive: true });
    for (const [file, size] of Object.entries(files)) fs.writeFileSync(path.join(keepPosts, name, file), Buffer.alloc(size, 3));
    fs.writeFileSync(sidecar(keepPosts, name, 'meta.json'), JSON.stringify({ ...meta, files: Object.keys(files) }));
  };
  folderWith('2026-11-13-sunset-gankkeep', { id: 'keep1', title: 'sunset', visibility: 'public', tiers: [], turbo: { 'media-2.mp4': 'https://turbo.cr/embed/k' }, platforms: { gank: { id: 'keep1' }, patreon: { id: '7' } } }, { 'media-1.jpg': 900, 'media-2.mp4': 50 });
  folderWith('2026-11-16-sunset-yapp0009', { id: 'yapp9', title: 'sunset', type: 'published', visibility: 'public', tiers: [], price: null, createdAt: '2026-11-16T00:00:00Z' }, { 'media-1.jpeg': 40, 'media-2.mp4': 50 });
  sizes['https://m/keep-0.jpg'] = 40;
  sizes['https://m/keep-1.mp4'] = 50;
  list = [gankPost('keep1', 'sunset', 'public', ['https://m/keep-0.jpg', 'https://m/keep-1.mp4'])];
  const fetchedSoFar = downloads.length;
  progress = fresh();
  await backupGank(keepPosts, deps(), progress, () => false);
  assert.strictEqual(progress.matched, 1);
  assert.strictEqual(downloads.length, fetchedSoFar); // nothing is fetched over or beside what is saved
  const joined = JSON.parse(fs.readFileSync(sidecar(keepPosts, '2026-11-13-sunset-gankkeep', 'meta.json'), 'utf8'));
  assert.deepStrictEqual([joined.id, joined.files, joined.platforms.yapp.id, joined.platforms.gank.id, joined.platforms.patreon.id], ['yapp9', ['media-1.jpg', 'media-2.mp4'], 'yapp9', 'keep1', '7']);
  assert.deepStrictEqual(joined.turbo, { 'media-2.mp4': 'https://turbo.cr/embed/k' });
  assert.strictEqual(fs.statSync(path.join(keepPosts, '2026-11-13-sunset-gankkeep', 'media-1.jpg')).size, 900);
  assert.ok(fs.existsSync(path.join(better, 'merged', '2026-11-16-sunset-yapp0009', 'media-1.jpeg'))); // the other copy is kept, aside
  fs.rmSync(better, { recursive: true, force: true });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('gank backup tests passed');
})().catch(error => { console.error(error); process.exit(1); });
