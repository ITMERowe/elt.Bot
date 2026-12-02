import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { sidecar, useSidecarRoot } from './sidecar';
import { backupPatreon, emptyPatreon, parsePatreonPost } from './patreonBackup';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-patreon-backup-'));
useSidecarRoot(path.join(root, 'details'));
const posts = path.join(root, 'library', 'posts'), products = path.join(root, 'library', 'products');
const write = (file: string, data: unknown) => fs.writeFileSync(file, JSON.stringify(data));
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

// what Patreon answers for a post: a members post with two pictures, a public post, a pay per post one, a text post
const answer = (id: string, attrs: any, rules: any[], extra: any[] = []) => ({ data: { id, attributes: { title: `Post ${id}`, content: '<p>Hello &amp; welcome</p><p>second</p>', published_at: '2026-03-05T10:00:00.000+00:00', url: `https://www.patreon.com/posts/${id}`, like_count: 3, comment_count: 1, post_type: 'image_file', ...attrs }, relationships: { images: { data: [] } } }, included: [...rules, ...extra] });
const tierRule = (ruleId: string, tierId: string) => ({ id: ruleId, type: 'access-rule', attributes: { access_rule_type: 'tier' }, relationships: { tier: { data: { id: tierId } } } });
const tier = (id: string, title: string) => ({ id, type: 'reward', attributes: { title } });
const media = (id: string, name: string) => ({ id, type: 'media', attributes: { file_name: name, image_urls: { original: `https://cdn.example/${name}?token=x` } } });

const members = answer('100', { post_metadata: { image_order: ['m2', 'm1'] } }, [tierRule('r1', 't1'), tierRule('r2', 't2')], [tier('t1', 'Hot '), tier('t2', 'Melting'), media('m1', 'a.jpg'), media('m2', 'b.png'), { id: 'c1', type: 'collection', attributes: { title: 'Armpits' } }]);
const parsed = parsePatreonPost(members);
assert.deepStrictEqual({ v: parsed.visibility, tiers: parsed.tiers, price: parsed.price, text: parsed.text, collections: parsed.collections, images: parsed.images.map(i => i.name) }, { v: 'members', tiers: ['Hot', 'Melting'], price: null, text: 'Hello & welcome\n\nsecond', collections: ['Armpits'], images: ['b.png', 'a.jpg'] }); // the picture order is Patreon's
assert.strictEqual(parsePatreonPost(answer('1', {}, [{ id: 'p', type: 'access-rule', attributes: { access_rule_type: 'public' } }])).visibility, 'public');
const ppv = parsePatreonPost(answer('2', { price_cents: 650 }, [{ id: 'o', type: 'access-rule', attributes: { access_rule_type: 'post_otp' }, relationships: { tier: { data: null } } }]));
assert.deepStrictEqual([ppv.visibility, ppv.price], ['ppv', 6.5]);
assert.deepStrictEqual(parsePatreonPost(answer('4', {}, [], [media('z1', 'first.jpg'), media('z2', 'second.jpg')])).images.map(i => i.name), ['first.jpg', 'second.jpg']); // no order given: the pictures that came with the post
assert.strictEqual(parsePatreonPost(answer('3', { post_type: 'video_external_file' }, [])).hasVideo, true);

// the library: a saved post that has this Patreon id, a product, and one that Patreon no longer lists
for (const [kind, dir, meta] of [['posts', 'saved', { id: 'y1', files: ['media-1.jpg'], platforms: { yapp: { id: 'y1' }, patreon: { id: '100', url: 'old' } } }], ['products', 'shop', { id: 'prod', platforms: { patreon: { id: '555', url: 'p' } } }], ['posts', 'deleted', { id: 'y2', platforms: { yapp: { id: 'y2' }, patreon: { id: '999', url: 'gone' } } }]] as const) {
  fs.mkdirSync(path.join(root, 'library', kind, dir), { recursive: true });
  write(sidecar(root, 'library', kind, dir, 'meta.json'), meta);
}
fs.writeFileSync(path.join(posts, 'saved', 'media-1.jpg'), 'original');

const answers: Record<string, any> = { '555': answer('555', { post_type: 'text_only', title: 'Shop' }, [{ id: 'o2', type: 'access-rule', attributes: { access_rule_type: 'post_otp' } }]), '100': members, '200': answer('200', { published_at: '2026-04-01T00:00:00.000+00:00', title: 'Only here' }, [{ id: 'p', type: 'access-rule', attributes: { access_rule_type: 'public' } }], [media('x1', 'one.jpg')]) };
const downloaded: string[] = [];
const deps = {
  ids: async () => ['100', '555', '200', '300'],
  detail: async (id: string) => { if (!answers[id]) throw new Error('refused'); return answers[id]; },
  download: async (url: string, dest: string) => { downloaded.push(path.basename(dest)); fs.writeFileSync(dest, `bytes of ${url}`); }
};
(async () => {
  const progress = emptyPatreon();
  await backupPatreon(posts, deps, progress);
  assert.deepStrictEqual(progress, { done: 4, total: 4, matched: 1, products: 1, added: 1, updated: 2, skipped: 0, removed: 1, failed: 1 }); // 300 could not be read
  // the saved post: its Patreon record is refreshed and its picture is untouched
  assert.strictEqual(fs.readFileSync(path.join(posts, 'saved', 'media-1.jpg'), 'utf8'), 'original');
  const savedMeta = read(sidecar(root, 'library', 'posts', 'saved', 'meta.json'));
  assert.deepStrictEqual([savedMeta.platforms.patreon.visibility, savedMeta.platforms.patreon.tiers, savedMeta.platforms.patreon.likes, savedMeta.platforms.yapp.id], ['members', ['Hot', 'Melting'], 3, 'y1']);
  // a post nobody had saved becomes a post of its own, with its picture
  const folder = fs.readdirSync(posts).find(name => name.includes('Only here')) as string;
  assert.ok(folder.startsWith('2026-04-01'));
  assert.deepStrictEqual(fs.readdirSync(path.join(posts, folder)), ['media-1.jpg']); // the folder holds only the media
  const created = read(sidecar(root, 'library', 'posts', folder, 'meta.json'));
  assert.deepStrictEqual([created.files, created.visibility, created.platforms.patreon.id], [['media-1.jpg'], 'public', '200']);
  assert.ok(fs.existsSync(sidecar(root, 'library', 'posts', folder, 'post.md')));
  // a post Patreon stopped listing is marked and kept
  assert.ok(read(sidecar(root, 'library', 'posts', 'deleted', 'meta.json')).platforms.patreon.removedAt);
  // the product's Patreon post refreshed its record and downloaded nothing
  assert.deepStrictEqual([read(sidecar(root, 'library', 'products', 'shop', 'meta.json')).platforms.patreon.visibility, downloaded.length], ['ppv', 1]);

  // again: nothing changes, nothing is downloaded twice
  const again = emptyPatreon();
  await backupPatreon(posts, deps, again);
  assert.deepStrictEqual([again.added, again.updated, again.matched, again.products, again.removed], [0, 0, 2, 1, 0]);
  assert.strictEqual(downloaded.length, 1);

  // an empty list (a failed read) marks nothing
  const empty = emptyPatreon();
  await backupPatreon(posts, { ...deps, ids: async () => [] }, empty);
  assert.strictEqual(empty.removed, 0);

  fs.rmSync(root, { recursive: true });
  console.log('patreon backup tests passed');
})().catch(error => { console.error(error); process.exit(1); });
