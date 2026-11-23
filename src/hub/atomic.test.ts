import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeFileAtomic } from './atomic';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
const file = path.join(dir, 'cache.json');

writeFileAtomic(file, '{"a":1}');
assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":1}');
writeFileAtomic(file, '{"a":2}'); // replaces what is there
assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":2}');
assert.deepStrictEqual(fs.readdirSync(dir), ['cache.json']); // no temp file left behind

// a reader that opens the file between two writes always sees a whole one
for (let i = 0; i < 200; i++) {
  writeFileAtomic(file, JSON.stringify({ i, filler: 'x'.repeat(5000) }));
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(file, 'utf8')));
}

// the folder is created when it is missing
const nested = path.join(dir, 'a', 'b', 'x.json');
writeFileAtomic(nested, '1');
assert.strictEqual(fs.readFileSync(nested, 'utf8'), '1');

fs.rmSync(dir, { recursive: true });
console.log('atomic tests passed');
