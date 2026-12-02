import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { migrateSidecars, moveSidecar, sidecar, useSidecarRoot } from './sidecar';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-sidecar-test-'));
const details = path.join(root, 'details'), library = path.join(root, 'library'), backup = path.join(root, 'backup');
useSidecarRoot(details);

// the path depends on the kind and the folder name, not on where the library is
assert.strictEqual(sidecar(library, 'posts', 'a', 'meta.json'), path.join(details, 'posts', 'a', 'meta.json'));
assert.strictEqual(sidecar(path.join(root, 'elsewhere'), 'posts', 'a', 'meta.json'), sidecar(library, 'posts', 'a', 'meta.json'));

// details still in the library move out; the media stays; the originals are kept in the backup folder
fs.mkdirSync(path.join(library, 'posts', 'a'), { recursive: true });
fs.mkdirSync(path.join(library, 'products', 'p'), { recursive: true });
fs.writeFileSync(path.join(library, 'posts', 'a', 'media-1.jpg'), 'picture');
fs.writeFileSync(path.join(library, 'posts', 'a', 'meta.json'), '{"id":"a"}');
fs.writeFileSync(path.join(library, 'posts', 'a', 'post.md'), '# A');
fs.writeFileSync(path.join(library, 'products', 'p', 'meta.json'), '{"id":"p"}');
assert.strictEqual(migrateSidecars(library, backup), 3);
assert.deepStrictEqual(fs.readdirSync(path.join(library, 'posts', 'a')), ['media-1.jpg']);
assert.strictEqual(fs.readFileSync(sidecar(library, 'posts', 'a', 'meta.json'), 'utf8'), '{"id":"a"}');
assert.strictEqual(fs.readFileSync(path.join(backup, 'products', 'p', 'meta.json'), 'utf8'), '{"id":"p"}');
assert.strictEqual(migrateSidecars(library, backup), 0); // safe to run again

// a newer copy the app already has is not overwritten by an old file left in the library
fs.writeFileSync(path.join(library, 'posts', 'a', 'meta.json'), '{"id":"old"}');
migrateSidecars(library, backup);
assert.strictEqual(fs.readFileSync(sidecar(library, 'posts', 'a', 'meta.json'), 'utf8'), '{"id":"a"}');

// a renamed folder takes its details along, and nothing is replaced
moveSidecar(path.join(library, 'posts', 'a'), path.join(library, 'posts', 'b'));
assert.ok(fs.existsSync(sidecar(library, 'posts', 'b', 'meta.json')) && !fs.existsSync(path.join(details, 'posts', 'a', 'meta.json')));
fs.mkdirSync(path.join(details, 'posts', 'c'), { recursive: true });
fs.writeFileSync(path.join(details, 'posts', 'c', 'meta.json'), '{"id":"c"}');
moveSidecar(path.join(library, 'posts', 'b'), path.join(library, 'posts', 'c'));
assert.strictEqual(fs.readFileSync(path.join(details, 'posts', 'c', 'meta.json'), 'utf8'), '{"id":"c"}');

fs.rmSync(root, { recursive: true });
console.log('sidecar tests passed');
