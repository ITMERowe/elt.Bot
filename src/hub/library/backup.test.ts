import { sidecar, useSidecarRoot } from './sidecar';
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

// Loads the mapping code out of the browser script and checks it against posts shaped like Yapp's own post list.
const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'public', 'yapp-scraper.js'), 'utf8');
const afterStart = src.split('// meta:start')[1];
const code = afterStart.slice(afterStart.indexOf('\n')).split('// meta:end')[0];
const { postMeta, folderName, extensionOf, decodeText } = new Function(code + '; return { postMeta, folderName, extensionOf, decodeText };')();

const members = {
  uuid: 'ab12cd34-aaaa-bbbb-cccc-111122223333',
  content: 'Nice hot shower &amp; more\nsecond line',
  visibility: 'membership_only',
  price: 0,
  tierMemberships: [{ name: 'Hot &amp; Sticky' }, { name: 'Karamelt Overflow' }],
  createdAt: '2026-11-17T12:25:59.67405Z',
  scheduledAt: null,
  isPinned: true,
  totalSales: 3,
  totalRevenue: 90000
};
const meta = postMeta(members, 'published');
assert.strictEqual(meta.title, 'Nice hot shower & more'); // entities decoded, first line only
assert.strictEqual(meta.visibility, 'members');
assert.deepStrictEqual(meta.tiers, ['Hot & Sticky', 'Karamelt Overflow']);
assert.strictEqual(meta.price, null); // a price only counts for pay per view
assert.strictEqual(meta.pinned, true);
assert.strictEqual(meta.sales, 3);
assert.strictEqual(folderName(meta), '2026-11-17 Nice hot shower & more'); // readable: date and title, the id is in meta.json

const ppv = postMeta({ uuid: 'ffff0000-1', content: 'Paid', visibility: 'pay_per_view', price: 75000, tierMemberships: [], createdAt: '2026-11-10T01:00:00Z', scheduledAt: '2026-12-02T06:45:00Z' }, 'scheduled');
assert.strictEqual(ppv.visibility, 'ppv');
assert.strictEqual(ppv.price, 75000);
assert.strictEqual(ppv.scheduledAt, '2026-12-02T06:45:00Z');
assert.strictEqual(ppv.type, 'scheduled');

assert.strictEqual(postMeta({ uuid: 'x', content: '', visibility: 'public', createdAt: '2026-01-01T00:00:00Z' }, 'draft').title, 'Untitled');
assert.strictEqual(postMeta({ uuid: 'x', content: 'a', visibility: 'public', createdAt: '2026-01-01T00:00:00Z' }, 'draft').visibility, 'public');
assert.strictEqual(extensionOf('https://asset.yapp.ink/u/files/abc.mp4?Expires=1&Signature=2~3'), '.mp4');
assert.strictEqual(extensionOf('https://asset.yapp.ink/u/files/noext'), '.bin');
assert.strictEqual(decodeText(null), '');

// Incremental backup: what is already saved is skipped, changed details are refreshed, missing media is retried.
import * as os from 'os';
useSidecarRoot(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'elt-sidecar-')));
import { indexBackups, markRemoved, savePost } from './backup';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-backup-'));
  const downloads: string[] = [];
  let failNext = false;
  const download = async (url: string, dest: string) => { if (failNext) throw new Error('boom'); downloads.push(url); fs.writeFileSync(dest, 'x'); };
  const post = (sales: number) => ({ uuid: 'aaaa1111-0000', content: 'Hello', visibility: 'public', createdAt: '2026-11-20T10:00:00Z', totalSales: sales, assets: [{ url: 'https://a.test/1.jpg?x=1', order: 0 }, { url: 'https://a.test/2.mp4', order: 1 }] });
  const known = indexBackups(dir);

  assert.deepStrictEqual(await savePost(dir, known, post(0), 'published', download), { result: 'added', failed: 0 });
  assert.strictEqual(downloads.length, 2);
  const folder = fs.readdirSync(dir)[0];
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar(dir, folder, 'meta.json'), 'utf8')).files, ['media-1.jpg', 'media-2.mp4']);

  // a new run finds the folder by the post id and downloads nothing
  const again = indexBackups(dir);
  assert.strictEqual(again.get('aaaa1111-0000'), folder);
  assert.deepStrictEqual(await savePost(dir, again, post(0), 'published', download), { result: 'skipped', failed: 0 });
  assert.strictEqual(downloads.length, 2);

  // new sales refresh meta.json, still no download
  assert.strictEqual((await savePost(dir, again, post(5), 'published', download)).result, 'updated');
  assert.strictEqual(JSON.parse(fs.readFileSync(sidecar(dir, folder, 'meta.json'), 'utf8')).sales, 5);
  assert.strictEqual(downloads.length, 2);
  assert.strictEqual(fs.readdirSync(dir).length, 1); // never a second folder for the same post

  // what only this app knows survives a rewrite: other platforms' records and the turbo.cr links
  const metaFile = sidecar(dir, folder, 'meta.json');
  const own = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  own.turbo = { 'media-2.mp4': 'https://turbo.cr/embed/x' }; own.platforms.patreon = { id: '9' };
  fs.writeFileSync(metaFile, JSON.stringify(own));
  await savePost(dir, again, post(6), 'published', download);
  const kept = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  assert.deepStrictEqual([kept.sales, kept.turbo, kept.platforms.patreon], [6, own.turbo, { id: '9' }]);
  await savePost(dir, again, post(5), 'published', download);

  // a missing file is downloaded again, and a failed one is counted and kept out of files
  fs.rmSync(path.join(dir, folder, 'media-2.mp4'));
  assert.strictEqual((await savePost(dir, again, post(5), 'published', download)).result, 'updated');
  assert.strictEqual(downloads.length, 3);
  fs.rmSync(path.join(dir, folder, 'media-1.jpg'));
  failNext = true;
  assert.deepStrictEqual(await savePost(dir, again, post(5), 'published', download), { result: 'updated', failed: 1 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar(dir, folder, 'meta.json'), 'utf8')).files, ['media-2.mp4']);

  // a better copy saved under another extension is never joined or replaced by Yapp's
  const postFolder = path.join(dir, folder);
  fs.rmSync(path.join(postFolder, 'media-1.jpg'), { force: true });
  fs.writeFileSync(path.join(postFolder, 'media-1.jpeg'), 'full quality '.repeat(50));
  const sofar = downloads.length;
  await savePost(dir, again, post(5), 'published', download);
  assert.strictEqual(downloads.length, sofar);
  assert.ok(!fs.existsSync(path.join(postFolder, 'media-1.jpg')));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar(postFolder, 'meta.json'), 'utf8')).files, ['media-1.jpeg', 'media-2.mp4']);
  // a saved file Yapp stops offering stays listed
  await savePost(dir, again, { ...post(5), assets: [post(5).assets[0]] }, 'published', download);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar(postFolder, 'meta.json'), 'utf8')).files, ['media-1.jpeg', 'media-2.mp4']);

  // posts deleted on Yapp are marked, never deleted, and the mark goes if the post comes back
  const removedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-removed-'));
  const folders: Record<string, string> = { a: '2026-11-01-a', b: '2026-11-02-b', c: '2026-11-03-c', d: '2026-11-04-d' };
  for (const [id, name] of Object.entries(folders)) { fs.mkdirSync(path.join(removedRoot, name)); fs.writeFileSync(sidecar(removedRoot, name, 'meta.json'), JSON.stringify({ id })); }
  const savedIds = new Map(Object.entries(folders));
  const metaOf = (id: string) => JSON.parse(fs.readFileSync(sidecar(removedRoot, folders[id], 'meta.json'), 'utf8'));
  const at = new Date('2026-11-21T10:00:00Z');
  assert.deepStrictEqual(markRemoved(removedRoot, savedIds, new Set(['a', 'b', 'c']), at), { marked: 1, missing: 1 }); // d is gone from Yapp
  assert.strictEqual(metaOf('d').removedFromYapp, '2026-11-21T10:00:00.000Z');
  assert.strictEqual(metaOf('a').removedFromYapp, undefined);
  assert.ok(fs.existsSync(path.join(removedRoot, folders.d))); // kept
  assert.deepStrictEqual(markRemoved(removedRoot, savedIds, new Set(['a', 'b', 'c']), new Date('2026-12-01T00:00:00Z')), { marked: 0, missing: 1 }); // already marked: the first date stays
  assert.strictEqual(metaOf('d').removedFromYapp, '2026-11-21T10:00:00.000Z');
  assert.deepStrictEqual(markRemoved(removedRoot, savedIds, new Set(), at), { marked: 0, missing: 0 }); // an empty list marks nothing
  assert.deepStrictEqual(markRemoved(removedRoot, savedIds, new Set(['a']), at), { marked: 0, missing: 0 }); // more than half missing: not trusted
  assert.strictEqual(metaOf('b').removedFromYapp, undefined);
  fs.rmSync(removedRoot, { recursive: true, force: true });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('backup tests passed');
})().catch(error => { console.error(error); process.exit(1); });
