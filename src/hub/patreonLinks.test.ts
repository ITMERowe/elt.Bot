import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { linkPatreonPosts } from './patreonLinks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'patreon-links-'));
const write = (file: string, data: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); };
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

write(path.join(root, 'Content', 'posts', 'a', 'meta.json'), { id: 'yapp-1', platforms: { yapp: { id: 'yapp-1' }, gank: { id: 'gank-1' } } }); // from the backfill, by its own id
write(path.join(root, 'Content', 'posts', 'b', 'meta.json'), { id: 'yapp-2', platforms: { yapp: { id: 'yapp-2' }, gank: { id: 'gank-2' } } }); // from the composer, by its Gank id
write(path.join(root, 'Content', 'posts', 'c', 'meta.json'), { id: 'yapp-3', platforms: { yapp: { id: 'yapp-3' } } }); // not on Patreon
write(path.join(root, 'Content', 'products', 'p', 'meta.json'), { id: 'prod-1' });
const files = { backfill: path.join(root, 'bf.json'), products: path.join(root, 'pr.json'), published: path.join(root, 'pub.json') };
write(files.backfill, { 'yapp-1': '111' });
write(files.products, { 'prod-1': '333' });
write(files.published, { outbox1: { ganknow: { id: 'gank-2' }, patreon: { id: '222' } }, outbox2: { patreon: { id: '999' } } });

assert.strictEqual(linkPatreonPosts(path.join(root, 'Content'), files), 3);
assert.deepStrictEqual(read(path.join(root, 'Content', 'posts', 'a', 'meta.json')).platforms.patreon, { id: '111', url: 'https://www.patreon.com/posts/111' });
assert.strictEqual(read(path.join(root, 'Content', 'posts', 'b', 'meta.json')).platforms.patreon.id, '222');
assert.strictEqual(read(path.join(root, 'Content', 'posts', 'c', 'meta.json')).platforms.patreon, undefined);
assert.strictEqual(read(path.join(root, 'Content', 'products', 'p', 'meta.json')).platforms.patreon.id, '333');
assert.strictEqual(linkPatreonPosts(path.join(root, 'Content'), files), 0); // a second run changes nothing
console.log('patreonLinks tests passed');
