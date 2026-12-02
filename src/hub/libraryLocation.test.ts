import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { configuredContent, copyLibrary, DEFAULT_CONTENT, inspectTarget, isAvailable, MARKER, saveContentDir } from './libraryLocation';

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'elt-location-'));
  const from = path.join(root, 'old'), to = path.join(root, 'new place');
  fs.mkdirSync(path.join(from, 'posts', 'a'), { recursive: true });
  fs.writeFileSync(path.join(from, 'posts', 'a', 'meta.json'), '{"id":"a"}');
  fs.writeFileSync(path.join(from, 'posts', 'a', 'media-1.jpg'), 'picture');

  const settings = path.join(root, 'settings.json');
  assert.strictEqual(configuredContent(settings), DEFAULT_CONTENT);
  saveContentDir(to, settings);
  assert.strictEqual(configuredContent(settings), path.resolve(to));
  fs.writeFileSync(settings, '{broken');
  assert.throws(() => configuredContent(settings)); // never silently the default

  assert.strictEqual(isAvailable(to), false); // a missing drive
  assert.strictEqual(isAvailable(DEFAULT_CONTENT), true);
  assert.strictEqual(inspectTarget(from, to).mode, 'copy');
  for (const bad of ['relative/path', from, path.join(from, 'inside'), root, path.parse(root).root]) assert.throws(() => inspectTarget(from, bad), Error, bad);

  const seen: number[] = [];
  assert.strictEqual(await copyLibrary(from, to, done => seen.push(done)), 2);
  assert.deepStrictEqual(seen, [1, 2]);
  assert.strictEqual(fs.readFileSync(path.join(to, 'posts', 'a', 'media-1.jpg'), 'utf8'), 'picture');
  assert.ok(fs.existsSync(path.join(from, 'posts', 'a', 'media-1.jpg'))); // the old one stays
  assert.ok(isAvailable(to) && fs.existsSync(path.join(to, MARKER)) && !fs.existsSync(path.join(to, '.elt-copying')));
  assert.strictEqual(inspectTarget(from, to).mode, 'use'); // already a library: used, never copied over
  await assert.rejects(copyLibrary(from, to), /already holds a library/);

  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'holiday.txt'), 'x');
  assert.throws(() => inspectTarget(from, other), /other files/);
  fs.writeFileSync(path.join(other, '.elt-copying'), '');
  assert.throws(() => inspectTarget(from, other), /did not finish/);

  fs.rmSync(root, { recursive: true });
  console.log('library location tests passed');
})().catch(error => { console.error(error); process.exit(1); });
