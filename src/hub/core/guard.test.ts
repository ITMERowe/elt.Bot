import * as assert from 'assert';
import * as path from 'path';
import { isInside, isLocalHost, isTrusted } from './guard';

for (const host of ['127.0.0.1:4173', 'localhost:4173', 'localhost', '127.0.0.1']) assert.strictEqual(isLocalHost(host), true, host);
for (const host of [undefined, '', 'evil.example', 'localhost.evil.example', '127.0.0.1.evil.example', 'localhost:4173@evil.example', 'evil.example:4173', '127.0.0.12:4173']) assert.strictEqual(isLocalHost(host), false, String(host));

assert.strictEqual(isTrusted('localhost:4173', '1'), true);
assert.strictEqual(isTrusted('localhost:4173', undefined), false); // a plain cross-site POST has no dashboard header
assert.strictEqual(isTrusted('localhost:4173', '0'), false);
assert.strictEqual(isTrusted('localhost:4173', ['1', '1']), false);
assert.strictEqual(isTrusted('evil.example', '1'), false); // the header alone is not enough

const root = path.resolve('some', 'public');
assert.strictEqual(isInside(root, path.join(root, 'app.js')), true);
assert.strictEqual(isInside(root, path.join(root, 'sub', 'a.css')), true);
assert.strictEqual(isInside(root, root), false); // the folder itself is not a file inside it
assert.strictEqual(isInside(root, path.resolve(root, '..', 'public-old', 'secret.txt')), false); // a sibling that shares the prefix
assert.strictEqual(isInside(root, path.resolve(root, '..', 'package.json')), false);

console.log('guard tests passed');
